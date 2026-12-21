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

test('set_resume_context schema exposes handoff_* fields (including handoff_why <=300) and documents Why/Needs Tadd convention', () => {
  const tool = byName.get('set_resume_context');
  assert.ok(tool, 'set_resume_context must exist');
  assert.match(tool.description, /600/);
  assert.match(tool.description, /300/);
  assert.match(tool.description, /Why:/);
  assert.match(tool.description, /Needs Tadd:/);
  const props = tool.inputSchema.properties;
  assert.match(props.context?.description || '', /600/);
  assert.ok(props.handoff_why, 'missing handoff_why property');
  assert.match(props.handoff_why.description || '', /300/);
  assert.ok(props.handoff_changed, 'missing handoff_changed property');
  assert.ok(props.handoff_preview_url, 'missing handoff_preview_url property');
  assert.ok(props.handoff_needs_human, 'missing handoff_needs_human property');
});

test('stop_working schema exposes handoff_* fields (including handoff_why <=300) and documents Why/Needs Tadd convention', () => {
  const tool = byName.get('stop_working');
  assert.ok(tool, 'stop_working must exist');
  assert.match(tool.description, /600/);
  assert.match(tool.description, /300/);
  assert.match(tool.description, /Why:/);
  assert.match(tool.description, /Needs Tadd:/);
  const props = tool.inputSchema.properties;
  assert.match(props.resume_context?.description || '', /600/);
  assert.ok(props.handoff_why, 'missing handoff_why property');
  assert.match(props.handoff_why.description || '', /300/);
  assert.ok(props.handoff_changed, 'missing handoff_changed property');
  assert.ok(props.handoff_preview_url, 'missing handoff_preview_url property');
  assert.ok(props.handoff_needs_human, 'missing handoff_needs_human property');
});

