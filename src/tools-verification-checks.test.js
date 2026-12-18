// Structured runtime verification checks & criteria_verified mode over MCP.
// idea-base.us GH #424 / IDEA Base task #990438 (v2.17.0).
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
const stagedPath = join(srcDir, `.ib-checks-staged-${process.pid}.mjs`);
const sdkStubPath = join(srcDir, `.ib-checks-sdk-stub-${process.pid}.mjs`);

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

process.env.IDEA_BASE_API_KEY = 'ib_SAMPLEtestkeyNOTAREALCREDENTIAL2';
process.env.IDEA_BASE_AGENT_ID = 'sample_verifier_agent';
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

test('create_task and update_task verification_mode enums include criteria_verified', () => {
  for (const name of ['create_task', 'update_task']) {
    const tool = byName.get(name);
    assert.ok(tool, `${name} must exist`);
    const vm = tool.inputSchema.properties.verification_mode;
    assert.ok(vm, `${name} must declare verification_mode`);
    assert.deepEqual(vm.enum, ['manual', 'ai_review', 'ci_required', 'all', 'criteria_verified']);
    assert.match(vm.description, /criteria_verified/);
  }
});

test('record_verification_check schema exposes all structured fields and required params', () => {
  const tool = byName.get('record_verification_check');
  assert.ok(tool, 'record_verification_check tool must exist');
  assert.deepEqual(tool.inputSchema.required, ['task_id', 'criterion', 'status']);
  const props = tool.inputSchema.properties;
  assert.deepEqual(props.status?.enum, ['PASS', 'FAIL']);
  assert.ok(props.surface, 'missing surface property');
  assert.ok(props.preview_url, 'missing preview_url property');
  assert.ok(props.head_sha, 'missing head_sha property');
  assert.ok(props.evidence, 'missing evidence property');
});

test('list_verification_checks schema requires task_id', () => {
  const tool = byName.get('list_verification_checks');
  assert.ok(tool, 'list_verification_checks tool must exist');
  assert.deepEqual(tool.inputSchema.required, ['task_id']);
});

test('record_verification_check POSTs /tasks/:id/checks and forwards optional fields cleanly', async () => {
  mockFetch({
    status: 201,
    body: {
      check: {
        id: 17,
        task_id: 990438,
        criterion: '1. Live endpoint returns 200',
        status: 'PASS',
        surface: 'production',
        preview_url: 'https://app.idea-base.us/#task/990438/peek',
        head_sha: 'd03c0af',
        evidence: 'HTTP 200 confirmed',
        verifier_user_id: 'agent_verifier',
        verifier_name: 'Task Verifier',
        verified_at: '2026-12-18T17:00:00Z',
      },
      summary: { passed_count: 1, failed_count: 0, missing_criteria: [] },
    },
  });

  const res = await toolHandlers.record_verification_check({
    task_id: 990438,
    criterion: '1. Live endpoint returns 200',
    status: 'PASS',
    surface: 'production',
    preview_url: 'https://app.idea-base.us/#task/990438/peek',
    head_sha: 'd03c0af',
    evidence: 'HTTP 200 confirmed',
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/tasks\/990438\/checks$/);
  assert.equal(calls[0].options.method, 'POST');
  assert.deepEqual(bodyOf(calls[0]), {
    criterion: '1. Live endpoint returns 200',
    status: 'PASS',
    surface: 'production',
    preview_url: 'https://app.idea-base.us/#task/990438/peek',
    head_sha: 'd03c0af',
    evidence: 'HTTP 200 confirmed',
  });
  assert.match(res.content[0].text, /PASS/);
  assert.match(res.content[0].text, /990438/);
});

test('record_verification_check surfaces 403 SELF_VERIFICATION_FORBIDDEN clearly', async () => {
  mockFetch({
    status: 403,
    body: {
      error: 'Self-verification forbidden',
      code: 'SELF_VERIFICATION_FORBIDDEN',
      message: 'The authenticated user/agent who worked on this task cannot record verification checks for it.',
    },
  });

  const res = await toolHandlers.record_verification_check({
    task_id: 990438,
    criterion: '1. Works',
    status: 'PASS',
  });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /SELF_VERIFICATION_FORBIDDEN/);
});

test('list_verification_checks GETs /tasks/:id/checks and returns structured JSON', async () => {
  mockFetch({
    status: 200,
    body: {
      task_id: 990438,
      verification_mode: 'criteria_verified',
      checks: [
        { id: 17, criterion: '1. Works', status: 'PASS', verifier_name: 'Task Verifier' },
      ],
      summary: { total_checks: 1, passed_count: 1, failed_count: 0, missing_criteria: [] },
    },
  });

  const res = await toolHandlers.list_verification_checks({ task_id: 990438 });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/tasks\/990438\/checks$/);
  assert.equal(calls[0].options?.method || 'GET', 'GET');
  const parsed = JSON.parse(res.content[0].text);
  assert.equal(parsed.task_id, 990438);
  assert.equal(parsed.checks.length, 1);
  assert.equal(parsed.summary.passed_count, 1);
});

test('package.json, package-lock.json, and serverInfo.version stay in sync', () => {
  const pkg = JSON.parse(readFileSync(new URL('package.json', repo), 'utf8'));
  const lock = JSON.parse(readFileSync(new URL('package-lock.json', repo), 'utf8'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages?.['']?.version, pkg.version);
  assert.ok(SRC.includes(`version: '${pkg.version}'`), `serverInfo.version must match ${pkg.version}`);
});
