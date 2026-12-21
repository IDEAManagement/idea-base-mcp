// Red-to-green tests for GH #559 / IDEA Base task #991515 (v2.19.0):
//   - verify_task raises HTTP request timeout from 30s to 120s (normal requests stay at 30s)
//   - list_work_notes(task_id, limit, offset) reads GET /api/tasks/:id/activity, filters to
//     work_note entries, paginates newest-first with { notes, total, limit, offset, has_more }
//   - get_task supports optional notes_limit > 5 via /activity fallback
//   - add_tasks_to_sprint and remove_tasks_from_sprint return compact summaries (no tasks array dump)
//   - create_task exposes and forwards sprint_id
//   - create_project exposes and forwards github_repo_url
//   - package.json, package-lock.json, and serverInfo.version all synced to 2.19.0
//
//   npm test        (node --test src/*.test.js)

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = new URL('../', import.meta.url);
const REPO_PATH = fileURLToPath(repo);
const SRC = readFileSync(new URL('src/index.js', repo), 'utf8');

const srcDir = join(REPO_PATH, 'src');
const stagedPath = join(srcDir, `.ib-quickwins-staged-${process.pid}.mjs`);
const sdkStubPath = join(srcDir, `.ib-quickwins-sdk-stub-${process.pid}.mjs`);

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
    const resp = typeof handler === 'function' ? await handler(call) : handler;
    return new Response(JSON.stringify(resp.body ?? {}), {
      status: resp.status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}
const bodyOf = (call) => (call.options?.body ? JSON.parse(call.options.body) : null);

describe('version sync', () => {
  test('package.json, package-lock.json, and serverInfo.version stay in sync', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_PATH, 'package.json'), 'utf8'));
    const lock = JSON.parse(readFileSync(join(REPO_PATH, 'package-lock.json'), 'utf8'));
    assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
    assert.equal(lock.version, pkg.version);
    assert.equal(lock.packages?.['']?.version, pkg.version);
    assert.ok(SRC.includes(`version: '${pkg.version}'`), `src/index.js serverInfo.version must match ${pkg.version}`);
  });
});

describe('verify_task 120s HTTP timeout', () => {
  test('verify_task sets a 120s abort timer while normal calls keep 30s', async () => {
    const delays = [];
    const origSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn, delay, ...rest) => {
      delays.push(delay);
      return origSetTimeout(fn, delay, ...rest);
    };
    try {
      mockFetch({ body: { score: 0.95, confidence: 'high' } });
      await toolHandlers.verify_task({ task_id: 991515 });
      assert.ok(delays.includes(120_000), `expected 120000ms timeout for verify_task, saw: ${JSON.stringify(delays)}`);

      delays.length = 0;
      mockFetch({ body: { id: 991515, title: 'Sample' } });
      await toolHandlers.get_task({ task_id: 991515 });
      assert.ok(delays.includes(30_000), `expected 30000ms default timeout for get_task, saw: ${JSON.stringify(delays)}`);
    } finally {
      globalThis.setTimeout = origSetTimeout;
    }
  });

  test('verify_task timeout error reports 120s', async () => {
    globalThis.fetch = async () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    };
    await assert.rejects(
      () => toolHandlers.verify_task({ task_id: 991515 }),
      /timed out after 120s/
    );
  });
});

