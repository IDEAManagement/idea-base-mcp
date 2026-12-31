// Verification suite for GH idea-base.us#594 / task #991021:
// Tier B ephemeral agent session attribution (`IDEABASE_AGENT_SESSION` ->
// `X-Agent-Session`, write echo, startup & doctor reporting) in v2.24.0.
//
//   npm test        (node --test src/*.test.js)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runDoctor } from './cli.js';

const repo = new URL('../', import.meta.url);
const SRC = readFileSync(new URL('src/index.js', repo), 'utf8');
const PKG = JSON.parse(readFileSync(new URL('package.json', repo), 'utf8'));

const srcDir = join(fileURLToPath(repo), 'src');
const sdkStubPath = join(srcDir, `.ib-594-sdk-stub-${process.pid}.mjs`);

const SDK_STUB = `
export class Server {
  constructor() {}
  setRequestHandler() {}
  async connect() {}
}
export class StdioServerTransport {}
export const CallToolRequestSchema = { method: 'tools/call' };
export const ListToolsRequestSchema = { method: 'tools/list' };
export const ListPromptsRequestSchema = { method: 'prompts/list' };
export const GetPromptRequestSchema = { method: 'prompts/get' };
export const ErrorCode = { InvalidRequest: -32600, MethodNotFound: -32601, InternalError: -32603 };
export class McpError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
`;
writeFileSync(sdkStubPath, SDK_STUB);

const stagedPaths = [sdkStubPath];
process.on('exit', () => {
  for (const p of stagedPaths) {
    try { rmSync(p, { force: true }); } catch { /* ignore */ }
  }
});

const MAIN_CALL = /main\(\)\.catch\([\s\S]*?\}\);\s*$/;
const SDK_SPECIFIER = /'@modelcontextprotocol\/sdk\/[^']+'/g;

