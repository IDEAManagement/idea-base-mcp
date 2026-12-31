// Red-to-green verification suite for GH idea-base.us#591 / task #990482
// (honest actor echo + stale MCP guardrails) and idea-base-mcp#7 (nullable
// github_pr_url on update_task) in @idea-base/mcp-server@2.23.0.
//
//   npm test        (node --test src/*.test.js)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = new URL('../', import.meta.url);
const SRC = readFileSync(new URL('src/index.js', repo), 'utf8');
const PKG = JSON.parse(readFileSync(new URL('package.json', repo), 'utf8'));

const srcDir = join(fileURLToPath(repo), 'src');
const stagedPath = join(srcDir, `.ib-591-staged-${process.pid}.mjs`);
const sdkStubPath = join(srcDir, `.ib-591-sdk-stub-${process.pid}.mjs`);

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

const MAIN_CALL = /main\(\)\.catch\([\s\S]*?\}\);\s*$/;
assert.ok(MAIN_CALL.test(SRC), 'could not find trailing main().catch(...)');

const SDK_SPECIFIER = /'@modelcontextprotocol\/sdk\/[^']+'/g;
const staged = SRC
  .replace(
    MAIN_CALL,
    'export { toolHandlers, tools, validateArgs, formatActorEcho, serverStaleNudge, __resetServerStaleNotice };\n',
  )
  .replace(SDK_SPECIFIER, `'./${basename(sdkStubPath)}'`);
writeFileSync(stagedPath, staged);
process.on('exit', () => {
  for (const p of [stagedPath, sdkStubPath]) {
    try { rmSync(p, { force: true }); } catch { /* best effort */ }
  }
});

process.env.IDEA_BASE_API_KEY = 'ib_SAMPLEtestkeyNOTAREALCREDENTIAL1';
process.env.IDEA_BASE_AGENT_ID = 'claude_ai';
process.env.IDEA_BASE_API_URL = 'https://app.idea-base.us/api';

const {
  toolHandlers,
  tools,
  validateArgs,
  formatActorEcho,
  serverStaleNudge,
  __resetServerStaleNotice,
} = await import(pathToFileURL(stagedPath).href);
const byName = new Map(tools.map((t) => [t.name, t]));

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
const bodyOf = (call) => (call.options?.body ? JSON.parse(call.options.body) : null);

test('package.json version is 2.23.0 and matches src/index.js serverInfo.version', () => {
  assert.equal(PKG.version, '2.23.0');
  assert.ok(SRC.includes("version: '2.23.0'"));
  assert.ok(SRC.includes('IDEA Base MCP Server v${PACKAGE_VERSION}'));
});

