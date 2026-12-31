# Changelog

## 2.24.0 — 2026-12-31

**Tier B ephemeral agent session attribution (`IDEABASE_AGENT_SESSION` / `X-Agent-Session`).**
Tracks [idea-base.us#594](https://github.com/IDEAManagement/idea-base.us/issues/594) /
task #991021 (Hybrid A + B identity model).

### Added

- **`IDEABASE_AGENT_SESSION` environment variable** (validated/trimmed `1–64`
  printable chars matching `[A-Za-z0-9:._/@ -]`): when set, every agent API
  request sends `X-Agent-Session: <value>` alongside `X-On-Behalf-Of` (omitted
  when unset or on human-only agent provisioning calls with `declareAgent: false`).
- **Session echo on write confirmations & diagnostics**: `formatActorEcho()` now
  renders `as <actor_id> [<agent_session>] (ai)` when the API stores and echoes
  `agent_session`, `start_working` / `stop_working` / `add_assignee` echo the
  stored session label, startup stderr logs `session: <value>`, and `doctor`
  prints the active `session` line.

## 2.23.0 — 2026-12-31

**Honest actor echo on write responses, stale MCP guardrails, and nullable `github_pr_url` on `update_task`.** Tracks
[idea-base.us#591](https://github.com/IDEAManagement/idea-base.us/issues/591) /
task #990482 and [idea-base-mcp#7](https://github.com/IDEAManagement/idea-base-mcp/issues/7).

### Added

- **`X-Idea-Base-MCP-Version` request header**: sent on every API call and
  `doctor` probe so the IDEA Base server can detect stale sessions and return
  `X-Idea-Base-Min-MCP-Version` / `X-Idea-Base-MCP-Stale` headers.
- **Server-side staleness warning**: when the API responds with
  `X-Idea-Base-MCP-Stale: 1`, tool responses and `doctor` surface a clear update
  warning alongside the live npm update notice (`src/update.js`) and startup
  version banner (`IDEA Base MCP Server v2.23.0`).

### Changed

- **Honest actor echo on write confirmations (`#990482` criterion 3)**:
  `add_work_note`, `add_comment`, `set_resume_context`, `update_task_status`,
  and `log_time` now report the **actual stored identity** echoed from the API
  response (`actor_id` / `author_kind`), never blindly claiming `(as AI Agent)`
  or `(as ${AGENT_ID})`. When attribution falls back to a human key owner or
  mismatched actor, tool output explicitly prints
  `WARNING: stored as human (<actor_id>), NOT as <expected_agent>`.
- **Nullable `github_pr_url` on `update_task` and `create_task`**
  ([idea-base-mcp#7](https://github.com/IDEAManagement/idea-base-mcp/issues/7)):
  `github_pr_url` schema type is now `["string", "null"]` so callers can link a
  PR URL or clear it with either `""` or `null` (matching `PUT /api/tasks/:id`
  with automatic `github_pr_id` derivation).

## 2.22.0 — 2026-12-29

**Verification mode defaults across workspace (account), project, and task layers.** Tracks
[idea-base.us#586](https://github.com/IDEAManagement/idea-base.us/issues/586) /
task #990442.

### Added

- **`get_workspace_settings` & `update_workspace_settings`**: read and update
  workspace-level settings (`default_verification_mode`, `wip_cap`, `name`,
  `default_backlog_project_id`) over MCP without direct D1 access.
- **`default_verification_mode` (nullable)** on `create_project` and
  `update_project` (accepts `manual`, `ai_review`, `ci_required`, `all`,
  `criteria_verified`, or `null` to reset to "Inherit from workspace default").
- **`verification_mode` optional parameter on `quick_log`**: omit to inherit
  from project/workspace defaults, or pass an explicit mode (including
  `"manual"`) to override a stricter project default.

### Changed

- **`get_project` & `list_projects`**: surface `default_verification_mode`
  (`null` = inherit) and `effective_verification_mode` returned by the API.
- **`create_task`**: documents the server-side inheritance chain (`task -> project -> account -> manual`) when `verification_mode` is omitted and explicit override (including `"manual"`) when provided.

## 2.21.0 — 2026-12-28

**First-class `canceled` terminal task status.** Tracks
[idea-base.us#583](https://github.com/IDEAManagement/idea-base.us/issues/583) /
task #991577.

### Added

- **`canceled` status enum support** on `update_task_status`, `list_tasks`, and
  `search_tasks`.
- **`canceled_reason` (`<= 500` chars)** optional parameter on
  `update_task_status` and `update_task` (cleared automatically on reopen).
- **`canceled_reason` & `canceled_at` surfacing** in `get_task`, `list_tasks`
  compact rows (when present), `update_task_status` confirmation text, and
  `start_working` cold-start orientation.

### Changed

- **`/idea-base:start_sprint` & `/idea-base:sprint_report` prompts**: exclude
  `canceled` tasks from active/open work queues and commitment percentages,
  reporting `canceled_count` separately.

## 2.20.0 — 2026-12-21

**Plain-English "Why" & Decision Context across handoff and task tools.** Tracks
[idea-base.us#571](https://github.com/IDEAManagement/idea-base.us/issues/571) /
task #991535.

### Added

- **`handoff_why` (`<= 300` chars)** optional parameter on `set_resume_context`,
  `stop_working`, `create_task`, and `update_task` so agents capture the
  plain-English user/business reason a task exists alongside the exact decision
  needed (`handoff_needs_human`).
- **`start_working` orientation**: surfaces `Why: <summary>` right above
  `NEEDS HUMAN:` in the `--- Handoff ---` block (resolving `why_summary` /
  `handoff_why_resolved` / `handoff_why`).
- **Plain-English `Why:` + `Needs Tadd:` handoff convention** documented in
  tool schemas (`set_resume_context`, `stop_working`, `create_task`,
  `update_task`, `get_task`) and `README.md`.

## 2.19.0 — 2026-12-19

**Dogfooding friction quick-wins: `verify_task` 120s timeout, `list_work_notes`, compact sprint mutations, and create-tool parity.** Tracks
[idea-base.us#559](https://github.com/IDEAManagement/idea-base.us/issues/559) /
task #991515.

### Added

- **`list_work_notes(task_id, limit, offset)`**: reads `GET /api/tasks/:id/activity`,
  filters to `work_note` entries, and returns paginated newest-first results
  (`{ task_id, notes, total, limit, offset, has_more }`) so agents can read older
  notes beyond `get_task`'s 5-note window.
- **`get_task` `notes_limit`**: optional parameter (`1–100`) to fetch more than 5
  recent work notes via `/activity` when needed.
- **`create_task` `sprint_id`**: optional sprint ID forwarded to
  `POST /api/projects/:id/tasks`.
- **`create_project` `github_repo_url`**: optional repository URL forwarded to
  `POST /api/projects`.

### Changed

- **`verify_task` HTTP timeout**: raised `apiRequest` abort timeout specifically
  for `POST /tasks/:id/verify` from `30s` to `120s` (all other requests retain
  the `30s` timeout).
- **`add_tasks_to_sprint` & `remove_tasks_from_sprint`**: return a compact
  `{ sprint_id, added/removed, already_present, refused, stats }` summary instead
  of dumping the entire sprint task array.

## 2.18.0 — 2026-12-18

**Tier 1 personal/consultant CLI merge gate (`idea-base-mcp gate`) and user-scope `~/.claude/settings.json` installer.** Tracks
[idea-base.us#549](https://github.com/IDEAManagement/idea-base.us/issues/549) /
task #991493 (Phase 2 Priority 3).

### Added

- **`idea-base-mcp gate` (`src/gate.js`)**: Claude Code `PreToolUse` (`Bash`)
  CLI subcommand that exits `0` silently with zero network or subprocess calls
  when `IDEA_BASE_API_KEY` is absent OR when the command is not `gh pr merge`
  targeting `main`/`master`. When active, queries `GET /api/tasks/gate-check`
  and emits Claude Code `PreToolUse` denial JSON listing the exact missing
  requirements and MCP remediation hints when `ok: false` (exits `0` silently
  when `ok: true`). Supports `--dry-run`, `--command "<cmd>"`, and `--help`.
- **`idea-base-mcp install --scope user --gate [--apply] [--uninstall]`**:
  dry-run by default; with `--apply`, idempotently merges a `PreToolUse`
  (`Bash`) entry into `~/.claude/settings.json` while preserving all existing
  hooks and unrelated keys byte-for-byte and writing zero files into any
  project/client repository.
- **`doctor` and `/idea-base:setup`**: now report user-scope merge gate status
  and zero-footprint setup instructions.

### Changed

- CLI subcommands (`install`, `update`, `doctor`, `features`, `setup`, `gate`)
  now branch before dynamically loading `@modelcontextprotocol/sdk`, keeping
  PreToolUse hook startup fast and zero-dependency.

## 2.17.0 — 2026-12-18

**Structured runtime verification checks and `criteria_verified` close gate.** Tracks
[idea-base.us#424](https://github.com/IDEAManagement/idea-base.us/issues/424) /
task #990438 (Phase 2 Priority 2).

### Added

- **`record_verification_check`** (`POST /api/tasks/:id/checks`): records a
  structured `PASS` or `FAIL` verification check row (`criterion`, `status`,
  optional `surface`, `preview_url`, `head_sha`, `evidence`) at zero AI credit
  cost, surfacing server-enforced `403 SELF_VERIFICATION_FORBIDDEN` cleanly.
- **`list_verification_checks`** (`GET /api/tasks/:id/checks`): lists recorded
  runtime verification check rows (newest first) plus the derived `summary`
  (latest verdict per criterion, passed/failed counts, missing criteria, stale
  SHA status).
- **`create_task`** and **`update_task`** `verification_mode` enums now accept
  `'criteria_verified'` alongside `'manual'`, `'ai_review'`, `'ci_required'`,
  and `'all'`.

## 2.16.0 — 2026-12-18

**Structured handoff fields and 600-character `resume_context` cap.** Tracks
[idea-base.us#545](https://github.com/IDEAManagement/idea-base.us/issues/545) /
task #991489 (Phase 2 Priority 1).

### Added

- **`set_resume_context`** and **`stop_working`** now accept optional structured
  handoff fields: `handoff_changed`, `handoff_preview_url`, and
  `handoff_needs_human` (each accepts a string, `""`, or `null` to clear), and
  document the 600-character limit on `resume_context`.
- **`start_working`** orientation output now surfaces `NEEDS HUMAN`, `Changed`,
  and `Preview URL` alongside `resume_context`.

## 2.15.0 — 2026-12-15

**Per-product sprint auto-rollover time and timezone.** Tracks
[idea-base.us#543](https://github.com/IDEAManagement/idea-base.us/issues/543) /
task #991449. Promoted from Help Desk ticket #10.

### Added

- **`set_sprint_cadence`** now accepts `rollover_hour` (integer `0..23`, default
  `13`) and `rollover_timezone` (IANA timezone string such as
  `America/New_York`, default `UTC`), forwarding each only when defined so
  omitted fields preserve their existing values.
- **`get_sprint_cadence`** and the **`plan_sprint`** prompt now report the
  configured rollover time and timezone (for example `00:00 America/New_York`).

## 2.14.0 — 2026-12-02

**Time reports and feature requests over the MCP.** Tracks
[idea-base.us#539](https://github.com/IDEAManagement/idea-base.us/issues/539) /
tasks 991323, 991324. Reported as Help Desk tickets 11 and 12.

### Added

- **`get_time_report`** — the MCP equivalent of the app's Reports view
  (`GET /api/reports/time`), by date range plus project/product/customer/user
  filters. It calls the same endpoint the app does and computes no access of
  its own, so a caller who can only see their own time in the app gets only
  their own time here — an explicit `user_id` for someone else is refused the
  same way the app refuses it.
- **`report_bug` files a `category`**, not only `bug`. A feature request used
  to have no way to avoid the bug queue; `category` now accepts
  `feature_request`, `general`, `technical`, `billing` and `account` too,
  defaulting to `bug` so existing callers are unchanged.

## 2.13.0 — 2026-11-21

**Agent users can be created and keyed over MCP.** Tracks
[idea-base.us#526](https://github.com/IDEAManagement/idea-base.us/issues/526) /
task 991212.

CEO, 2026-11-21, verbatim: *"Any paid user should be able to. And they should be
able to over the MCP/API."* Until now the only agent user in existence had been
created by a hand-written database statement, because there was no endpoint and
no tool for it.

### Added

- **Six tools:** `list_agents`, `create_agent`, `issue_agent_key`,
  `list_agent_keys`, `revoke_agent_key`, `remove_agent`. Any human on a paid
  plan creates their own agents; a free workspace is refused with
  `AGENT_PLAN_UPGRADE_REQUIRED`. You may key and remove the agents you own, and
  an account owner or admin may act on any agent in the workspace.
- `create_agent` returns the id to set as `IDEA_BASE_AGENT_ID`, and says that an
  agent with no key cannot act yet. An agent with neither is the likeliest way
  to get a confusing `403` later.
- `issue_agent_key` defaults to the **weaker** `read` scope, where the API's own
  default is `read,write`. A tool call that does not say what a credential is
  for should mint the lesser one.

### Changed

- `apiRequest` takes `declareAgent`, defaulting to **true** so every existing
  tool is byte-identical in behaviour. The six tools above pass `false`, so they
  do not send `X-On-Behalf-Of`.

  **Why, since this is the one surprising line in the release.** That header
  answers "who did this work?", and provisioning an agent is a *person* setting
  up their own tooling with their own credential — no agent did it. The server
  refuses a request that declares an agent actor for exactly these operations,
  and this package declares `claude_ai` by default on every request, so without
  the flag all six tools would `403` unconditionally.

  It is not a way around that refusal. The refusal that actually bounds an agent
  is on the stored `users.is_agent` column of the key's owner: an **agent-owned
  key is still refused** by these endpoints and nothing here changes that. The
  header is self-declared and optional, so it never was a boundary — it is a
  statement, and the statement should be accurate.

  `src/tools-agents.test.js` asserts the header is absent on all six AND present
  on an ordinary tool, and that the opt-out has not spread past the one named
  constant.

### Requires

- idea-base.us with `GET/POST /api/agents`, `DELETE /api/agents/:id` and
  `api_keys` accepting `agent_user_id` (idea-base.us#526). Against an older
  deployment the six tools return `404`.

## 2.12.0 — 2026-11-17

**The GitHub Action no longer fabricates time or guesses the task id.** Tracks
[idea-base.us#499](https://github.com/IDEAManagement/idea-base.us/issues/499) /
task 991118, found by the idea-base.us#496 review (F2, F3).

### Fixed

- **F2 — fabricated time.** `action.yml` derived 30-240 "minutes" from a PR's
  line count and POSTed it to the task time-entry endpoint as a real logged
  entry — exactly what idea-base.us#455 / task #990998 banned, from an action
  that authenticates as the key owner and so was never blocked. The action now
  only ever marks a task `done`; it has no time-logging action at all.
- **F3 — guessed task id, unescaped body.** The action took the first `#\d+`
  in the PR title as the IDEA Base task id, so a title like "Fix #123" (a
  GitHub issue number) would mark task 123 done. `task-id` is now a required
  action input, set explicitly by the caller — the PR title is never parsed
  for it. The request body is now built with `JSON.stringify`, so a title
  containing quotes can no longer break it (the old bash spliced the title
  into a JSON literal unescaped).

The decision logic moved out of `action.yml`'s inline bash into
`src/github-action.js`, covered by `src/github-action.test.js` — bash in a
composite action step cannot be unit tested without a shell harness this
package does not have.

## 2.11.0 — 2026-11-17

**A session stops claiming a task it already finished.** Re-vendors
`heartbeat.sh` from `idea-base.us@4c842e5`. Tracks
[idea-base.us#477](https://github.com/IDEAManagement/idea-base.us/issues/477)
/ task 990931. No code in this package changed; the shipped hook did.

### Fixed

- **The anchor never ended.** `hb_anchor_from_transcript` matched only
  `start_working` / `resume_working`, so a later `stop_working` was not a token
  it could see, and `tail -n 1` pinned the last *start* for the rest of the
  session. A session that finished a task went on asserting that task once a
  minute while it carried on working — and because the board selects
  `in_progress`, every one of those heartbeats was recorded and then filtered
  away. An actively working session read as "Nothing is being worked on".

  Measured upstream before the fix: **72 of the 87 rows (83%)** in
  `session_heartbeats` anchored to a task that was already `done`, across 38
  distinct tasks; one hub had posted 238 pings against a task closed eleven
  days earlier.

  The rule is now **ordering, not tool identity** — the last of
  start / resume / stop / pause wins. A stopped anchor refuses out loud with
  `result=NOT_SENT reason=anchor_stopped` and names the fix the session itself
  can perform, which is a deliberately different refusal from `no_anchor`:
  "I never said anything" and "I said I finished" need different remedies.

  **`SessionEnd` is excluded and still posts**, against that same task. That is
  not an oversight to tidy away later: the terminal event is the only thing
  that takes a session *off* the board, and a session that calls `stop_working`
  before exiting is the well-behaved case. Refusing there would have left every
  tidy session on the board forever.

### Added

- **`result=ANCHOR_CLOSED`.** The heartbeat endpoint now answers
  `anchor_closed` directly, and the hook traces it when a ping lands against a
  task that is `done` — recorded, never silently absorbed. The hook does not
  carry its own copy of which statuses count as closed; a hook and a server
  disagreeing about that is the defect above in miniature.

  This one classification is logged even when no operator switched tracing on,
  which is an exception to the hook's "absence is silent" rule and a narrow
  one: it is a persistent *state* rather than one sample of a signal, and the
  session reading it can fix it by calling `start_working` on what it is
  actually doing. It lands in the file `heartbeat-doctor.sh` already reads.

- **The detached ping reads its own response.** Previously `output =
  "/dev/null"`, so a server that declined politely was indistinguishable from
  one that accepted. The body now goes to a file the detached child reads after
  `curl` returns; nothing is added to the foreground path, and the hook still
  cannot block the agent.

- **`ANCHOR_STOPPED` in `resolve` output**, so a diagnostic can tell "working on
  task N" from "finished task N and started nothing" — identical from outside,
  and only one of them is a problem.

### Note

`2.10.0` shipped without a CHANGELOG section. That gap is left as it is rather
than filled in from guesswork after the fact.


## 2.9.1 — 2026-11-07

### Fixed

- **`update --help` performed the update.** `parseFlags` ignores an unrecognised
  flag, which is harmless for `install` — its default is a dry run — and is not
  harmless for a command that writes: someone asking a question got an action.
  `update` now prints usage and exits before reading the filesystem or asking
  npm anything. `-h` too.

  Found by an independent verifier grading `idea-base.us#448` **after** 2.9.0 had
  published, which is why this is a patch release rather than part of it. The
  test is red against 2.9.0 (`--help wrote nothing` / the script body appears in
  the write log) and green here.

  Only `update` gets a help screen. Giving every subcommand one is a larger
  change than the defect warrants, and no other subcommand writes without
  `--apply`.

## 2.9.0 — 2026-11-07

**A customer can update.** Tracks `idea-base.us#448` / task 990942. Carries
2.8.0's `report_bug`, which was merged but never published.

### Added

- **`update` subcommand.** `npx @idea-base/mcp-server@latest update` refreshes
  the files the package installed in a repo, re-asserts the three hook
  registrations, runs `doctor`, and states that a session restart is what loads
  the new server. `--dry-run` previews.

  This closes a gap nothing reported: `install` guards its only write with
  `if (!local.script.present)`, so an existing `.claude/hooks/heartbeat.sh` was
  skipped and a re-run answered *"Nothing to do - already installed correctly"*
  over a file from an older version. Skipping is still the right default for
  `install` and is unchanged; `update` is the verb that moves it forward.

- **A script the customer edited is never overwritten.** The refresh is decided
  by sha256 against `known_shas` in `src/assets/heartbeat.provenance.json` — the
  list of every body this package has published. An older one of ours is
  refreshed with both shas printed; anything else is left exactly as it is and
  said so. **APPEND to that list when re-vendoring**: dropping an entry
  reclassifies every customer still on that version as having edited the file.

- **Update notice on a running server.** Once per process, on the first tool
  call, when a newer version is published. The registry lookup is fired once at
  startup and **never awaited on the tool path** — the handler reads a settled
  module variable — so an unreachable registry costs no tool call any time and
  simply says nothing. One unauthenticated `GET` for the `latest` dist-tag: no
  credential, no body, nothing about the customer. `IDEA_BASE_UPDATE_CHECK=off`
  disables it.

- **`/idea-base:update`** reports the installed and latest versions and gives the
  same command. A prompt can only return text, so the terminal command does the
  work — and an old server cannot offer a new prompt, which is why the command
  and not the prompt is the bootstrap.

- `src/update.test.js` — 34 assertions, offline, including a real OS process
  against an empty `HOME` and a repo holding only a customer install, and the
  control test that pins `install`'s skip so nobody "fixes" it into a clobber.

### Fixed

- `fetchLatestVersion` enforces its own deadline rather than relying on the
  abort signal alone. Found while verifying this change: against a transport that
  accepts the connection and then streams nothing, `/idea-base:update` (which
  does await the lookup) hung indefinitely, because an `AbortSignal` binds only a
  fetch implementation that honours it.

## 2.8.0 — 2026-11-07

**New tool: `report_bug`.** Tracks `idea-base.us#442` / task 990929.

### Added

- `report_bug` files a support ticket through the existing Help Desk intake
  (`POST /api/tickets`, category `bug`) rather than opening a second one. An
  agent or an MCP-only customer previously had no path to tell staff about a
  problem in IDEA Base itself. A read-only API key is refused by the
  existing `API_KEY_READ_ONLY` check — the same rule every other write tool
  already gets, verified live against production for this change.

## 2.7.1 — 2026-11-06

**`doctor` and the heartbeat hook now agree about the API key.** Tracks
`idea-base.us#440` / `idea-base-mcp#29`.

### Fixed

- `doctor`'s PRESENT/ABSENT verdict is now read off the hook's own `resolve`
  output instead of an independently-derived guess, so the two can no longer
  disagree. Previously a machine with only `IDEA_BASE_API_KEY` set could get
  `doctor` reporting the row RECORDED while the real hook (which did not yet
  accept that variable) sent nothing.
- `resolveKey` now also tries the secrets-store fallback
  (`~/.claude/core/secrets/get idea-base-api-key`), matching the hook's own
  precedence — a machine where only that fallback resolved used to report
  ABSENT.
- A session with no declared anchor no longer sees a `key:` line printed
  ahead of the `NOT TRACKED` verdict.
- The vendored `heartbeat.sh` is re-synced with upstream idea-base.us, which
  itself now accepts `IDEA_BASE_API_KEY` as a second-priority credential tier.

## 2.7.0 — 2026-11-05

**The product now instructs you to use it.** Installing IDEA Base gave you
working session-tracking mechanisms and nothing that told you they existed or
wired up what they need. We were the first customer and proved it: a full day
of work in our own repository recorded no task, no work session and no time,
with the live agent board empty of every session actually running.

Tracks `idea-base.us#383`.

### Added

- **`/idea-base:setup`** — reports whether this project emits session tracking,
  names every missing piece with the **literal text to add**, and takes a live
  probe so the answer is "a row landed" rather than "a hook is registered".
  Writes nothing. Re-runnable at any time, and re-running **is** the audit —
  there is no separate audit command to drift from it.
- **`/idea-base:features`** — what is wired on **this machine**, not what the
  product supports. Four states per capability: on, off, configured-but-not-
  firing, and undetermined. Read-only.
- **`install` / `doctor` / `features` CLI subcommands.** The spec has no
  primitive for writing a customer's settings file, so the prompt recommends and
  `install` writes, only with `--apply`.
  - It **merges**: other tools' hooks, `permissions`, `env` and every unrelated
    key survive. A second run leaves the file byte-identical.
  - It **collapses a duplicate** heartbeat registration — a duplicate
    double-writes.
  - It **refuses a `settings.json` it cannot parse** rather than rewriting it. A
    file that will not parse is not an empty file.
  - It writes the hook script **before** the hooks that reference it, because a
    hook pointing at a missing script fails *closed* and can deny `Bash` and
    `Edit`, including the edit needed to repair it.
  - `--actor` is **never defaulted**. Unset writes a mislabelled but visible
    row; a wrong id is refused and writes **no row at all**.
- **A first-use pointer** on the first tool call of a session — once per
  process, and only when tracking is actually missing. There is no sanctioned
  run-on-install moment: the lifecycle forbids a server speaking before
  `initialized`, no hook fires on MCP connection, and the `Setup` hook event is
  not it either (it fires only under `--init-only` / `-p --init`, cannot block,
  and has its output discarded).
- **`src/assets/heartbeat.sh`** — the hook script now ships with the package,
  byte-identical to its origin in `idea-base.us`, with provenance recorded
  beside it. Without it, `setup` would register three hooks pointing at a file
  the customer does not have.
- **An offline test suite, and a `test` script to run it.** 57 assertions on
  `node --test` (built into Node 20+; **no dependency added**), wired as
  `npm test` and run by a new `.github/workflows/test.yml` on every pull
  request. 2.6.0 added `test/live-mcp.test.mjs` shortly before this; the two
  are complementary and deliberately separate — that one uses **no mocks** and
  drives a real server against the **real production API**, which is the right
  shape for what it checks and the wrong thing to fire on every PR, since it
  needs a write-scoped key and would write to production from CI. So it stays
  behind `npm run test:live`, and `npm test` is the glob `src/*.test.js` rather
  than a bare `node --test` precisely so default discovery cannot pick it up.
  Two of the new assertions are **discrimination controls** — a correct install
  must not be reported broken, an undetermined capability must not be reported
  off — because a checker that says "broken" about everything passes every
  positive test and is worthless.

### Fixed

- `serverInfo.version` reported `1.0.0` while the package was at `2.6.0`, so the
  version a client displayed bore no relation to the one installed. Now
  asserted against `package.json` by a test.

### Notes

Three defects in this work were caught by its own tests and its own
end-to-end run rather than by review: the injected filesystem was being
bypassed for writes (so "a dry run writes nothing" was asserting against the
real disk); a capability row carried no timestamp and no reason, which is the
shape this release exists to forbid; and `doctor` redirected `TMPDIR` without
redirecting the hook's **state** dir, so it reported NOT TRACKED for a session
whose anchor was perfectly resolvable — a false negative telling a correctly
configured customer their tracking was broken. Each now has a regression test.

## 2.6.0 — 2026-11-05

Ships seventeen days of merged work that had never been published (GH #410) —
every consumer was still on 2.5.0, so `update_task(parent_task_id)`, the
re-parenting half of #387, was unreachable in every running session.

### Added

- **`update_task` accepts `parent_task_id`, `github_issue_id`,
  `github_issue_url`** (idea-base.us#387; merged in `e2ee06c`, unreleased
  until now). Re-parent an existing task or detach it (`parent_task_id:
  null`); link or unlink the GitHub issue a task tracks
  (`github_issue_id: null`). Both follow the `!== undefined` rule used
  elsewhere in this tool: an explicit `null` is a real value the API acts
  on, not a no-op.
- **`create_task` accepts `github_issue_id` / `github_issue_url`.** This was
  the missing fourth layer: the REST create path
  (`POST /api/projects/:id/tasks`) has destructured and inserted
  `github_issue_id` since it shipped, but this tool's schema never declared
  it — a caller's value never reached the handler, so a 200 came back with
  the field silently stored as NULL. Fixed to persist rather than drop it.

### Process

- Added `.github/workflows/version-drift.yml` — reports (non-blocking) when
  `main` has commits beyond the published version's `gitHead`, so "merged
  but unpublished" is visible instead of being rediscovered by whoever trips
  over it next. See README.md#releasing: **merging to `main` does not ship
  anything** — every consumer runs whatever npm currently answers for
  `version`, and a global `npm install -g` (several deployments run this
  way) will not move on its own no matter what gets published.

## 2.5.0 — 2026-10-19

Three **prompts**. Until now this server shipped 35 tools and nothing else, so
an agent starting a sprint had to know to call several tools in the right
order. A prompt is one invocation that returns the sprint already laid out.

In Claude Code they appear as `/idea-base:start_sprint 6` (the server name comes
from your MCP config key, so it is `/idea-base:…` for a standard install).

### Added

- **`start_sprint [sprint_id]`** — the goal, the window, days left, and every
  item split into **assigned to you**, **unassigned**, and **blocked with the
  reason**. Omit the id for the sprint covering today. Work assigned to someone
  else is counted but not listed, because it is not yours to pick up.
- **`sprint_report [sprint_id]`** — from the commitment ledger: committed vs
  completed, what carried, what was released. On an open sprint it says nothing
  has been judged yet; on a sprint closed before the ledger existed it says the
  record was never kept, which is NOT the same as having committed to nothing.
- **`plan_sprint <product_id>`** — the cadence, the window the next sprint would
  cover, the eligible pool, and the work held back as blocked with its reason.
  Works before any sprint exists.

### Two rules the implementation follows

- **Tracker text is untrusted.** Titles, descriptions, goals and blocked reasons
  are written by whoever filed the work — in this product, often another agent —
  and a prompt result is injected directly into the conversation. All of it goes
  inside a fenced DATA block, the fence **escalates** so embedded backticks
  cannot close it, each value is flattened to one line, and the instructions
  above the block say plainly that it is data. The text itself is preserved
  verbatim: flattening is not censoring.
- **The body is bounded and says when it is.** Items are capped per group at 25
  and the TRUE total is always printed (`showing 25 of 72`), so a truncated list
  can never read as a complete one. There is no documented size limit for a
  prompt result, which is a reason to cap deliberately rather than hope.

A missing or malformed argument returns `-32602 InvalidParams`, not a generic
internal error. An unknown or inaccessible id returns a readable refusal rather
than an empty body.

### Not included

Per-team reporting. Sprints have no team dimension — ownership is product-level
— so a team view would be invented rather than read.

## 2.4.0 — 2026-10-19

Sprints. Eight tools, additive — nothing existing changed.

### Added

- **`list_sprints`, `get_sprint`, `create_sprint`, `add_tasks_to_sprint`,
  `remove_tasks_from_sprint`, `close_sprint`, `get_sprint_cadence`,
  `set_sprint_cadence`.**

A sprint is a list of work for one period, and it is owned by the **product**:
the product sets the cadence and owns the lifecycle, while projects add and
remove the work. So a sprint spans every project under its product, sub-projects
included, and it can never straddle two customers.

The tool descriptions carry the rules a schema cannot express, which are the
ones an agent would otherwise find by getting them wrong:

- A task is in **at most one** sprint, and adding one that already belongs to
  another is **refused, not moved** — silently relocating it would lose someone
  else's commitment.
- `create_sprint` with no dates opens the **next** sprint on the cadence, which
  is the normal case. Explicit dates are the exception.
- `close_sprint` is **irreversible**. It carries unfinished work into the next
  sprint and increments each task's carry count, so work that keeps slipping
  says so rather than being quietly re-added every period.
- Setting a cadence is also what **opts a product into the schedule**. A product
  with no cadence row is never rolled unattended, so "these are the defaults" is
  not the same as "sprints are on".
- `get_sprint` with `candidates: true` returns both the work that could be
  pulled in **and** the work being held back as blocked, with the reason —
  "why isn't this in my sprint" deserves an answer.

`set_sprint_cadence` forwards each field on `!== undefined`, so an omitted field
keeps its current value. In a tool with five independent settings the
alternative quietly rewrites four of them every time one changes.

## 2.3.0 — 2026-10-19

A project can finally be re-parented or detached through this server. The API
has accepted both since the hierarchy shipped; the gap was entirely on this
side, and it was two bugs deep.

### Added

- **`update_project` takes `parent_project_id` and `product_id`.** Pass a
  parent id to move the project, or `null` to DETACH it into a top-level
  project. A detached project keeps the product it had inherited — verified
  against the live API, not assumed — so `product_id` is only needed to move it
  to a different product. Both fields are forwarded on `!== undefined` rather
  than on truthiness, so a name-only update can never silently detach anything.

### Fixed

- **The argument validator dropped every `null`, so a nullable field could not
  exist.** `validateArgs` skipped any argument whose value was `null` before a
  handler ran, which meant adding `parent_project_id` to the schema would not
  on its own have made detaching possible: the field arrived, vanished, and the
  API answered "No fields to update". `null` now survives when — and only
  when — the tool's own schema declares it (`type: ['number', 'null']`).
- **`coerce` compared `spec.type` with `===`,** so a union type fell through
  every branch to the string handler. A `['number', 'null']` id would have been
  stringified and skipped the positive-integer-id guard entirely. Branch
  selection now reads the union.
- **A refusal lost the half that said what to do about it.** The API splits an
  error into `error` (the headline) and `details`; only the headline reached
  the caller, so a plan nesting-depth or sub-project-limit refusal arrived with
  its remedy stripped off. Both halves are now joined into the message.

## 2.2.0 — 2026-09-30

Additive. `start_working` and `stop_working` now record a real timed session
instead of only toggling a presence flag, and two new tools record a pause and
the reason for it.

### Added

- **`pause_working` and `resume_working`.** Separate tools rather than a mode
  parameter on the existing pair, for two mechanical reasons. First, `reason`
  can be schema-REQUIRED on a dedicated tool — folded into `stop_working` it
  would have to be optional, because a plain stop has no reason, so a caller who
  did not think about it silently gets a default. The entire worked-time figure
  turns on that value, and "required only when mode=pause" is documentable but
  not enforceable. Second, "end the session" and "keep it open" should not be one
  token apart: under a mode flag, meaning to pause and ending the session instead
  is a one-word typo with no signal, and an ended session cannot be un-ended.
- **`reason` is a closed set: `waiting_on_human` | `waiting_on_agent` | `other`.**
  This is the distinction the whole feature exists for. A `waiting_on_human`
  pause is NOT work and is excluded from worked time. A `waiting_on_agent` pause
  IS work and is included — a sub-agent blocked on another active sub-agent is
  still working. Proven twice with independent fixtures: identical spans and
  identical pause lengths differing only in reason gave 6.00 versus 10.00 worked
  minutes on a 10-minute session.

### Changed

- `start_working` opens a session, or resumes the open one if this actor already
  has a session running on that task. It does not open a second — the database
  enforces one open session per (task, actor) as a backstop, but the tool
  resolves it before reaching that.
- `stop_working` closes the session with a UTC end instant and a terminal state,
  and fails clearly with `NO_OPEN_SESSION` if there is none, rather than writing
  a row with a null start.

### Unchanged, deliberately

- **`start_working`'s orientation block.** It still reads the task back and
  surfaces `resume_context` and recent work notes — the reason the tool is worth
  calling from a cold session. The fetch logic is byte-identical; only a timing
  line is prepended.
- **The `task_events` audit trail.** Both tools still call `/assignments`, so
  `started_working` and `stopped_working` rows keep landing. Sessions sit
  alongside that trail rather than replacing it.

### Requires

Server-side work-session endpoints, deployed to app.idea-base.us in commit
7bfd4ad and confirmed resolving in production before this release was cut.

## Unreleased

### Added

- **Timed work sessions.** `start_working` now opens a `work_sessions` row with a
  UTC start instant and `stop_working` closes it with a UTC end instant, so how
  long a task was actually worked is measured rather than guessed. Previously the
  pair only flipped a presence flag (`task_assignments.is_active`) and wrote
  unmatched `started_working` / `stopped_working` audit events — 96 starts against
  24 stops, with no duration derivable from either.
- **`pause_working` and `resume_working`**, as separate tools rather than
  parameters on the existing pair. A pause keeps the session open and records
  both its boundaries plus a required `reason`, and the reason carries the whole
  meaning: `waiting_on_human` EXCLUDES the interval from worked time,
  `waiting_on_agent` and `other` INCLUDE it. A sub-agent blocked on another
  active sub-agent is still working; only waiting on the human is not.
- `start_working` called twice on one task by one actor no longer opens a second
  session: it resumes a paused one or reports the running one, and says which.
  The database enforces this too (a partial unique index on the open row).

### Changed

- `stop_working` FAILS when there is no open session, rather than reporting a
  stop that measured nothing. Nothing is written and the active-work flag is left
  alone.
- Both tools keep everything they already did — the presence flag, the
  `started_working` / `stopped_working` audit events, the todo -> in_progress
  promotion, and `start_working`'s orientation block (resume context + recent
  work notes) are unchanged. The session timing sits alongside them.
- API errors now carry the endpoint's `code` and HTTP status on the thrown
  `Error`, so a handler can tell a real answer ("you have no open session") from
  an infrastructure failure without string-matching prose.

## 2.1.0 — 2026-09-30

Additive. Five fields and three tools the REST API already accepted and this
server silently dropped. Nothing removed, nothing renamed — a 2.0.0 client keeps
working unchanged.

### Added

- **`verification_mode` on `create_task` and `update_task`** (`manual` |
  `ai_review` | `ci_required` | `all`). This arms the server-side gate that
  `PUT /api/tasks/:id/status` enforces when a task is marked done. Until now the
  only path that could arm it was the web UI, so the gate had never fired for an
  agent. Rejected at the tool schema as an enum — note that the REST API itself
  performs no validation and will store any string, tracked as idea-base 990455.
- **`github_pr_url` on `create_task` and `update_task`.** A join key, not a
  display field: the CI-status webhook and `POST /api/tasks/:id/verify` both read
  it, and neither had input from an agent path. An empty string clears it,
  matching REST. `github_pr_id` is deliberately NOT wired — nothing joins on it
  and neither REST handler accepts it; wiring it would add a second,
  unsynchronised PR pointer.
- **`required_ci_checks`, `sort_order` and `is_milestone`** on both handlers.
  Note that the REST *create* endpoint accepts none of these three, so passing
  them to `create_task` is a no-op there — each field's description says so, and
  callers must follow up with `update_task`.
- **`verify_task`** — runs the product's AI verification, which grades a task's
  acceptance criteria and persists `ai_completion_score`. An agent could
  previously arm a gate it had no way to satisfy: set `ai_review`, attempt to
  close, get 403, and be stuck. **This call costs AI credits** (2 per call), and
  it grades the DIFF rather than the running system — both stated in the tool's
  own description.
- **`record_verification_feedback`** — records whether a verification verdict was
  useful. No model call, no cost; it is the calibration data that lets the
  verification prompt improve.
- **`add_assignee` / `remove_assignee`** — a task may now hold more than one
  assignee over MCP. `assignee_user_id` replaced the whole set, so a second
  assignment silently removed the first. Granular add/remove rather than an
  array replace-set, because the REST layer has only upsert-one and delete-one:
  a replace-set would need N non-transactional calls with no rollback.
  `add_assignee` no-ops when the user is already assigned, which matters because
  a blind re-POST would submit `is_active=0` and stop a running work timer.

## 2.0.0 — 2026-09-30

Major version because `author_kind` stops being an accepted input. See the app's
`docs/architecture/actor-attribution.md` for the design this implements.

### Breaking

- **`author_kind` is removed from `add_work_note`, `add_comment` and
  `set_resume_context`.** It was a free-text claim, never checked against who
  authenticated, and was demonstrably wrong in both directions — work genuinely done
  by the agent was labelled `human`, and notes authored under the owner's session were
  labelled `ai`. The value is now derived server-side from the validated agent
  identity, so there is nothing left to declare. Arguments are dropped by schema
  validation, so a caller still sending it is ignored rather than errored; the field
  is gone from the schemas, which is what the major bump announces. Older builds of
  this server keep working against the new API — they simply send a field it no longer
  reads. (idea-base#271)

### Added

- **`X-On-Behalf-Of` on every request.** The server now declares which agent is
  acting, so work an agent does is attributed to the agent instead of silently
  recorded as the API key's owner. Sent from the single `apiRequest` chokepoint, so
  every tool inherits it.

  The header **grants nothing** — no permission, no delegation, no elevation.
  Authorization stays entirely with the API key and its owner. It answers "who did
  this?" and only that.

  Defaults to `claude_ai`; override per session with `IDEA_BASE_AGENT_ID`. The
  identity must already exist server-side as a non-human user, or every call fails
  closed with `403 AGENT_IDENTITY_NOT_RESOLVABLE` / `AGENT_IDENTITY_NOT_PERMITTED` —
  deliberately loud, never a silent fallback to the key owner.

  Why it matters: an agent recorded as the owner made the owner the actor of his own
  notifications, and the notification fan-out correctly excludes the actor. The
  account owner received no product-generated alert from 2026-09-19 until this
  shipped.

## 1.3.0 — 2026-09-09

### Added

- **Assignee and dates on tasks.** `create_task` and `update_task` accept
  `assignee_user_id`, `start_date` and `due_date` (`YYYY-MM-DD`). On
  `update_task` an empty string clears a date or unassigns. (#2)
- **Compact rows and filters for task listing.** `list_tasks` and `search_tasks`
  return compact rows by default — id, title, status, priority, project/product/
  customer names, estimate, time logged, due date and a 160-character
  description snippet — instead of every column of every row. Pass
  `verbose: true` for the old full shape. `search_tasks` gains
  `project_id` / `product_id` / `customer_id` / `status` filters and a `limit`,
  and ranks title matches above description matches, then by recency. (#3)
- **Blocked status, subtasks and dependencies.** `update_task_status` accepts
  `blocked` (with an optional `blocked_reason`); `create_task` accepts
  `parent_task_id` to create a one-level subtask; `update_task` accepts
  `blocked_by: [ids]`, which replaces the task's full dependency set. `get_task`
  surfaces the derived `effective_status` / `status_reason`. (#4)

### Security

Full findings in [SECURITY-REVIEW.md](SECURITY-REVIEW.md).

- Tool arguments are validated against each tool's own input schema before
  dispatch: ids must be positive integers, enums must match, strings are
  length-capped, and undeclared properties are dropped. A path-shaped id can no
  longer be interpolated into a request URL.
- An `IDEA_BASE_API_URL` override must be https with no embedded credentials,
  and a non-default host is announced once on stderr at startup.
- Requests carry a 30-second timeout, refuse to follow redirects, cap the
  response at 5 MB, and only parse a body the API labelled as JSON — an HTML
  error page is reported as such rather than quoted back into the tool result.
- Error text is capped and passed through a redactor so the API key can never
  reach a log or a tool result.
- `npm audit --omit=dev` is clean (was 7 findings in transitive HTTP-transport
  dependencies of the MCP SDK); the published tarball is limited to
  `src/index.js`, `README.md` and `LICENSE`; release workflow actions are pinned
  to commit SHAs and the release refuses to publish a version that disagrees
  with its tag.

### Changed

- `engines.node` raised to `>=20.0.0`.

## 1.2.0

- Added the audit-trail tools: `add_work_note`, `add_comment`,
  `set_resume_context`. 21 tools total.

## 1.1.0

- `create_project` accepts `product_id`; `create_product` requires
  `customer_id` (containment-model fixes).
