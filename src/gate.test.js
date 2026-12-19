// Red-to-green tests for GH #549 / IDEA Base task #991493 (v2.18.0):
//   - `idea-base-mcp gate` PreToolUse CLI subcommand (src/gate.js)
//   - `idea-base-mcp install --scope user --gate [--apply] [--uninstall]`
//   - `doctor` and `setup` user-scope gate reporting
//   - package.json / package-lock.json / serverInfo.version sync (2.18.0) and `files` list
//
// Run: npm test   (node --test src/*.test.js)

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

function fakeFs(files = {}) {
  const writes = [];
  return {
    writes,
    files,
    readFileSync(p) {
      if (!(p in files)) {
        const err = new Error(`ENOENT: ${p}`);
        err.code = 'ENOENT';
        throw err;
      }
      return files[p];
    },
    writeFileSync(p, data) { writes.push({ path: p, data }); files[p] = data; },
    mkdirSync() {},
    chmodSync() {},
    existsSync(p) { return p in files; },
  };
}

// Red-phase guard: fail loudly before src/gate.js exists.
assert.ok(existsSync(join(HERE, 'gate.js')), 'src/gate.js must exist');

const {
  parseGhPrMergeCommand,
  extractIssueRefFromText,
  runGate,
  GATE_HELP,
} = await import('./gate.js');

const {
  SUBCOMMANDS,
  runInstall,
  runDoctor,
  runSetup,
  runCli,
} = await import('./cli.js');

const {
  GATE_HOOK_COMMAND,
  classifyGateCommand,
  detectGateRegistration,
  inspectUserGate,
  planUserGateMerge,
} = await import('./setup.js');

// ===========================================================================
describe('packaging & version sync', () => {
  test('package.json, package-lock.json, and serverInfo.version stay in sync', () => {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
    const lock = JSON.parse(readFileSync(join(REPO, 'package-lock.json'), 'utf8'));
    const indexSrc = readFileSync(join(REPO, 'src/index.js'), 'utf8');

    assert.ok(pkg.version, 'package.json version must be set');
    assert.equal(lock.version, pkg.version);
    assert.equal(lock.packages?.['']?.version, pkg.version);
    assert.ok(indexSrc.includes(`version: '${pkg.version}'`), `src/index.js serverInfo.version must match ${pkg.version}`);
  });

  test('package.json "files" array includes src/gate.js and SUBCOMMANDS includes gate', () => {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
    assert.ok(Array.isArray(pkg.files) && pkg.files.includes('src/gate.js'), 'src/gate.js must be in package.json files');
    assert.equal(SUBCOMMANDS.has('gate'), true);
  });
});

// ===========================================================================
describe('gh pr merge command detection', () => {
  test('ignores non-merge commands and narrative mentions', () => {
    assert.equal(parseGhPrMergeCommand('git status'), null);
    assert.equal(parseGhPrMergeCommand('gh pr view 550'), null);
    assert.equal(parseGhPrMergeCommand('echo "gh pr merge 550 --merge"'), null);
    assert.equal(parseGhPrMergeCommand("git commit -m 'docs: explain gh pr merge'"), null);
    assert.equal(parseGhPrMergeCommand('gh issue comment 549 --body "run gh pr merge 550"'), null);
  });

  test('detects direct, URL, chained, and sh -c gh pr merge commands', () => {
    const a = parseGhPrMergeCommand('gh pr merge 550 --merge');
    assert.ok(a);
    assert.equal(a.prTarget, '550');

    const b = parseGhPrMergeCommand('gh pr merge https://github.com/IDEAManagement/idea-base.us/pull/550 --merge');
    assert.ok(b);
    assert.equal(b.prUrl, 'https://github.com/IDEAManagement/idea-base.us/pull/550');

    const c = parseGhPrMergeCommand('cd /repo && gh pr merge --repo IDEAManagement/idea-base.us 550 --squash');
    assert.ok(c);
    assert.equal(c.prTarget, '550');
    assert.equal(c.repo, 'IDEAManagement/idea-base.us');

    const d = parseGhPrMergeCommand("sh -c 'gh pr merge 550 --base develop'");
    assert.ok(d);
    assert.equal(d.prTarget, '550');
    assert.equal(d.baseBranch, 'develop');

    const e = parseGhPrMergeCommand('gh pr merge --merge');
    assert.ok(e);
    assert.equal(e.prTarget, null);
  });

  test('extracts issue numbers from PR body/title/branch', () => {
    assert.equal(extractIssueRefFromText('refs #549 in body'), '549');
    assert.equal(extractIssueRefFromText('feat(549): something', 'issue/549'), '549');
    assert.equal(extractIssueRefFromText('no refs here', 'feat/add-tests'), null);
  });
});

