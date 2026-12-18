// Structured handoff fields and 600-char resume_context cap over the MCP.
// idea-base.us GH #545 / IDEA Base task #991489 (v2.16.0).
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
const stagedPath = join(srcDir, `.ib-handoff-staged-${process.pid}.mjs`);
const sdkStubPath = join(srcDir, `.ib-handoff-sdk-stub-${process.pid}.mjs`);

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

test('set_resume_context schema exposes handoff_* fields and documents 600-char limit', () => {
  const tool = byName.get('set_resume_context');
  assert.ok(tool, 'set_resume_context must exist');
  assert.match(tool.description, /600/);
  const props = tool.inputSchema.properties;
  assert.match(props.context?.description || '', /600/);
  assert.ok(props.handoff_changed, 'missing handoff_changed property');
  assert.ok(props.handoff_preview_url, 'missing handoff_preview_url property');
  assert.ok(props.handoff_needs_human, 'missing handoff_needs_human property');
});

test('stop_working schema exposes handoff_* fields and documents 600-char limit', () => {
  const tool = byName.get('stop_working');
  assert.ok(tool, 'stop_working must exist');
  assert.match(tool.description, /600/);
  const props = tool.inputSchema.properties;
  assert.match(props.resume_context?.description || '', /600/);
  assert.ok(props.handoff_changed, 'missing handoff_changed property');
  assert.ok(props.handoff_preview_url, 'missing handoff_preview_url property');
  assert.ok(props.handoff_needs_human, 'missing handoff_needs_human property');
});

test('set_resume_context forwards context + structured handoff fields and supports null clearing', async () => {
  mockFetch({ body: { id: 42 } });
  await toolHandlers.set_resume_context({
    task_id: 42,
    context: 'Done: API wired. Next: UI.',
    handoff_changed: 'Added _lib/handoff.js',
    handoff_preview_url: 'https://app.idea-base.us/#task/42',
    handoff_needs_human: 'Approve v2.16.0',
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/tasks\/42$/);
  assert.equal(calls[0].options.method, 'PUT');
  assert.deepEqual(bodyOf(calls[0]), {
    resume_context: 'Done: API wired. Next: UI.',
    handoff_changed: 'Added _lib/handoff.js',
    handoff_preview_url: 'https://app.idea-base.us/#task/42',
    handoff_needs_human: 'Approve v2.16.0',
  });

  // Clearing handoff_needs_human with null without touching resume_context
  mockFetch({ body: { id: 42 } });
  await toolHandlers.set_resume_context({
    task_id: 42,
    handoff_needs_human: null,
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(bodyOf(calls[0]), { handoff_needs_human: null });
});

test('stop_working forwards resume_context and structured handoff fields in one PUT /tasks/:id', async () => {
  mockFetch((call) => {
    if (call.url.endsWith('/work-session') && call.options.method === 'DELETE') {
      return { body: { session: { id: 9, ended_at: '2026-12-18T17:00:00Z', worked_minutes: 15, elapsed_minutes: 15, paused_minutes: 0 }, time_entry: { id: 88, minutes: 15 } } };
    }
    return { body: { ok: true } };
  });

  const res = await toolHandlers.stop_working({
    task_id: 55,
    resume_context: 'PR #546 open and CI green.',
    handoff_changed: 'Migration 093 + UI queue',
    handoff_preview_url: 'https://github.com/IDEAManagement/idea-base.us/pull/546',
    handoff_needs_human: 'Apply migration 093',
  });

  const putCall = calls.find((c) => c.url.endsWith('/tasks/55') && c.options.method === 'PUT');
  assert.ok(putCall, 'stop_working must call PUT /tasks/55');
  assert.deepEqual(bodyOf(putCall), {
    resume_context: 'PR #546 open and CI green.',
    handoff_changed: 'Migration 093 + UI queue',
    handoff_preview_url: 'https://github.com/IDEAManagement/idea-base.us/pull/546',
    handoff_needs_human: 'Apply migration 093',
  });
  assert.match(res.content[0].text, /Stopped working on task #55/);
});

test('start_working surfaces structured handoff fields alongside resume_context', async () => {
  mockFetch((call) => {
    if (call.url.endsWith('/assignments')) return { body: { success: true } };
    if (call.url.endsWith('/work-session')) return { body: { action: 'started', session: { id: 10, started_at: '2026-12-18T17:00:00Z' } } };
    if (call.url.endsWith('/tasks/77')) {
      return {
        body: {
          id: 77,
          resume_context: 'Ready for final deploy.',
          resume_context_author_kind: 'ai',
          handoff_changed: 'Built Needs Human dashboard widget',
          handoff_preview_url: 'https://app.idea-base.us/#dashboard',
          handoff_needs_human: 'Confirm dark theme contrast',
          needs_human: true,
          needs_human_summary: 'Confirm dark theme contrast',
          recent_work_notes: [],
        },
      };
    }
    return { body: {} };
  });

  const res = await toolHandlers.start_working({ task_id: 77 });
  const text = res.content[0].text;
  assert.match(text, /Built Needs Human dashboard widget/);
  assert.match(text, /https:\/\/app\.idea-base\.us\/#dashboard/);
  assert.match(text, /Confirm dark theme contrast/);
  assert.match(text, /Ready for final deploy\./);
});

test('package.json, package-lock.json, and serverInfo.version stay in sync', () => {
  const pkg = JSON.parse(readFileSync(new URL('package.json', repo), 'utf8'));
  const lock = JSON.parse(readFileSync(new URL('package-lock.json', repo), 'utf8'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages?.['']?.version, pkg.version);
  assert.match(SRC, new RegExp(`version:\\s*'${pkg.version.replace(/\./g, '\\.')}'`));
});
