// gate.js - `idea-base-mcp gate` PreToolUse CLI merge-gate subcommand.
// GH #549 / IDEA Base task #991493 (Phase 2 Priority 3, Tier 1 personal/consultant CLI gate).
//
// =============================================================================
// TWO NON-NEGOTIABLE INVARIANTS
// =============================================================================
// 1. SILENT NO-OP WITHOUT A KEY. If `IDEA_BASE_API_KEY` is unset or empty, this
//    exits 0 immediately with ZERO stdout, ZERO stderr, ZERO stdin blocking,
//    ZERO `gh` subprocesses, and ZERO network calls. A consultant or shared box
//    running without IDEA Base active must never feel this hook exist.
//
// 2. ONLY `gh pr merge` TARGETING `main`/`master`. Every non-Bash tool, every
//    other command, every prose mention inside quotes/commit messages, and
//    every `gh pr merge` targeting a non-default branch (e.g. preview/develop)
//    exits 0 silently with ZERO calls to IDEA Base.
//
// When active and the PR fails `GET /api/tasks/gate-check`, emits the canonical
// Claude Code PreToolUse denial JSON (`hookSpecificOutput.permissionDecision:
// "deny"`) with the exact task ID, exact `missing` items, and actionable MCP
// fix hints.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export const GATE_TIMEOUT_MS = 4000;
export const DEFAULT_PROTECTED_BRANCHES = new Set(['main', 'master']);

export const GATE_HELP = [
  'Usage:  idea-base-mcp gate [--dry-run] [--command "<bash command>"]',
  '        npx -y @idea-base/mcp-server@latest gate',
  '',
  'Claude Code PreToolUse (Bash) merge gate for IDEA Base (Tier 1 CLI gate).',
  '',
  'Behaviour:',
  '  * Reads a Claude Code PreToolUse JSON payload from stdin (`tool_name`, `tool_input.command`).',
  '  * Exits 0 silently with ZERO network calls when IDEA_BASE_API_KEY is unset/empty.',
  '  * Exits 0 silently with ZERO network calls for non-Bash tools, non-merge commands,',
  '    or `gh pr merge` targeting a branch other than main/master.',
  '  * When active on `gh pr merge` targeting main/master, queries:',
  '      GET ${IDEA_BASE_API_URL:-https://app.idea-base.us/api}/tasks/gate-check',
  '    and blocks with Claude Code PreToolUse denial JSON listing exact missing items',
  '    if `ok !== true`.',
  '',
  'Flags:',
  '  --command "<cmd>"   Test a Bash command directly without reading stdin',
  '  --dry-run           Print a human-readable ALLOW / WOULD DENY verdict (exit 0)',
  '  -h, --help          Show this help text and exit 0',
  '',
  'Install globally (zero client-repo files):',
  '  npx -y @idea-base/mcp-server@latest install --scope user --gate --apply',
].join('\n');

const GH_FLAGS_WITH_VALUE = new Set([
  '-R', '--repo',
  '-B', '--base',
  '-t', '--subject',
  '-b', '--body',
  '-F', '--body-file',
  '--match-head-commit',
  '--author-email',
]);

const ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const PR_URL_RE = /^https?:\/\/github\.com\/[^\/\s]+\/[^\/\s]+\/pull\/\d+(?:\/.*)?$/i;

function apiBase(env) {
  const custom = (env.IDEA_BASE_API_URL || '').trim();
  return (custom || 'https://app.idea-base.us/api').replace(/\/+$/, '');
}

function redactKey(text, key) {
  if (typeof text !== 'string') return '';
  return key ? text.split(key).join('[redacted]') : text;
}

/**
 * Strip unexecuted heredoc bodies so prose inside `cat <<EOF ... EOF` never
 * triggers command detection.
 */