test('apiRequest sends X-Idea-Base-MCP-Version header matching package version', async () => {
  mockFetch({ body: { id: 901, actor_id: 'claude_ai', author_kind: 'ai' } });
  await toolHandlers.add_work_note({ task_id: 100, note: 'version header check' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers['X-Idea-Base-MCP-Version'], PKG.version);
  assert.equal(calls[0].options.headers['X-On-Behalf-Of'], 'claude_ai');
});

test('X-Idea-Base-MCP-Stale response header triggers clear one-time staleness notice', async () => {
  __resetServerStaleNotice();
  mockFetch({
    body: { id: 902, actor_id: 'claude_ai', author_kind: 'ai' },
    headers: {
      'X-Idea-Base-MCP-Stale': '1',
      'X-Idea-Base-Min-MCP-Version': '2.2.0',
    },
  });
  await toolHandlers.add_work_note({ task_id: 100, note: 'stale header check' });
  const firstNotice = serverStaleNudge();
  assert.match(firstNotice, /STALE/i);
  assert.match(firstNotice, /2\.2\.0/);
  assert.match(firstNotice, /npx @idea-base\/mcp-server@latest update/);
  assert.equal(serverStaleNudge(), '', 'server staleness notice should fire at most once per process');
  __resetServerStaleNotice();
});

test('add_work_note echoes actual stored AI actor and loudly flags human fallback (never "as AI Agent")', async () => {
  mockFetch({ body: { id: 5001, actor_id: 'claude_ai', author_kind: 'ai' } });
  const aiRes = await toolHandlers.add_work_note({ task_id: 990482, note: 'AI write' });
  assert.match(aiRes.content[0].text, /as claude_ai \(ai\)/);
  assert.doesNotMatch(aiRes.content[0].text, /as AI Agent/);

  // Simulated fallback: API stored row under human key owner
  mockFetch({ body: { id: 5002, actor_id: 'passkey_KySjfd3wDpVX4hHgiYyNzQ', author_kind: 'human' } });
  const fallbackRes = await toolHandlers.add_work_note({ task_id: 990482, note: 'Fallback write' });
  assert.match(fallbackRes.content[0].text, /WARNING: stored as human \(passkey_KySjfd3wDpVX4hHgiYyNzQ\), NOT as claude_ai/);
  assert.doesNotMatch(fallbackRes.content[0].text, /as AI Agent/);
  assert.doesNotMatch(fallbackRes.content[0].text, /\(as claude_ai\)/);

  // Legacy/uninstrumented response omitting actor_id & author_kind never fabricates identity
  mockFetch({ body: { id: 5003 } });
  const legacyRes = await toolHandlers.add_work_note({ task_id: 990482, note: 'Legacy server write' });
  assert.match(legacyRes.content[0].text, /actor unconfirmed by server response/);
  assert.doesNotMatch(legacyRes.content[0].text, /as claude_ai|as AI Agent/);
});

test('add_comment, set_resume_context, update_task_status, and log_time all echo stored actor and flag fallback', async () => {
  // add_comment
  mockFetch({ body: { id: 6001, actor_id: 'passkey_owner', author_kind: 'human' } });
  const cRes = await toolHandlers.add_comment({ task_id: 100, comment: 'hello' });
  assert.match(cRes.content[0].text, /WARNING: stored as human \(passkey_owner\), NOT as claude_ai/);

  // set_resume_context
  mockFetch({
    body: {
      id: 100,
      resume_context: 'next step',
      resume_context_updated_by: 'passkey_owner',
      resume_context_author_kind: 'human',
      actor_id: 'passkey_owner',
      author_kind: 'human',
    },
  });
  const rcRes = await toolHandlers.set_resume_context({ task_id: 100, context: 'next step' });
  assert.match(rcRes.content[0].text, /WARNING: stored as human \(passkey_owner\), NOT as claude_ai/);

  // update_task_status
  mockFetch({ body: { id: 100, status: 'in_progress', actor_id: 'claude_ai', author_kind: 'ai' } });
  const stAi = await toolHandlers.update_task_status({ task_id: 100, status: 'in_progress' });
  assert.match(stAi.content[0].text, /as claude_ai \(ai\)/);

  mockFetch({ body: { id: 100, status: 'in_progress', actor_id: 'passkey_owner', author_kind: 'human' } });
  const stHuman = await toolHandlers.update_task_status({ task_id: 100, status: 'in_progress' });
  assert.match(stHuman.content[0].text, /WARNING: stored as human \(passkey_owner\), NOT as claude_ai/);

  // log_time
  mockFetch({
    body: {
      entry: { id: 7001, minutes: 12, source: 'manual', user_id: 'passkey_owner' },
      total_minutes: 12,
      actor_id: 'passkey_owner',
      author_kind: 'human',
    },
  });
  const tRes = await toolHandlers.log_time({ task_id: 100, minutes: 12, notes: 'fallback check' });
  assert.match(tRes.content[0].text, /WARNING: stored as human \(passkey_owner\), NOT as claude_ai/);
});

test('formatActorEcho flags mismatched AI agent id cleanly', () => {
  assert.equal(
    formatActorEcho({ actor_id: 'other_bot', author_kind: 'ai' }, null, 'claude_ai'),
    'WARNING: stored as ai (other_bot), NOT as claude_ai',
  );
  assert.equal(
    formatActorEcho({ attribution: { actor_id: 'claude_ai', author_kind: 'ai' } }, null, 'claude_ai'),
    'as claude_ai (ai)',
  );
});

test('idea-base-mcp#7: update_task exposes nullable github_pr_url and forwards set, omit, "", and null', async () => {
  const updSchema = byName.get('update_task').inputSchema;
  const crtSchema = byName.get('create_task').inputSchema;
  assert.deepEqual(updSchema.properties.github_pr_url.type, ['string', 'null']);
  assert.deepEqual(crtSchema.properties.github_pr_url.type, ['string', 'null']);

  // validateArgs preserves explicit null, empty string, and URL string
  assert.deepEqual(
    validateArgs('update_task', updSchema, {
      task_id: 990482,
      github_pr_url: 'https://github.com/IDEAManagement/idea-base.us/pull/592',
    }),
    { task_id: 990482, github_pr_url: 'https://github.com/IDEAManagement/idea-base.us/pull/592' },
  );
  assert.deepEqual(
    validateArgs('update_task', updSchema, { task_id: 990482, github_pr_url: null }),
    { task_id: 990482, github_pr_url: null },
  );
  assert.deepEqual(
    validateArgs('update_task', updSchema, { task_id: 990482, github_pr_url: '' }),
    { task_id: 990482, github_pr_url: '' },
  );

  // Set PR URL
  mockFetch({ body: { id: 990482, github_pr_url: 'https://github.com/IDEAManagement/idea-base.us/pull/592', github_pr_id: '592' } });
  await toolHandlers.update_task({
    task_id: 990482,
    github_pr_url: 'https://github.com/IDEAManagement/idea-base.us/pull/592',
  });
  assert.equal(bodyOf(calls[0]).github_pr_url, 'https://github.com/IDEAManagement/idea-base.us/pull/592');

  // Clear with null
  mockFetch({ body: { id: 990482, github_pr_url: null, github_pr_id: null } });
  await toolHandlers.update_task({ task_id: 990482, github_pr_url: null });
  assert.deepEqual(bodyOf(calls[0]), { github_pr_url: null });

  // Clear with ""
  mockFetch({ body: { id: 990482, github_pr_url: null, github_pr_id: null } });
  await toolHandlers.update_task({ task_id: 990482, github_pr_url: '' });
  assert.deepEqual(bodyOf(calls[0]), { github_pr_url: '' });

  // Omit leaves it untouched (not sent in PUT body)
  mockFetch({ body: { id: 990482, title: 'No PR touch' } });
  await toolHandlers.update_task({ task_id: 990482, title: 'No PR touch' });
  assert.equal('github_pr_url' in bodyOf(calls[0]), false);
});