test('create_task and update_task schemas expose handoff_why (<=300) and forward it cleanly', async () => {
  const createTool = byName.get('create_task');
  const updateTool = byName.get('update_task');
  assert.ok(createTool.inputSchema.properties.handoff_why, 'create_task missing handoff_why');
  assert.ok(updateTool.inputSchema.properties.handoff_why, 'update_task missing handoff_why');
  assert.match(createTool.inputSchema.properties.handoff_why.description, /300/);
  assert.match(updateTool.inputSchema.properties.handoff_why.description, /300/);

  mockFetch({ body: { id: 101, handoff_why: 'Plain-English user problem' } });
  await toolHandlers.create_task({
    project_id: 990303,
    title: 'Add Why field',
    handoff_why: 'Plain-English user problem',
  });
  assert.equal(calls.length, 1);
  assert.equal(bodyOf(calls[0]).handoff_why, 'Plain-English user problem');

  mockFetch({ body: { id: 101, handoff_why: null } });
  await toolHandlers.update_task({
    task_id: 101,
    handoff_why: null,
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(bodyOf(calls[0]), { handoff_why: null });
});

test('set_resume_context forwards context + structured handoff fields (including handoff_why) and supports null clearing', async () => {
  mockFetch({ body: { id: 42 } });
  await toolHandlers.set_resume_context({
    task_id: 42,
    context: 'Done: API wired. Next: UI.',
    handoff_why: 'So reviewers can decide in 5 seconds without opening GitHub',
    handoff_changed: 'Added _lib/handoff.js',
    handoff_preview_url: 'https://app.idea-base.us/#task/42',
    handoff_needs_human: 'Approve v2.20.0',
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/tasks\/42$/);
  assert.equal(calls[0].options.method, 'PUT');
  assert.deepEqual(bodyOf(calls[0]), {
    resume_context: 'Done: API wired. Next: UI.',
    handoff_why: 'So reviewers can decide in 5 seconds without opening GitHub',
    handoff_changed: 'Added _lib/handoff.js',
    handoff_preview_url: 'https://app.idea-base.us/#task/42',
    handoff_needs_human: 'Approve v2.20.0',
  });

  // Clearing handoff_why with null without touching resume_context
  mockFetch({ body: { id: 42 } });
  await toolHandlers.set_resume_context({
    task_id: 42,
    handoff_why: null,
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(bodyOf(calls[0]), { handoff_why: null });

  // Clearing handoff_needs_human with null without touching resume_context
  mockFetch({ body: { id: 42 } });
  await toolHandlers.set_resume_context({
    task_id: 42,
    handoff_needs_human: null,
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(bodyOf(calls[0]), { handoff_needs_human: null });
});

test('stop_working forwards resume_context and structured handoff fields (including handoff_why) in one PUT /tasks/:id', async () => {
  mockFetch((call) => {
    if (call.url.endsWith('/work-session') && call.options.method === 'DELETE') {
      return { body: { session: { id: 9, ended_at: '2026-12-18T17:00:00Z', worked_minutes: 15, elapsed_minutes: 15, paused_minutes: 0 }, time_entry: { id: 88, minutes: 15 } } };
    }
    return { body: { ok: true } };
  });

  const res = await toolHandlers.stop_working({
    task_id: 55,
    resume_context: 'PR #572 open and CI green.',
    handoff_why: 'Brokers need compliant MLS disclaimers on listing widgets',
    handoff_changed: 'Migration 096 + UI context block',
    handoff_preview_url: 'https://github.com/IDEAManagement/idea-base.us/pull/572',
    handoff_needs_human: 'Approve disclaimer wording',
  });

  const putCall = calls.find((c) => c.url.endsWith('/tasks/55') && c.options.method === 'PUT');
  assert.ok(putCall, 'stop_working must call PUT /tasks/55');
  assert.deepEqual(bodyOf(putCall), {
    resume_context: 'PR #572 open and CI green.',
    handoff_why: 'Brokers need compliant MLS disclaimers on listing widgets',
    handoff_changed: 'Migration 096 + UI context block',
    handoff_preview_url: 'https://github.com/IDEAManagement/idea-base.us/pull/572',
    handoff_needs_human: 'Approve disclaimer wording',
  });
  assert.match(res.content[0].text, /Stopped working on task #55/);
});

test('start_working and get_task surface handoff_why and resolved why_summary alongside resume_context', async () => {
  mockFetch((call) => {
    if (call.url.endsWith('/assignments')) return { body: { success: true } };
    if (call.url.endsWith('/work-session')) return { body: { action: 'started', session: { id: 10, started_at: '2026-12-21T12:00:00Z' } } };
    if (call.url.endsWith('/tasks/77')) {
      return {
        body: {
          id: 77,
          resume_context: 'Ready for final deploy.',
          resume_context_author_kind: 'ai',
          handoff_why: 'Customers need plain-English context before approving blocked tasks',
          handoff_why_resolved: 'Customers need plain-English context before approving blocked tasks',
          why_summary: 'Customers need plain-English context before approving blocked tasks',
          why_source: 'field',
          handoff_changed: 'Built Needs Me Why & Decision Context',
          handoff_preview_url: 'https://app.idea-base.us/#needsme',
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
  assert.match(text, /Why: Customers need plain-English context before approving blocked tasks/);
  assert.match(text, /Built Needs Me Why & Decision Context/);
  assert.match(text, /https:\/\/app\.idea-base\.us\/#needsme/);
  assert.match(text, /Confirm dark theme contrast/);
  assert.match(text, /Ready for final deploy\./);
  assert.ok(text.indexOf('Why:') < text.indexOf('NEEDS HUMAN:'), 'Why should appear above NEEDS HUMAN in start_working');

  const got = await toolHandlers.get_task({ task_id: 77 });
  const parsed = JSON.parse(got.content[0].text);
  assert.equal(parsed.handoff_why, 'Customers need plain-English context before approving blocked tasks');
  assert.equal(parsed.why_summary, 'Customers need plain-English context before approving blocked tasks');
  assert.equal(parsed.why_source, 'field');
});

test('package.json, package-lock.json, and serverInfo.version stay in sync', () => {
  const pkg = JSON.parse(readFileSync(new URL('package.json', repo), 'utf8'));
  const lock = JSON.parse(readFileSync(new URL('package-lock.json', repo), 'utf8'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages?.['']?.version, pkg.version);
  assert.ok(SRC.includes(`version: '${pkg.version}'`));
});