function stripHeredocBodies(cmd) {
  return cmd.replace(/([^\n]*?)<<-?\s*['"]?(\w+)['"]?\n[\s\S]*?\n[ \t]*\2(?=\n|$)/g, '$1 ');
}

/**
 * Split a shell command string into top-level command segments (separated by
 * unquoted `&&`, `||`, `;`, `|`, `\n`), preserving quotes inside each token.
 */
function splitSegments(raw) {
  const cmd = stripHeredocBodies(raw);
  const segments = [];
  let cur = '';
  let quote = null;
  let escape = false;

  for (let i = 0; i < cmd.length; i += 1) {
    const ch = cmd[i];
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (quote === "'") {
      cur += ch;
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      cur += ch;
      if (ch === '\\') { escape = true; continue; }
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === '\\') {
      cur += ch;
      escape = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ';' || ch === '\n' || ch === '|') {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      if (ch === '|' && cmd[i + 1] === '|') i += 1;
      continue;
    }
    if (ch === '&' && cmd[i + 1] === '&') {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      i += 1;
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

/**
 * Tokenize one shell segment into argv strings, honoring single/double quotes
 * and backslash escapes.
 */
function tokenizeSegment(segment) {
  const tokens = [];
  let cur = '';
  let inToken = false;
  let quote = null;
  let escape = false;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (escape) {
      cur += ch;
      inToken = true;
      escape = false;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
      inToken = true;
      continue;
    }
    if (quote === '"') {
      if (ch === '\\') { escape = true; continue; }
      if (ch === '"') quote = null;
      else cur += ch;
      inToken = true;
      continue;
    }
    if (ch === '\\') {
      escape = true;
      inToken = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(cur);
        cur = '';
        inToken = false;
      }
      continue;
    }
    cur += ch;
    inToken = true;
  }
  if (inToken) tokens.push(cur);
  return tokens;
}

function isExecutable(tok, name) {
  if (!tok) return false;
  return tok === name || tok.endsWith(`/${name}`);
}

/**
 * Inspect a Bash command string and return parsed `gh pr merge` details if the
 * command actually executes `gh pr merge`, or null otherwise.
 */
export function parseGhPrMergeCommand(command, depth = 0) {
  if (typeof command !== 'string' || !command.trim() || depth > 4) return null;

  for (const seg of splitSegments(command)) {
    const tokens = tokenizeSegment(seg);
    if (tokens.length === 0) continue;

    // Strip leading env assignments (`FOO=1`) and common wrappers (`env`, `command`, `sudo`).
    let idx = 0;
    while (idx < tokens.length) {
      const t = tokens[idx];
      if (ENV_ASSIGN_RE.test(t)) { idx += 1; continue; }
      if (t === 'env' || t === 'command' || t === 'sudo') {
        idx += 1;
        while (idx < tokens.length && (tokens[idx].startsWith('-') || ENV_ASSIGN_RE.test(tokens[idx]))) {
          // Skip `-u VAR` value pairs for `env`
          if ((tokens[idx] === '-u' || tokens[idx] === '-C') && idx + 1 < tokens.length) idx += 2;
          else idx += 1;
        }
        continue;
      }
      break;
    }

    const exe = tokens[idx];
    if (!exe) continue;

    // Handle `sh -c '...'`, `bash -lc '...'`, `zsh -c '...'`
    if (isExecutable(exe, 'sh') || isExecutable(exe, 'bash') || isExecutable(exe, 'zsh')) {
      for (let j = idx + 1; j < tokens.length - 1; j += 1) {
        if (/^-[a-zA-Z]*c$/.test(tokens[j])) {
          const nested = parseGhPrMergeCommand(tokens[j + 1], depth + 1);
          if (nested) return nested;
        }
      }
      continue;
    }

    if (!isExecutable(exe, 'gh')) continue;
    if (tokens[idx + 1] !== 'pr' || tokens[idx + 2] !== 'merge') continue;

    let prTarget = null;
    let prUrl = null;
    let repo = null;
    let baseBranch = null;

    for (let j = idx + 3; j < tokens.length; j += 1) {
      const arg = tokens[j];
      if (arg === '--') break;

      if (arg.startsWith('--repo=')) {
        repo = arg.slice(7).trim() || null;
        continue;
      }
      if (arg.startsWith('-R=')) {
        repo = arg.slice(3).trim() || null;
        continue;
      }
      if (arg.startsWith('--base=')) {
        baseBranch = arg.slice(7).trim() || null;
        continue;
      }
      if (arg.startsWith('-B=')) {
        baseBranch = arg.slice(3).trim() || null;
        continue;
      }
      if (GH_FLAGS_WITH_VALUE.has(arg)) {
        const val = (tokens[j + 1] || '').trim() || null;
        if (arg === '-R' || arg === '--repo') repo = val;
        if (arg === '-B' || arg === '--base') baseBranch = val;
        j += 1;
        continue;
      }
      if (arg.startsWith('-')) continue;

      if (!prTarget) {
        prTarget = arg;
        if (PR_URL_RE.test(arg)) prUrl = arg;
      }
    }

    return { prTarget, prUrl, repo, baseBranch, rawSegment: seg };
  }

  return null;
}

/**
 * Extract a GitHub issue number from PR body/title or head branch name.
 */
export function extractIssueRefFromText(text = '', headRefName = '') {
  if (typeof text === 'string' && text) {
    const refMatch = text.match(/\b(?:refs?|fixes|closes|resolves|issue)\s*#?(\d+)\b/i);
    if (refMatch) return refMatch[1];
  }
  if (typeof headRefName === 'string' && headRefName) {
    const branchMatch = headRefName.match(/(?:^|[\/_-])issue[\/_-](\d+)\b/i)
      || headRefName.match(/(?:^|\/)(?:feat|fix|chore)[\/_-](\d+)\b/i);
    if (branchMatch) return branchMatch[1];
  }
  return null;
}

function parseRepoFromPrUrl(url) {
  if (typeof url !== 'string') return null;
  const m = url.match(/github\.com\/([^\/]+\/[^\/]+)\/pull\/\d+/i);
  return m ? m[1] : null;
}

function parseGateFlags(argv) {
  const flags = { help: false, dryRun: false, command: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--help' || a === '-h') flags.help = true;
    else if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--command') { flags.command = argv[i + 1] ?? null; i += 1; }
    else if (a.startsWith('--command=')) flags.command = a.slice(10);
  }
  return flags;
}

function readStdinSyncSafe() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function resolvePrMetadata(parsed, { exec, cwd, env }) {
  const args = ['pr', 'view'];
  if (parsed.prTarget) args.push(parsed.prTarget);
  if (parsed.repo) args.push('--repo', parsed.repo);
  args.push('--json', 'url,baseRefName,headRefName,body,title');

  try {
    const raw = exec('gh', args, {
      cwd,
      env,
      encoding: 'utf8',
      timeout: GATE_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const meta = JSON.parse(raw);
    return { ok: true, meta };
  } catch (err) {
    return { ok: false, error: err?.message || 'gh pr view failed' };
  }
}

async function fetchGateCheck({ url, apiKey, fetchImpl, timeoutMs }) {
  const ask = async () => {
    try {
      const res = await fetchImpl(url, {
        method: 'GET',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      let body = null;
      try { body = JSON.parse(text); } catch { /* handled below */ }
      return { ok: true, status: res.status, body, text };
    } catch (err) {
      return {
        ok: false,
        error: err?.name === 'TimeoutError'
          ? `timed out after ${timeoutMs}ms`
          : (err?.message || 'network request failed'),
      };
    }
  };

  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, error: `timed out after ${timeoutMs}ms` }), timeoutMs);
  });
  try {
    return await Promise.race([ask(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function buildDenialReason({ targetBranch, prUrl, gateBody, errorMessage }) {
  const lines = [];
  if (errorMessage) {
    lines.push(`IDEA Base merge gate blocked \`gh pr merge\` to ${targetBranch}: ${errorMessage}.`);
    lines.push('Check IDEA_BASE_API_KEY / connectivity and retry.');
    return lines.join('\n');
  }

  const task = gateBody?.task || null;
  const missing = Array.isArray(gateBody?.missing) ? gateBody.missing : [];

  if (gateBody?.found && task) {
    lines.push(`IDEA Base merge gate blocked \`gh pr merge\` to ${targetBranch} for task #${task.id} ("${task.title}").`);
  } else {
    lines.push(`IDEA Base merge gate blocked \`gh pr merge\` to ${targetBranch}: no linked IDEA Base task satisfied the gate.`);
  }

  if (missing.length > 0) {
    lines.push('');
    lines.push('Missing requirements:');
    for (const item of missing) lines.push(`  - ${item}`);
  }

  const fixes = [];
  const taskRef = task?.id ? `task_id: ${task.id}` : 'task_id: <id>';
  if (!gateBody?.found) {
    fixes.push(`Link this PR to an IDEA Base task via update_task({ ${taskRef}, github_pr_url: "${prUrl || '<pr-url>'}" }) (or set IDEABASE_TASK_ID).`);
  }
  if (missing.some((m) => m.includes('github_pr_url'))) {
    fixes.push(`Link PR URL: update_task({ ${taskRef}, github_pr_url: "${prUrl || '<pr-url>'}" })`);
  }
  if (missing.some((m) => m.includes('acceptance_criteria'))) {
    fixes.push(`Add criteria: update_task({ ${taskRef}, acceptance_criteria: "..." })`);
  }
  if (missing.some((m) => m.includes('handoff') || m.includes('resume_context'))) {
    fixes.push(`Write concise handoff (<= 600 chars): set_resume_context({ ${taskRef}, resume_context: "...", handoff_changed: "..." })`);
  }
  if (missing.some((m) => m.includes('criteria_verified'))) {
    fixes.push(`Record independent PASS checks: record_verification_check({ ${taskRef}, criterion: "...", status: "PASS", ... })`);
  }

  if (fixes.length > 0) {
    lines.push('');
    lines.push('How to fix via IDEA Base MCP:');
    for (const f of fixes) lines.push(`  - ${f}`);
  }

  return lines.join('\n');
}

/**
 * Execute the `idea-base-mcp gate` PreToolUse subcommand.
 */
export async function runGate({
  env = process.env,
  argv = [],
  stdinText = null,
  fetchImpl = fetch,
  exec = execFileSync,
  log = console.log,
  errLog = console.error,
  timeoutMs = GATE_TIMEOUT_MS,
} = {}) {
  const flags = parseGateFlags(argv);
  if (flags.help) {
    log(GATE_HELP);
    return { code: 0, decision: 'noop', help: true };
  }

  const apiKey = (env.IDEA_BASE_API_KEY || '').trim();
  if (!apiKey) {
    // Silent no-op when IDEA_BASE_API_KEY is absent: zero output, zero network, zero exec.
    if (flags.dryRun) {
      log('SKIP: IDEA_BASE_API_KEY is unset (silent no-op in PreToolUse hook mode).');
    }
    return { code: 0, decision: 'noop', reason: 'no_api_key' };
  }

  let payload;
  if (flags.command !== null) {
    payload = { tool_name: 'Bash', tool_input: { command: flags.command } };
  } else {
    const raw = stdinText !== null ? stdinText : readStdinSyncSafe();
    if (!raw || !raw.trim()) {
      return { code: 0, decision: 'noop', reason: 'empty_stdin' };
    }
    try {
      payload = JSON.parse(raw);
    } catch {
      return { code: 0, decision: 'noop', reason: 'invalid_stdin_json' };
    }
  }

  if (payload?.tool_name !== 'Bash') {
    return { code: 0, decision: 'noop', reason: 'not_bash' };
  }

  const command = payload?.tool_input?.command || '';
  const parsed = parseGhPrMergeCommand(command);
  if (!parsed) {
    if (flags.dryRun) {
      log('ALLOW (no-op): command is not `gh pr merge`.');
    }
    return { code: 0, decision: 'noop', reason: 'not_pr_merge' };
  }

  // If --base was explicitly passed and is not main/master, skip with zero subprocess/network work.
  if (parsed.baseBranch && !DEFAULT_PROTECTED_BRANCHES.has(parsed.baseBranch)) {
    if (flags.dryRun) {
      log(`ALLOW (no-op): target branch "${parsed.baseBranch}" is not main/master.`);
    }
    return { code: 0, decision: 'noop', reason: 'non_default_branch' };
  }

  const cwd = payload?.cwd || (env.CLAUDE_PROJECT_DIR || '').trim() || process.cwd();
  const prMetaResult = resolvePrMetadata(parsed, { exec, cwd, env });
  const meta = prMetaResult.ok ? prMetaResult.meta : null;

  const targetBranch = parsed.baseBranch || meta?.baseRefName || null;
  if (targetBranch && !DEFAULT_PROTECTED_BRANCHES.has(targetBranch)) {
    if (flags.dryRun) {
      log(`ALLOW (no-op): PR targets "${targetBranch}", not main/master.`);
    }
    return { code: 0, decision: 'noop', reason: 'non_default_branch' };
  }

  const prUrl = meta?.url || parsed.prUrl || null;
  const envTaskId = /^\d+$/.test((env.IDEABASE_TASK_ID || '').trim())
    ? env.IDEABASE_TASK_ID.trim()
    : null;
  const envIssueId = /^#?\d+$/.test((env.IDEABASE_ISSUE || '').trim())
    ? env.IDEABASE_ISSUE.trim().replace(/^#/, '')
    : null;
  const inferredIssueId = envIssueId
    || extractIssueRefFromText(`${meta?.title || ''}\n${meta?.body || ''}`, meta?.headRefName || '');
  const repo = parsed.repo || parseRepoFromPrUrl(prUrl) || null;

  const qs = new URLSearchParams();
  if (prUrl) qs.set('pr_url', prUrl);
  if (envTaskId) qs.set('task_id', envTaskId);
  if (inferredIssueId) qs.set('github_issue_id', inferredIssueId);
  if (repo) qs.set('repo', repo);

  const branchLabel = targetBranch || 'main/master';

  if ([...qs.keys()].filter((k) => k !== 'repo').length === 0) {
    const reason = buildDenialReason({
      targetBranch: branchLabel,
      prUrl,
      errorMessage: 'could not resolve PR URL or task/issue ID for this merge',
    });
    if (flags.dryRun) {
      log(`WOULD DENY:\n${reason}`);
      return { code: 0, decision: 'deny', reason };
    }
    const hookOutput = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    };
    log(JSON.stringify(hookOutput));
    return { code: 0, decision: 'deny', reason, hookOutput };
  }

  const endpointUrl = `${apiBase(env)}/tasks/gate-check?${qs.toString()}`;
  const resp = await fetchGateCheck({ url: endpointUrl, apiKey, fetchImpl, timeoutMs });

  if (!resp.ok || resp.status !== 200 || !resp.body || typeof resp.body !== 'object') {
    const rawErr = !resp.ok
      ? `gate-check request failed (${resp.error})`
      : `gate-check returned HTTP ${resp.status}`;
    const safeErr = redactKey(rawErr, apiKey);
    const reason = buildDenialReason({
      targetBranch: branchLabel,
      prUrl,
      errorMessage: safeErr,
    });
    if (flags.dryRun) {
      log(`WOULD DENY:\n${reason}`);
      return { code: 0, decision: 'deny', reason };
    }
    const hookOutput = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    };
    log(JSON.stringify(hookOutput));
    return { code: 0, decision: 'deny', reason, hookOutput };
  }

  if (resp.body.ok === true) {
    if (flags.dryRun) {
      const t = resp.body.task;
      log(`ALLOW: task #${t?.id ?? '?'} passed IDEA Base merge gate (${t?.title || ''}).`);
    }
    return {
      code: 0,
      decision: 'allow',
      task: resp.body.task || null,
      missing: [],
      gateResponse: resp.body,
    };
  }

  const reason = redactKey(
    buildDenialReason({ targetBranch: branchLabel, prUrl, gateBody: resp.body }),
    apiKey,
  );

  if (flags.dryRun) {
    log(`WOULD DENY:\n${reason}`);
    return {
      code: 0,
      decision: 'deny',
      reason,
      task: resp.body.task || null,
      missing: resp.body.missing || [],
      gateResponse: resp.body,
    };
  }

  const hookOutput = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
  log(JSON.stringify(hookOutput));
  void errLog;
  return {
    code: 0,
    decision: 'deny',
    reason,
    task: resp.body.task || null,
    missing: resp.body.missing || [],
    gateResponse: resp.body,
    hookOutput,
  };
}