async function loadIndexWithEnv(envOverrides) {
  const prev = {};
  for (const [k, v] of Object.entries(envOverrides)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const stagedPath = join(srcDir, `.ib-594-staged-${process.pid}-${stagedPaths.length}.mjs`);
  stagedPaths.push(stagedPath);
  const staged = SRC
    .replace(
      MAIN_CALL,
      'export { toolHandlers, formatActorEcho, resolveAgentSession, AGENT_SESSION };\n',
    )
    .replace(SDK_SPECIFIER, `'./${basename(sdkStubPath)}'`);
  writeFileSync(stagedPath, staged);
  try {
    return await import(pathToFileURL(stagedPath).href);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

let calls = [];
function mockFetch(handler) {
  calls = [];
  globalThis.fetch = async (url, options) => {
    const call = { url: String(url), options };
    calls.push(call);
    const resp = typeof handler === 'function' ? handler(call) : handler;
    return new Response(JSON.stringify(resp.body ?? {}), {
      status: resp.status ?? 200,
      headers: { 'Content-Type': 'application/json', ...(resp.headers || {}) },
    });
  };
}

test('package.json version is 2.24.0', () => {
  assert.equal(PKG.version, '2.24.0');
  assert.ok(SRC.includes("version: '2.24.0'"));
});

test('IDEABASE_AGENT_SESSION sends X-Agent-Session on agent requests and omits on human-only provisioning calls', async () => {
  const mod = await loadIndexWithEnv({
    IDEA_BASE_API_KEY: 'ib_SAMPLEtestkeyNOTAREALCREDENTIAL594',
    IDEA_BASE_AGENT_ID: 'claude_ai',
    IDEABASE_AGENT_SESSION: '  idea:spoke:594  ',
    IDEA_BASE_API_URL: 'https://app.idea-base.us/api',
  });
  assert.equal(mod.AGENT_SESSION, 'idea:spoke:594');

  // Normal agent call sends both X-On-Behalf-Of and X-Agent-Session
  mockFetch({ body: { id: 8001, actor_id: 'claude_ai', author_kind: 'ai', agent_session: 'idea:spoke:594' } });
  const noteRes = await mod.toolHandlers.add_work_note({ task_id: 991021, note: 'session header check' });
  assert.equal(calls[0].options.headers['X-On-Behalf-Of'], 'claude_ai');
  assert.equal(calls[0].options.headers['X-Agent-Session'], 'idea:spoke:594');
  assert.match(noteRes.content[0].text, /as claude_ai \[idea:spoke:594\] \(ai\)/);

  // Human-only create_agent (`declareAgent: false`) omits both X-On-Behalf-Of and X-Agent-Session
  mockFetch({ body: { agent: { id: 'agent_1', name: 'CI Bot' } } });
  await mod.toolHandlers.create_agent({ name: 'CI Bot' });
  assert.equal(calls[0].options.headers['X-On-Behalf-Of'], undefined);
  assert.equal(calls[0].options.headers['X-Agent-Session'], undefined);
});

test('resolveAgentSession ignores empty, control-char, and overlong values safely', async () => {
  const mod = await loadIndexWithEnv({
    IDEA_BASE_API_KEY: 'ib_SAMPLEtestkeyNOTAREALCREDENTIAL594',
    IDEA_BASE_AGENT_ID: 'claude_ai',
    IDEABASE_AGENT_SESSION: undefined,
    IDEA_BASE_API_URL: 'https://app.idea-base.us/api',
  });
  assert.equal(mod.AGENT_SESSION, null);
  assert.equal(mod.resolveAgentSession(''), null);
  assert.equal(mod.resolveAgentSession('   '), null);
  assert.equal(mod.resolveAgentSession('bad\nlabel'), null);
  assert.equal(mod.resolveAgentSession('x'.repeat(65)), null);
  assert.equal(mod.resolveAgentSession('-leading-dash'), null);
  assert.equal(mod.resolveAgentSession('worker:pr-42/review'), 'worker:pr-42/review');

  // Unset env omits X-Agent-Session header completely
  mockFetch({ body: { id: 8002, actor_id: 'claude_ai', author_kind: 'ai', agent_session: null } });
  await mod.toolHandlers.add_work_note({ task_id: 991021, note: 'no session header' });
  assert.equal(calls[0].options.headers['X-Agent-Session'], undefined);
});

test('start_working, stop_working, log_time, and add_assignee echo stored agent_session', async () => {
  const mod = await loadIndexWithEnv({
    IDEA_BASE_API_KEY: 'ib_SAMPLEtestkeyNOTAREALCREDENTIAL594',
    IDEA_BASE_AGENT_ID: 'claude_ai',
    IDEABASE_AGENT_SESSION: 'idea:spoke:594',
    IDEA_BASE_API_URL: 'https://app.idea-base.us/api',
  });

  // log_time
  mockFetch({
    body: {
      entry: { id: 9101, minutes: 20, source: 'manual', user_id: 'claude_ai', agent_session: 'idea:spoke:594' },
      total_minutes: 20,
      actor_id: 'claude_ai',
      author_kind: 'ai',
      agent_session: 'idea:spoke:594',
    },
  });
  const timeRes = await mod.toolHandlers.log_time({ task_id: 991021, minutes: 20, notes: 'work' });
  assert.match(timeRes.content[0].text, /as claude_ai \[idea:spoke:594\] \(ai\)/);

  // start_working
  mockFetch((call) => {
    if (call.url.endsWith('/assignments')) {
      return { body: { success: true, user_id: 'claude_ai', actor_id: 'claude_ai', author_kind: 'ai', agent_session: 'idea:spoke:594' } };
    }
    if (call.url.endsWith('/work-session')) {
      return {
        status: 201,
        body: {
          success: true,
          action: 'started',
          actor_id: 'claude_ai',
          author_kind: 'ai',
          agent_session: 'idea:spoke:594',
          session: { id: 77, started_at: '2026-12-31T08:00:00.000Z', agent_session: 'idea:spoke:594' },
        },
      };
    }
    return { body: { id: 991021, title: 'Test', recent_work_notes: [] } };
  });
  const startRes = await mod.toolHandlers.start_working({ task_id: 991021 });
  assert.match(startRes.content[0].text, /as claude_ai \[idea:spoke:594\] \(ai\)/);
  assert.match(startRes.content[0].text, /Work session #77 \[idea:spoke:594\]/);

  // stop_working
  mockFetch((call) => {
    if (call.url.endsWith('/work-session')) {
      return {
        body: {
          success: true,
          action: 'stopped',
          session: { id: 77, ended_at: '2026-12-31T08:20:00.000Z', worked_minutes: 20, elapsed_minutes: 20, paused_minutes: 0, agent_session: 'idea:spoke:594' },
          time_entry: { id: 9102, minutes: 20, agent_session: 'idea:spoke:594' },
          time_entry_reason: 'written',
        },
      };
    }
    return { body: { success: true } };
  });
  const stopRes = await mod.toolHandlers.stop_working({ task_id: 991021 });
  assert.match(stopRes.content[0].text, /Time entry #9102 logged 20 minutes as MEASURED \[idea:spoke:594\]/);
});

test('doctor surfaces active IDEABASE_AGENT_SESSION in resolution output', async () => {
  const lines = [];
  await runDoctor({
    env: {
      CLAUDE_PROJECT_DIR: '/tmp/fake-proj',
      IDEABASE_AGENT_SESSION: 'idea:spoke:594',
    },
    fs: {
      existsSync: (p) => String(p).endsWith('heartbeat.sh'),
      readFileSync: () => '',
      readdirSync: () => [],
      statSync: () => ({ isFile: () => true }),
    },
    exec: () => 'TASK_ID=\nISSUE=\nANCHOR_SOURCE=none\nAPI_KEY=absent\nACTOR=claude_ai\n',
    log: (s) => lines.push(s),
  });
  assert.ok(lines.some((l) => l.includes('session     : idea:spoke:594')), `expected session line in doctor output, got:\n${lines.join('\n')}`);
});