// ===========================================================================
describe('idea-base-mcp gate PreToolUse subcommand', () => {
  test('silent exit 0 with ZERO network/exec calls when IDEA_BASE_API_KEY is absent', async () => {
    let fetchCalls = 0;
    let execCalls = 0;
    const out = [];
    const err = [];
    const res = await runGate({
      env: {},
      stdinText: JSON.stringify({
        tool_name: 'Bash',
        tool_input: { command: 'gh pr merge 550 --merge' },
      }),
      fetchImpl: async () => { fetchCalls += 1; throw new Error('must not call fetch'); },
      exec: () => { execCalls += 1; throw new Error('must not call exec'); },
      log: (s) => out.push(s),
      errLog: (s) => err.push(s),
    });

    assert.equal(res.code, 0);
    assert.equal(res.decision, 'noop');
    assert.equal(fetchCalls, 0);
    assert.equal(execCalls, 0);
    assert.deepEqual(out, []);
    assert.deepEqual(err, []);
  });

  test('subprocess `node src/index.js gate` without key exits 0 silently, and `--help` prints usage', () => {
    const cleanEnv = { ...process.env };
    delete cleanEnv.IDEA_BASE_API_KEY;
    delete cleanEnv.IDEA_BASE_API_URL;

    const silent = spawnSync(process.execPath, [join(REPO, 'src/index.js'), 'gate'], {
      env: cleanEnv,
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh pr merge 550 --merge' } }),
      encoding: 'utf8',
    });
    assert.equal(silent.status, 0);
    assert.equal(silent.stdout, '');
    assert.equal(silent.stderr, '');

    const help = spawnSync(process.execPath, [join(REPO, 'src/index.js'), 'gate', '--help'], {
      env: cleanEnv,
      encoding: 'utf8',
    });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage:/);
    assert.match(help.stdout, /PreToolUse/);
  });

  test('silent exit 0 with ZERO network calls for non-Bash tools or non-merge commands', async () => {
    let fetchCalls = 0;
    const env = { IDEA_BASE_API_KEY: 'ib_SAMPLEtestkey' };

    for (const payload of [
      { tool_name: 'Edit', tool_input: { file_path: 'a.js' } },
      { tool_name: 'Bash', tool_input: { command: 'git status && npm test' } },
      { tool_name: 'Bash', tool_input: { command: 'echo "gh pr merge 550"' } },
    ]) {
      const out = [];
      const res = await runGate({
        env,
        stdinText: JSON.stringify(payload),
        fetchImpl: async () => { fetchCalls += 1; throw new Error('must not call fetch'); },
        exec: () => { throw new Error('must not call exec'); },
        log: (s) => out.push(s),
      });
      assert.equal(res.code, 0);
      assert.equal(res.decision, 'noop');
      assert.deepEqual(out, []);
    }
    assert.equal(fetchCalls, 0);
  });

  test('skips non-default target branches (e.g. preview / develop) with ZERO gate-check calls', async () => {
    let fetchCalls = 0;
    const env = { IDEA_BASE_API_KEY: 'ib_SAMPLEtestkey' };

    // Case 1: explicit --base develop
    const r1 = await runGate({
      env,
      stdinText: JSON.stringify({
        tool_name: 'Bash',
        tool_input: { command: 'gh pr merge 550 --base develop' },
      }),
      fetchImpl: async () => { fetchCalls += 1; throw new Error('must not call fetch'); },
      exec: () => { throw new Error('should not even need gh pr view when --base is non-default'); },
      log: () => {},
    });
    assert.equal(r1.code, 0);
    assert.equal(r1.decision, 'noop');

    // Case 2: gh pr view reports baseRefName = preview
    const r2 = await runGate({
      env,
      stdinText: JSON.stringify({
        tool_name: 'Bash',
        tool_input: { command: 'gh pr merge 550 --merge' },
      }),
      exec: () => JSON.stringify({
        url: 'https://github.com/IDEAManagement/idea-base.us/pull/550',
        baseRefName: 'preview',
        headRefName: 'issue/549',
        body: 'refs #549',
        title: 'PR 550',
      }),
      fetchImpl: async () => { fetchCalls += 1; throw new Error('must not call fetch for preview branch'); },
      log: () => {},
    });
    assert.equal(r2.code, 0);
    assert.equal(r2.decision, 'noop');
    assert.equal(fetchCalls, 0);
  });

  test('allows (exit 0, silent) when gate-check returns ok: true for main/master merge', async () => {
    const fetchCalls = [];
    const out = [];
    const res = await runGate({
      env: {
        IDEA_BASE_API_KEY: 'ib_SAMPLEtestkey',
        IDEA_BASE_API_URL: 'https://app.idea-base.us/api',
        IDEABASE_TASK_ID: '991493',
      },
      stdinText: JSON.stringify({
        tool_name: 'Bash',
        tool_input: { command: 'gh pr merge 550 --merge' },
      }),
      exec: () => JSON.stringify({
        url: 'https://github.com/IDEAManagement/idea-base.us/pull/550',
        baseRefName: 'main',
        headRefName: 'issue/549',
        body: 'refs #549',
        title: 'Add gate-check',
      }),
      fetchImpl: async (url, opts) => {
        fetchCalls.push({ url: String(url), opts });
        return new Response(JSON.stringify({
          found: true,
          ok: true,
          task: { id: 991493, title: 'Tier 1 CLI merge gate', status: 'in_progress' },
          missing: [],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
      log: (s) => out.push(s),
    });

    assert.equal(res.code, 0);
    assert.equal(res.decision, 'allow');
    assert.deepEqual(out, []);
    assert.equal(fetchCalls.length, 1);
    assert.match(fetchCalls[0].url, /\/tasks\/gate-check\?/);
    assert.match(fetchCalls[0].url, /pr_url=https%3A%2F%2Fgithub\.com%2FIDEAManagement%2Fidea-base\.us%2Fpull%2F550/);
    assert.match(fetchCalls[0].url, /task_id=991493/);
    assert.match(fetchCalls[0].url, /github_issue_id=549/);
    assert.equal(fetchCalls[0].opts.headers.Authorization, 'Bearer ib_SAMPLEtestkey');
  });

  test('denies via Claude Code PreToolUse JSON naming task ID and exact missing items when ok: false', async () => {
    const out = [];
    const res = await runGate({
      env: {
        IDEA_BASE_API_KEY: 'ib_SAMPLEsecretNEVERPRINT',
        IDEA_BASE_API_URL: 'https://app.idea-base.us/api',
      },
      stdinText: JSON.stringify({
        tool_name: 'Bash',
        tool_input: { command: 'gh pr merge https://github.com/IDEAManagement/idea-base.us/pull/550 --merge' },
      }),
      exec: () => JSON.stringify({
        url: 'https://github.com/IDEAManagement/idea-base.us/pull/550',
        baseRefName: 'master',
        headRefName: 'issue/549',
        body: 'refs #549',
        title: 'Add gate-check',
      }),
      fetchImpl: async () => new Response(JSON.stringify({
        found: true,
        ok: false,
        task: { id: 991493, title: 'Tier 1 CLI merge gate', status: 'in_progress' },
        missing: [
          'missing acceptance_criteria',
          'resume_context exceeds 600 chars (650/600)',
          'criteria_verified: 1 failing/missing check(s) (1 missing)',
        ],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      log: (s) => out.push(s),
    });

    assert.equal(res.code, 0);
    assert.equal(res.decision, 'deny');
    assert.equal(out.length, 1);
    const parsed = JSON.parse(out[0]);
    assert.equal(parsed.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.equal(parsed.hookSpecificOutput.permissionDecision, 'deny');
    const reason = parsed.hookSpecificOutput.permissionDecisionReason;
    assert.match(reason, /#991493/);
    assert.match(reason, /missing acceptance_criteria/);
    assert.match(reason, /resume_context exceeds 600 chars \(650\/600\)/);
    assert.match(reason, /criteria_verified: 1 failing\/missing check\(s\)/);
    assert.match(reason, /set_resume_context/);
    assert.doesNotMatch(reason, /ib_SAMPLEsecretNEVERPRINT/);
  });

  test('supports --command and --dry-run flags without stdin', async () => {
    const out = [];
    const res = await runGate({
      env: { IDEA_BASE_API_KEY: 'ib_SAMPLEtestkey' },
      argv: ['--dry-run', '--command', 'gh pr merge https://github.com/IDEAManagement/idea-base.us/pull/550 --merge'],
      exec: () => JSON.stringify({
        url: 'https://github.com/IDEAManagement/idea-base.us/pull/550',
        baseRefName: 'main',
        headRefName: 'issue/549',
        body: '',
        title: 'Test',
      }),
      fetchImpl: async () => new Response(JSON.stringify({
        found: false,
        ok: false,
        task: null,
        missing: ['no IDEA Base task found (pr_url=https://github.com/IDEAManagement/idea-base.us/pull/550)'],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      log: (s) => out.push(s),
    });

    assert.equal(res.code, 0);
    assert.equal(res.decision, 'deny');
    assert.match(out.join('\n'), /WOULD DENY/);
    assert.match(out.join('\n'), /no IDEA Base task found/);
  });

  test('GATE_HELP is exported and non-empty', () => {
    assert.match(GATE_HELP, /idea-base-mcp/);
  });
});

// ===========================================================================
describe('user-scope ~/.claude/settings.json installer (--scope user --gate)', () => {
  const HOME = '/fake/home';
  const USER_SETTINGS = `${HOME}/.claude/settings.json`;
  const PROJECT = '/fake/client-repo';

  test('dry-run (default) writes ZERO files anywhere', async () => {
    const existing = {
      model: 'claude-sonnet-4-6',
      permissions: { allow: ['Bash(git status)'] },
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'python3 ~/.claude/core/guard/hub_gate.py' }] },
        ],
      },
    };
    const raw = JSON.stringify(existing, null, 2);
    const fs = fakeFs({ [USER_SETTINGS]: raw });
    const out = [];

    const res = await runInstall({
      env: { HOME, CLAUDE_PROJECT_DIR: PROJECT },
      fs,
      log: (s) => out.push(s),
      argv: ['--scope', 'user', '--gate'],
    });

    assert.equal(res.code, 0);
    assert.equal(res.applied, false);
    assert.equal(fs.writes.length, 0, 'dry-run must write nothing');
    assert.equal(fs.files[USER_SETTINGS], raw, 'user settings byte-identical');
    assert.match(out.join('\n'), /--scope user --gate --apply/);
  });

  test('--apply merges PreToolUse (Bash) into ~/.claude/settings.json, preserves all unrelated keys/hooks, writes ZERO files in project repo, and is idempotent', async () => {
    const existing = {
      model: 'claude-sonnet-4-6',
      statusLine: { type: 'command', command: 'echo ok' },
      env: { FOO: 'bar' },
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'python3 ~/.claude/core/guard/hub_gate.py' }] },
        ],
        SessionStart: [
          { hooks: [{ type: 'command', command: 'echo hi' }] },
        ],
      },
    };
    const fs = fakeFs({ [USER_SETTINGS]: JSON.stringify(existing, null, 2) });

    // First --apply
    const r1 = await runInstall({
      env: { HOME, CLAUDE_PROJECT_DIR: PROJECT },
      fs,
      log: () => {},
      argv: ['--scope', 'user', '--gate', '--apply'],
    });

    assert.equal(r1.code, 0);
    assert.equal(r1.applied, true);
    assert.equal(fs.writes.length, 1);
    assert.equal(fs.writes[0].path, USER_SETTINGS, 'must ONLY write ~/.claude/settings.json');
    assert.equal(
      fs.writes.some((w) => w.path.startsWith(PROJECT)),
      false,
      'must write ZERO files into project repo'
    );

    const written = JSON.parse(fs.files[USER_SETTINGS]);
    assert.equal(written.model, 'claude-sonnet-4-6');
    assert.deepEqual(written.statusLine, { type: 'command', command: 'echo ok' });
    assert.deepEqual(written.env, { FOO: 'bar' });
    assert.equal(written.hooks.SessionStart.length, 1);
    assert.equal(written.hooks.PreToolUse.length, 2);
    assert.equal(written.hooks.PreToolUse[0].hooks[0].command, 'python3 ~/.claude/core/guard/hub_gate.py');
    assert.equal(written.hooks.PreToolUse[1].matcher, 'Bash');
    assert.equal(written.hooks.PreToolUse[1].hooks[0].command, GATE_HOOK_COMMAND);

    const reg = detectGateRegistration(written);
    assert.equal(reg.present, true);
    assert.equal(reg.count, 1);
    assert.equal(reg.matcherOk, true);

    const bytesAfterFirst = fs.files[USER_SETTINGS];

    // Second --apply: strictly idempotent, ZERO writes
    const r2 = await runInstall({
      env: { HOME, CLAUDE_PROJECT_DIR: PROJECT },
      fs,
      log: () => {},
      argv: ['--scope', 'user', '--gate', '--apply'],
    });
    assert.equal(r2.code, 0);
    assert.equal(r2.applied, false);
    assert.equal(r2.plan.idempotent, true);
    assert.equal(fs.writes.length, 1, 'second run must not write');
    assert.equal(fs.files[USER_SETTINGS], bytesAfterFirst);
  });

  test('--uninstall --apply removes ONLY our gate hook and preserves unrelated hooks/keys', async () => {
    const before = {
      model: 'claude-sonnet-4-6',
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'python3 ~/.claude/core/guard/hub_gate.py' }] },
          { matcher: 'Bash', hooks: [{ type: 'command', command: GATE_HOOK_COMMAND, timeout: 10 }] },
        ],
      },
    };
    const fs = fakeFs({ [USER_SETTINGS]: JSON.stringify(before, null, 2) });

    const r1 = await runInstall({
      env: { HOME, CLAUDE_PROJECT_DIR: PROJECT },
      fs,
      log: () => {},
      argv: ['--scope', 'user', '--gate', '--uninstall', '--apply'],
    });
    assert.equal(r1.code, 0);
    assert.equal(r1.applied, true);

    const after = JSON.parse(fs.files[USER_SETTINGS]);
    assert.equal(after.model, 'claude-sonnet-4-6');
    assert.equal(after.hooks.PreToolUse.length, 1);
    assert.equal(after.hooks.PreToolUse[0].hooks[0].command, 'python3 ~/.claude/core/guard/hub_gate.py');
    assert.equal(detectGateRegistration(after).present, false);

    // Second uninstall is idempotent
    const r2 = await runInstall({
      env: { HOME, CLAUDE_PROJECT_DIR: PROJECT },
      fs,
      log: () => {},
      argv: ['--scope', 'user', '--gate', '--uninstall', '--apply'],
    });
    assert.equal(r2.code, 0);
    assert.equal(r2.applied, false);
    assert.equal(r2.plan.idempotent, true);
  });

  test('refuses unparseable ~/.claude/settings.json without touching it', async () => {
    const broken = '{ not valid json';
    const fs = fakeFs({ [USER_SETTINGS]: broken });
    const out = [];
    const res = await runInstall({
      env: { HOME, CLAUDE_PROJECT_DIR: PROJECT },
      fs,
      log: (s) => out.push(s),
      argv: ['--scope', 'user', '--gate', '--apply'],
    });
    assert.equal(res.code, 1);
    assert.equal(fs.writes.length, 0);
    assert.equal(fs.files[USER_SETTINGS], broken);
    assert.match(out.join('\n'), /REFUSING/);
  });

  test('classifyGateCommand & planUserGateMerge collapse duplicates', () => {
    assert.equal(classifyGateCommand('npx -y @idea-base/mcp-server@latest gate'), true);
    assert.equal(classifyGateCommand('idea-base-mcp gate'), true);
    assert.equal(classifyGateCommand('python3 ~/.claude/core/guard/hub_gate.py'), false);

    const dup = {
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: GATE_HOOK_COMMAND, timeout: 10 }] },
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'idea-base-mcp gate', timeout: 10 }] },
        ],
      },
    };
    const plan = planUserGateMerge(dup);
    assert.equal(plan.idempotent, false);
    assert.equal(detectGateRegistration(plan.next).count, 1);
    assert.equal(planUserGateMerge(plan.next).idempotent, true);
  });

  test('doctor and setup surface user-scope merge gate status', async () => {
    const installedUser = {
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: GATE_HOOK_COMMAND, timeout: 10 }] },
        ],
      },
    };
    const fs = fakeFs({ [USER_SETTINGS]: JSON.stringify(installedUser, null, 2) });

    const docOut = [];
    const doc = await runDoctor({
      env: { HOME, CLAUDE_PROJECT_DIR: PROJECT, IDEA_BASE_API_KEY: 'ib_SAMPLEkey' },
      fs,
      log: (s) => docOut.push(s),
    });
    assert.equal(doc.userGate?.installed, true);
    assert.match(docOut.join('\n'), /user-scope merge gate/i);
    assert.match(docOut.join('\n'), /INSTALLED/);

    const setupInstalledOut = [];
    await runSetup({
      env: { HOME, CLAUDE_PROJECT_DIR: PROJECT },
      fs,
      log: (s) => setupInstalledOut.push(s),
    });
    assert.match(setupInstalledOut.join('\n'), /USER-SCOPE MERGE GATE/);
    assert.match(setupInstalledOut.join('\n'), /INSTALLED/);

    // When NOT installed, setup prints the exact install --scope user --gate command
    const emptyFs = fakeFs({});
    const setupEmptyOut = [];
    await runSetup({
      env: { HOME, CLAUDE_PROJECT_DIR: PROJECT },
      fs: emptyFs,
      log: (s) => setupEmptyOut.push(s),
    });
    assert.match(setupEmptyOut.join('\n'), /USER-SCOPE MERGE GATE/);
    assert.match(setupEmptyOut.join('\n'), /NOT INSTALLED/);
    assert.match(setupEmptyOut.join('\n'), /install --scope user --gate/);

    // Also inspectUserGate reports not installed when absent
    const inspected = inspectUserGate({ env: { HOME }, fs: emptyFs });
    assert.equal(inspected.gate.present, false);
  });

  test('runCli dispatches gate subcommand cleanly', async () => {
    const out = [];
    const res = await runCli(['gate', '--help'], { env: {}, log: (s) => out.push(s) });
    assert.equal(res.code, 0);
    assert.match(out.join('\n'), /Usage:/);
  });
});