describe('list_work_notes tool', () => {
  test('list_work_notes schema is registered with task_id, limit, offset', () => {
    const tool = byName.get('list_work_notes');
    assert.ok(tool, 'list_work_notes must be declared in tools');
    assert.deepEqual(tool.inputSchema.required, ['task_id']);
    assert.ok(tool.inputSchema.properties.task_id);
    assert.ok(tool.inputSchema.properties.limit);
    assert.ok(tool.inputSchema.properties.offset);
  });

  test('list_work_notes filters /activity to work_note entries and paginates newest-first', async () => {
    const activity = [
      { id: 1, event_type: 'created', event_data: '{"title":"T"}', created_at: '2026-12-01 00:00:00', author_name: 'Tadd', author_kind: 'human' },
      { id: 2, event_type: 'work_note', event_data: '{"note":"Note 1 oldest"}', created_at: '2026-12-01 01:00:00', is_internal: 1, author_name: 'Agent', author_kind: 'ai' },
      { id: 3, event_type: 'status_changed', event_data: '{"status":"in_progress"}', created_at: '2026-12-01 02:00:00', author_name: 'Agent', author_kind: 'ai' },
      { id: 4, event_type: 'work_note', event_data: '{"note":"Note 2"}', created_at: '2026-12-01 03:00:00', is_internal: 1, author_name: 'Agent', author_kind: 'ai' },
      { id: 5, event_type: 'work_note', event_data: '{"note":"Note 3"}', created_at: '2026-12-01 04:00:00', is_internal: 0, author_name: 'Tadd', author_kind: 'human' },
      { id: 6, event_type: 'comment', event_data: '{"comment":"Hi"}', created_at: '2026-12-01 05:00:00', author_name: 'Tadd', author_kind: 'human' },
      { id: 7, event_type: 'work_note', event_data: '{"note":"Note 4 newest"}', created_at: '2026-12-01 06:00:00', is_internal: 1, author_name: 'Agent', author_kind: 'ai' },
    ];
    mockFetch({ body: activity });

    const page1Res = await toolHandlers.list_work_notes({ task_id: 991499, limit: 2, offset: 0 });
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/tasks\/991499\/activity$/);
    const page1 = JSON.parse(page1Res.content[0].text);
    assert.equal(page1.total, 4);
    assert.equal(page1.limit, 2);
    assert.equal(page1.offset, 0);
    assert.equal(page1.has_more, true);
    assert.deepEqual(page1.notes.map((n) => n.id), [7, 5]);
    assert.equal(page1.notes[0].note, 'Note 4 newest');
    assert.equal(page1.notes[1].note, 'Note 3');

    const page2Res = await toolHandlers.list_work_notes({ task_id: 991499, limit: 2, offset: 2 });
    const page2 = JSON.parse(page2Res.content[0].text);
    assert.equal(page2.total, 4);
    assert.equal(page2.limit, 2);
    assert.equal(page2.offset, 2);
    assert.equal(page2.has_more, false);
    assert.deepEqual(page2.notes.map((n) => n.id), [4, 2]);
    assert.equal(page2.notes[1].note, 'Note 1 oldest');
  });
});

describe('compact sprint mutation responses', () => {
  test('add_tasks_to_sprint returns compact summary without full tasks array dump', async () => {
    mockFetch({
      body: {
        sprint_id: 25,
        added: [991515],
        already_present: [991510],
        refused: [],
        stats: { task_count: 18, done_count: 12, open_count: 6 },
        tasks: Array.from({ length: 18 }, (_, i) => ({ id: i + 1, title: `Huge Task ${i + 1}`, summary: 'x'.repeat(200) })),
      },
    });
    const res = await toolHandlers.add_tasks_to_sprint({ sprint_id: 25, task_ids: [991515, 991510] });
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.sprint_id, 25);
    assert.deepEqual(parsed.added, [991515]);
    assert.deepEqual(parsed.already_present, [991510]);
    assert.deepEqual(parsed.refused, []);
    assert.deepEqual(parsed.stats, { task_count: 18, done_count: 12, open_count: 6 });
    assert.equal('tasks' in parsed, false, 'must NOT dump the full sprint tasks list');
  });

  test('remove_tasks_from_sprint returns compact summary without full tasks array dump', async () => {
    mockFetch({
      body: {
        sprint_id: 25,
        removed: 1,
        stats: { task_count: 17, done_count: 12, open_count: 5 },
        tasks: Array.from({ length: 17 }, (_, i) => ({ id: i + 1, title: `Huge Task ${i + 1}` })),
      },
    });
    const res = await toolHandlers.remove_tasks_from_sprint({ sprint_id: 25, task_ids: [991515] });
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.sprint_id, 25);
    assert.equal(parsed.removed, 1);
    assert.deepEqual(parsed.stats, { task_count: 17, done_count: 12, open_count: 5 });
    assert.equal('tasks' in parsed, false, 'must NOT dump the full sprint tasks list');
  });
});

describe('create_task sprint_id & create_project github_repo_url schema parity', () => {
  test('create_task schema exposes sprint_id and handler forwards it', async () => {
    const tool = byName.get('create_task');
    assert.ok(tool.inputSchema.properties.sprint_id, 'create_task must expose sprint_id');
    mockFetch({ body: { id: 999, title: 'Sprint task', sprint_id: 25 } });
    await toolHandlers.create_task({ project_id: 990303, title: 'Sprint task', sprint_id: 25 });
    assert.equal(calls.length, 1);
    assert.equal(bodyOf(calls[0]).sprint_id, 25);
  });

  test('create_project schema exposes github_repo_url and handler forwards it', async () => {
    const tool = byName.get('create_project');
    assert.ok(tool.inputSchema.properties.github_repo_url, 'create_project must expose github_repo_url');
    mockFetch({ body: { id: 777, name: 'Repo project', github_repo_url: 'https://github.com/IDEAManagement/idea-base.us' } });
    await toolHandlers.create_project({
      name: 'Repo project',
      product_id: 1,
      github_repo_url: 'https://github.com/IDEAManagement/idea-base.us',
    });
    assert.equal(calls.length, 1);
    assert.equal(bodyOf(calls[0]).github_repo_url, 'https://github.com/IDEAManagement/idea-base.us');
  });
});
