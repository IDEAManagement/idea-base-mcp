// Time reports and feature-request filing over the MCP.
// idea-base.us#539 / tasks 991323 (reports), 991324 (category).
//
//   npm test        (node --test src/*.test.js)
//
// HOW IT READS THE TOOLS. src/index.js calls main() at import, which would
// start a stdio server, and it exports nothing. So the `tools` array literal
// is sliced out of the source and evaluated — same extractor as
// tools-time.test.js, duplicated rather than shared because each test file
// here is deliberately self-contained (see that file's own header).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const INDEX_PATH = new URL('index.js', import.meta.url);

function toolsFrom(src) {
  const start = src.indexOf('const tools = [');
  assert.ok(start > -1, '"const tools = [" not found — this extractor is stale');
  const open = src.indexOf('[', start);
  let depth = 0, end = -1;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) { end = i; break; } }
  }
  assert.ok(end > -1, 'could not balance the tools array');
  const arr = new Function(`return ${src.slice(open, end + 1)};`)();
  assert.ok(Array.isArray(arr) && arr.length > 10, `extracted ${arr?.length} tools, expected the full set`);
  return new Map(arr.map((t) => [t.name, t]));
}

const tools = toolsFrom(readFileSync(INDEX_PATH, 'utf8'));

// ── report_bug: category ────────────────────────────────────────────────────

test('report_bug accepts a category, matching the Help Desk\'s TICKET_CATEGORIES allow-list', () => {
  const tool = tools.get('report_bug');
  assert.ok(tool, 'report_bug must still exist');
  const categoryProp = tool.inputSchema.properties.category;
  assert.ok(categoryProp, 'report_bug must accept a category argument');
  assert.deepEqual(
    [...categoryProp.enum].sort(),
    ['account', 'bug', 'billing', 'feature_request', 'general', 'technical'].sort(),
    'must match app/functions/api/_lib/ticket-fields.js TICKET_CATEGORIES exactly'
  );
});

test('report_bug: category is optional and documented as defaulting to bug (existing callers unchanged)', () => {
  const tool = tools.get('report_bug');
  assert.ok(!tool.inputSchema.required.includes('category'));
  assert.match(tool.inputSchema.properties.category.description, /default/i);
  assert.match(tool.inputSchema.properties.category.description, /bug/);
});

test('report_bug: subject is still the only required field (old callers keep working)', () => {
  const tool = tools.get('report_bug');
  assert.deepEqual(tool.inputSchema.required, ['subject']);
});

test('report_bug: description steers a feature request away from the bug category', () => {
  assert.match(tools.get('report_bug').description, /feature request/i);
});

// ── get_time_report ──────────────────────────────────────────────────────────

test('get_time_report exists and requires a date range', () => {
  const tool = tools.get('get_time_report');
  assert.ok(tool, 'get_time_report must exist');
  assert.deepEqual([...tool.inputSchema.required].sort(), ['from', 'to']);
});

test('get_time_report accepts the same filters as GET /api/reports/time', () => {
  const props = tools.get('get_time_report').inputSchema.properties;
  for (const name of ['project_id', 'product_id', 'customer_id', 'user_id', 'group_by']) {
    assert.ok(props[name], `get_time_report must accept ${name}`);
  }
  assert.deepEqual(
    [...props.group_by.enum].sort(),
    ['customer', 'day', 'month', 'project', 'user', 'week'].sort()
  );
});

test('get_time_report states that access is computed by the app, not by this tool', () => {
  const d = tools.get('get_time_report').description;
  assert.match(d, /never\s+comput(e|es)\s+access\s+itself/i);
  assert.match(d, /403/);
});
