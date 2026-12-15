// Per-product sprint auto-rollover hour and timezone over the MCP.
// idea-base.us GH #543 / IDEA Base task #991449 / Help Desk ticket #10.
//
//   npm test        (node --test src/*.test.js)
//
// Stages the real src/index.js with main() stripped and @modelcontextprotocol/sdk
// stubbed (so CI runs with zero node_modules installed, matching tools-agents.test.js)
// and exercises the real tool schemas, toolHandlers, and buildPlanSprint prompt.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = new URL('../', import.meta.url);
const SRC = readFileSync(new URL('src/index.js', repo), 'utf8');

const srcDir = join(fileURLToPath(repo), 'src');
const stagedPath = join(srcDir, `.ib-sprint-rollover-staged-${process.pid}.mjs`);
const sdkStubPath = join(srcDir, `.ib-sprint-rollover-sdk-stub-${process.pid}.mjs`);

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
assert.equal((SRC.match(SDK_SPECIFIER) || []).length, 3,
  'expected exactly 3 @modelcontextprotocol/sdk imports in index.js');

const staged = SRC
  .replace(MAIN_CALL, 'export { toolHandlers, tools, buildPlanSprint };\n')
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

const { toolHandlers, tools, buildPlanSprint } = await import(pathToFileURL(stagedPath).href);
const byName = new Map(tools.map((t) => [t.name, t]));

let calls = [];
function mockFetch({ status = 200, body = {} } = {}) {
  calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}
const bodyOf = (call) => (call.options?.body ? JSON.parse(call.options.body) : null);

test('set_sprint_cadence schema declares rollover_hour and rollover_timezone as optional fields', () => {
  const tool = byName.get('set_sprint_cadence');
  assert.ok(tool, 'set_sprint_cadence must exist');
  assert.deepEqual(tool.inputSchema.required, ['product_id']);
  const props = tool.inputSchema.properties;
  assert.equal(props.rollover_hour?.type, 'number', 'rollover_hour must be a number');
  assert.match(props.rollover_hour?.description || '', /0.*23/);
  assert.equal(props.rollover_timezone?.type, 'string', 'rollover_timezone must be a string');
  assert.match(props.rollover_timezone?.description || '', /IANA|timezone/i);
});

test('get_sprint_cadence description mentions rollover time and timezone', () => {
  const tool = byName.get('get_sprint_cadence');
  assert.ok(tool, 'get_sprint_cadence must exist');
  assert.match(tool.description, /rollover/i);
  assert.match(tool.description, /timezone/i);
});

test('set_sprint_cadence forwards rollover_hour: 0 (midnight) and rollover_timezone to PUT /products/:id/sprint-cadence', async () => {
  mockFetch({
    body: {
      cadence: {
        product_id: 9, length_days: 7, start_weekday: 1,
        carry_over_unfinished: 1, auto_create: 1, enabled: 1,
        rollover_hour: 0, rollover_timezone: 'America/New_York', configured: true,
      },
      describes: '7 days, starting Monday, rolls over at 00:00 America/New_York',
    },
  });

  const res = await toolHandlers.set_sprint_cadence({
    product_id: 9,
    rollover_hour: 0,
    rollover_timezone: 'America/New_York',
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/products\/9\/sprint-cadence$/);
  assert.equal(calls[0].options.method, 'PUT');
  const sent = bodyOf(calls[0]);
  assert.deepEqual(sent, { rollover_hour: 0, rollover_timezone: 'America/New_York' });
  const parsed = JSON.parse(res.content[0].text);
  assert.equal(parsed.cadence.rollover_hour, 0);
  assert.equal(parsed.cadence.rollover_timezone, 'America/New_York');
});

test('set_sprint_cadence omits rollover_hour and rollover_timezone when undefined', async () => {
  mockFetch({ body: { cadence: { product_id: 9, length_days: 14 } } });
  await toolHandlers.set_sprint_cadence({ product_id: 9, length_days: 14 });
  assert.equal(calls.length, 1);
  const sent = bodyOf(calls[0]);
  assert.deepEqual(sent, { length_days: 14 });
  assert.ok(!('rollover_hour' in sent), 'omitted rollover_hour must not be sent');
  assert.ok(!('rollover_timezone' in sent), 'omitted rollover_timezone must not be sent');
});

test('get_sprint_cadence returns rollover_hour and rollover_timezone from the API', async () => {
  mockFetch({
    body: {
      cadence: {
        product_id: 1, length_days: 7, start_weekday: 1,
        rollover_hour: 13, rollover_timezone: 'UTC', configured: true,
      },
      describes: '7 days, starting Monday, rolls over at 13:00 UTC',
    },
  });
  const res = await toolHandlers.get_sprint_cadence({ product_id: 1 });
  const parsed = JSON.parse(res.content[0].text);
  assert.equal(parsed.cadence.rollover_hour, 13);
  assert.equal(parsed.cadence.rollover_timezone, 'UTC');
});

test('plan_sprint prompt reports rollover_hour (including 00:00) and rollover_timezone', async () => {
  mockFetch({
    body: {
      product: { id: 9, name: 'Buying Buddy' },
      cadence: {
        length_days: 7, start_weekday: 1, carry_over_unfinished: 1,
        auto_create: 1, enabled: 1, configured: true,
        rollover_hour: 0, rollover_timezone: 'America/New_York',
      },
      next_window: { starts_on: '2026-12-21', ends_on: '2026-12-27' },
      sprints: [],
      candidates: { eligible: [], blocked: [] },
    },
  });

  const prompt = await buildPlanSprint({ product_id: 9 });
  const text = prompt.messages[0].content.text;
  assert.match(text, /00:00\s+America\/New_York/,
    `expected plan_sprint output to include '00:00 America/New_York', got:\n${text}`);
});
