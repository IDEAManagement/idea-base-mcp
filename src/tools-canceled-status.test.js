// First-class "canceled" terminal task status over the MCP.
// idea-base.us GH #583 / IDEA Base task #991577 (v2.21.0).
//
//   npm test        (node --test src/*.test.js)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = new URL('../', import.meta.url);
const SRC = readFileSync(new URL('src/index.js', repo), 'utf8');

const srcDir = join(fileURLToPath(repo), 'src');
const stagedPath = join(srcDir, `.ib-canceled-staged-${process.pid}.mjs`);
const sdkStubPath = join(srcDir, `.ib-canceled-sdk-stub-${process.pid}.mjs`);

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
  .replace(MAIN_CALL, 'export { toolHandlers, tools };\n')
  .replace(SDK_SPECIFIER, `'./${basename(sdkStubPath)}'`);
writeFileSync(stagedPath, staged);
process.on('exit', () => {
  for (const p of [stagedPath, sdkStubPath]) {
    try { rmSync(p, { force: true }); } catch { /* best effort */ }
  }
});

process.env.IDEA_BASE_API_KEY = 'ib_SAMPLEtestkeyNOTAREALCREDENTIAL1';
process.env.IDEA_BASE_AGENT_ID = 'sample_test_agent';
process.env.IDEA_BASE_API_URL = 'https://app.idea-base.us/api';

const { toolHandlers, tools } = await import(pathToFileURL(stagedPath).href);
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
      headers: { 'Content-Type': 'application/json' },
    });
  };
}
const bodyOf = (call) => (call.options?.body ? JSON.parse(call.options.body) : null);

test('tool schemas expose "canceled" status and canceled_reason parameter', () => {
  const updateStatus = byName.get('update_task_status');
  const listTasks = byName.get('list_tasks');
  const searchTasks = byName.get('search_tasks');
  const updateTask = byName.get('update_task');
  const getTask = byName.get('get_task');

  assert.ok(updateStatus.inputSchema.properties.status.enum.includes('canceled'),
    'update_task_status must allow canceled');
  assert.ok(updateStatus.inputSchema.properties.canceled_reason,
    'update_task_status must expose canceled_reason');
  assert.ok(listTasks.inputSchema.properties.status.enum.includes('canceled'),
    'list_tasks must allow status=canceled');
  assert.ok(searchTasks.inputSchema.properties.status.enum.includes('canceled'),
    'search_tasks must allow status=canceled');
  assert.ok(updateTask.inputSchema.properties.canceled_reason,
    'update_task must expose canceled_reason');
  assert.match(getTask.description, /canceled_reason/);
  assert.match(getTask.description, /canceled_at/);
});

test('update_task_status forwards status="canceled" and optional canceled_reason and surfaces them', async () => {
  mockFetch({
    body: {
      id: 501,
      status: 'canceled',
      canceled_reason: 'Superseded by #590',
      canceled_at: '2026-12-28 23:00:00',
    },
  });

  const res = await toolHandlers.update_task_status({
    task_id: 501,
    status: 'canceled',
    canceled_reason: 'Superseded by #590',
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/tasks\/501\/status$/);
  assert.equal(calls[0].options.method, 'PUT');
  assert.deepEqual(bodyOf(calls[0]), {
    status: 'canceled',
    canceled_reason: 'Superseded by #590',
  });
  assert.match(res.content[0].text, /status updated to "canceled"/);
  assert.match(res.content[0].text, /Superseded by #590/);
  assert.match(res.content[0].text, /2026-12-28 23:00:00/);
});

test('update_task forwards canceled_reason including null to clear', async () => {
  mockFetch({ body: { id: 502, canceled_reason: 'Scope dropped' } });
  await toolHandlers.update_task({ task_id: 502, canceled_reason: 'Scope dropped' });
  assert.deepEqual(bodyOf(calls[0]), { canceled_reason: 'Scope dropped' });

  mockFetch({ body: { id: 502, canceled_reason: null } });
  await toolHandlers.update_task({ task_id: 502, canceled_reason: null });
  assert.deepEqual(bodyOf(calls[0]), { canceled_reason: null });
});

test('list_tasks and search_tasks filter by status=canceled and surface canceled fields in compact rows', async () => {
  mockFetch({
    body: [
      {
        id: 601,
        title: 'Dropped feature',
        status: 'canceled',
        priority: 2,
        estimated_minutes: 60,
        time_spent: 0,
        due_date: null,
        description: 'No longer needed',
        canceled_at: '2026-12-28 20:00:00',
        canceled_reason: 'Replaced by v2 architecture',
      },
    ],
  });

  const listed = await toolHandlers.list_tasks({ project_id: 42, status: 'canceled' });
  assert.match(calls[0].url, /\/projects\/42\/tasks\?status=canceled$/);
  const rows = JSON.parse(listed.content[0].text);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'canceled');
  assert.equal(rows[0].canceled_at, '2026-12-28 20:00:00');
  assert.equal(rows[0].canceled_reason, 'Replaced by v2 architecture');

  mockFetch({ body: [{ id: 601, title: 'Dropped feature', status: 'canceled' }] });
  const searched = await toolHandlers.search_tasks({ query: 'Dropped', status: 'canceled' });
  assert.match(calls[0].url, /\/tasks\/search\?q=Dropped&status=canceled$/);
  const sRows = JSON.parse(searched.content[0].text);
  assert.equal(sRows[0].status, 'canceled');
});

test('get_task and start_working surface canceled_reason and canceled_at', async () => {
  mockFetch((call) => {
    if (call.url.endsWith('/assignments')) return { body: { success: true } };
    if (call.url.endsWith('/work-session')) return { body: { action: 'started', session: { id: 12, started_at: '2026-12-28T23:00:00Z' } } };
    if (call.url.endsWith('/tasks/707')) {
      return {
        body: {
          id: 707,
          status: 'canceled',
          canceled_at: '2026-12-28 19:45:00',
          canceled_reason: 'Duplicate of #708',
          resume_context: null,
          recent_work_notes: [],
        },
      };
    }
    return { body: {} };
  });

  const got = await toolHandlers.get_task({ task_id: 707 });
  const parsed = JSON.parse(got.content[0].text);
  assert.equal(parsed.status, 'canceled');
  assert.equal(parsed.canceled_at, '2026-12-28 19:45:00');
  assert.equal(parsed.canceled_reason, 'Duplicate of #708');

  const started = await toolHandlers.start_working({ task_id: 707 });
  const text = started.content[0].text;
  assert.match(text, /--- Canceled ---/);
  assert.match(text, /Canceled at: 2026-12-28 19:45:00/);
  assert.match(text, /Canceled reason: Duplicate of #708/);
});
