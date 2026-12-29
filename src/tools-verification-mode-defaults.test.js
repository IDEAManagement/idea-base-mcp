// Verification mode defaults (account + project + task override) over MCP.
// idea-base.us GH #586 / IDEA Base task #990442 (v2.22.0).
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
const stagedPath = join(srcDir, `.ib-vm-defaults-staged-${process.pid}.mjs`);
const sdkStubPath = join(srcDir, `.ib-vm-defaults-sdk-stub-${process.pid}.mjs`);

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
  .replace(MAIN_CALL, 'export { toolHandlers, tools, validateArgs };\n')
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

const { toolHandlers, tools, validateArgs } = await import(pathToFileURL(stagedPath).href);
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

test('tool schemas expose nullable default_verification_mode on projects and non-null on workspace settings', () => {
  const createProj = byName.get('create_project');
  const updateProj = byName.get('update_project');
  const getWs = byName.get('get_workspace_settings');
  const updWs = byName.get('update_workspace_settings');
  const quickLog = byName.get('quick_log');

  assert.deepEqual(createProj.inputSchema.properties.default_verification_mode.type, ['string', 'null']);
  assert.deepEqual(updateProj.inputSchema.properties.default_verification_mode.type, ['string', 'null']);
  for (const mode of ['manual', 'ai_review', 'ci_required', 'all', 'criteria_verified', null]) {
    assert.ok(createProj.inputSchema.properties.default_verification_mode.enum.includes(mode));
    assert.ok(updateProj.inputSchema.properties.default_verification_mode.enum.includes(mode));
  }

  assert.ok(getWs, 'get_workspace_settings tool must exist');
  assert.ok(updWs, 'update_workspace_settings tool must exist');
  assert.equal(updWs.inputSchema.properties.default_verification_mode.type, 'string');
  assert.deepEqual(updWs.inputSchema.properties.default_verification_mode.enum, [
    'manual', 'ai_review', 'ci_required', 'all', 'criteria_verified',
  ]);
  assert.ok(quickLog.inputSchema.properties.verification_mode, 'quick_log must expose optional verification_mode');
});

test('validateArgs preserves explicit null on update_project.default_verification_mode and rejects invalid modes', () => {
  const schema = byName.get('update_project').inputSchema;
  assert.deepEqual(
    validateArgs('update_project', schema, { project_id: 42, default_verification_mode: null }),
    { project_id: 42, default_verification_mode: null }
  );
  assert.deepEqual(
    validateArgs('update_project', schema, { project_id: 42, default_verification_mode: 'criteria_verified' }),
    { project_id: 42, default_verification_mode: 'criteria_verified' }
  );
  assert.throws(
    () => validateArgs('update_project', schema, { project_id: 42, default_verification_mode: 'bogus' }),
    /must be one of/
  );
  assert.throws(
    () => validateArgs('update_project', schema, { project_id: 42, default_verification_mode: '' }),
    /must be one of/
  );
});

test('create_project and update_project forward default_verification_mode including explicit null', async () => {
  mockFetch({ body: { id: 10, name: 'Strict', default_verification_mode: 'ai_review', effective_verification_mode: 'ai_review' } });
  await toolHandlers.create_project({ name: 'Strict', product_id: 1, default_verification_mode: 'ai_review' });
  assert.equal(calls.length, 1);
  assert.equal(bodyOf(calls[0]).default_verification_mode, 'ai_review');

  mockFetch({ body: { id: 10, default_verification_mode: null, effective_verification_mode: 'manual' } });
  await toolHandlers.update_project({ project_id: 10, default_verification_mode: null });
  assert.equal(calls.length, 1);
  assert.deepEqual(bodyOf(calls[0]), { default_verification_mode: null });

  mockFetch({ body: { id: 10, name: 'Renamed' } });
  await toolHandlers.update_project({ project_id: 10, name: 'Renamed' });
  assert.equal('default_verification_mode' in bodyOf(calls[0]), false, 'omitted field must not be sent');
});

test('get_workspace_settings and update_workspace_settings read/write /account/settings', async () => {
  mockFetch({ body: { id: 1, name: 'Acme', default_verification_mode: 'manual', wip_cap: 5, can_edit: true } });
  const getRes = await toolHandlers.get_workspace_settings({});
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/account\/settings$/);
  assert.equal(JSON.parse(getRes.content[0].text).default_verification_mode, 'manual');

  mockFetch({ body: { id: 1, name: 'Acme', default_verification_mode: 'criteria_verified', wip_cap: 5, can_edit: true } });
  const putRes = await toolHandlers.update_workspace_settings({ default_verification_mode: 'criteria_verified' });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/account\/settings$/);
  assert.equal(calls[0].options.method, 'PUT');
  assert.deepEqual(bodyOf(calls[0]), { default_verification_mode: 'criteria_verified' });
  assert.equal(JSON.parse(putRes.content[0].text).default_verification_mode, 'criteria_verified');
});

test('create_task and quick_log omit verification_mode when unset (server inheritance) and forward explicit manual', async () => {
  // create_task unset -> verification_mode omitted from JSON payload
  mockFetch({ body: { id: 101, title: 'Inherited', verification_mode: 'ai_review' } });
  await toolHandlers.create_task({ project_id: 10, title: 'Inherited' });
  assert.equal('verification_mode' in bodyOf(calls[0]), false, 'unset verification_mode must be omitted');

  // create_task explicit 'manual' -> forwarded verbatim
  mockFetch({ body: { id: 102, title: 'Override manual', verification_mode: 'manual' } });
  await toolHandlers.create_task({ project_id: 10, title: 'Override manual', verification_mode: 'manual' });
  assert.equal(bodyOf(calls[0]).verification_mode, 'manual');

  // quick_log unset -> verification_mode omitted from Step 1 POST
  mockFetch((call) => {
    if (call.url.endsWith('/tasks')) return { body: { id: 201, title: 'QL Inherit', verification_mode: 'manual' } };
    return { body: { success: true } };
  });
  await toolHandlers.quick_log({ project_id: 10, title: 'QL Inherit', minutes: 15 });
  assert.equal('verification_mode' in bodyOf(calls[0]), false, 'quick_log must omit unset verification_mode');

  // quick_log explicit 'manual' -> forwarded verbatim in Step 1 POST
  mockFetch((call) => {
    if (call.url.endsWith('/tasks')) return { body: { id: 202, title: 'QL Manual', verification_mode: 'manual' } };
    return { body: { success: true } };
  });
  await toolHandlers.quick_log({ project_id: 10, title: 'QL Manual', minutes: 15, verification_mode: 'manual' });
  assert.equal(bodyOf(calls[0]).verification_mode, 'manual');
});
