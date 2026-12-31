# @idea-base/mcp-server

MCP (Model Context Protocol) server for [IDEA Base](https://idea-base.us) — AI-powered project management. Manage projects, tasks, and time tracking directly from Claude Code, Cursor, or any MCP-compatible AI tool.

## Quick Setup

### 1. Get your API key

Sign in to [IDEA Base](https://app.idea-base.us), go to **Settings > API Keys**, and create a key.

### 2. Add to your MCP config

**Claude Code** (`~/.claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "idea-base": {
      "command": "npx",
      "args": ["-y", "@idea-base/mcp-server"],
      "env": {
        "IDEA_BASE_API_KEY": "ib_your_api_key_here"
      }
    }
  }
}
```

**Cursor** (`.cursor/mcp.json` in your project):

```json
{
  "mcpServers": {
    "idea-base": {
      "command": "npx",
      "args": ["-y", "@idea-base/mcp-server"],
      "env": {
        "IDEA_BASE_API_KEY": "ib_your_api_key_here"
      }
    }
  }
}
```

Or via Claude Code CLI:
```bash
claude mcp add idea-base -- npx -y @idea-base/mcp-server \
  --env IDEA_BASE_API_KEY=ib_your_api_key_here
```

### Or: install as a Claude Code plugin

This repo also ships a plugin manifest (`.claude-plugin/plugin.json`) so Claude Code
can load the server as a plugin instead of a hand-edited MCP config entry. It is not
yet published to Anthropic's plugin directory — load it straight from the repo:

```bash
# one session only
claude --plugin-dir /path/to/your/clone/idea-base-mcp

# or add the repo as a local marketplace and install it persistently
claude plugin marketplace add /path/to/your/clone/idea-base-mcp
claude plugin install idea-base
```

The first time the plugin runs, Claude Code prompts for the **IDEA Base API key**
(the manifest's one `userConfig` field) and stores it in its secure credential
store — not in `settings.json` and not in this repo. Validate the manifest itself
with `claude plugin validate .` from the repo root.

### 3. Start using it

Ask Claude to manage your projects:

- *"List my projects"*
- *"Create a task in project 1: Implement login page"*
- *"Log 2 hours on task 42 — built the auth flow"*
- *"What tasks are in progress?"*

## Available Tools

### Projects

| Tool | Description |
|------|-------------|
| `list_projects` | List all projects with task counts, progress, and verification mode defaults |
| `get_project` | Get project details, statistics, `default_verification_mode`, and `effective_verification_mode` |
| `create_project` | Create a new project or sub-project (supports nullable `default_verification_mode`) |
| `update_project` | Update a project name, description, status, `default_verification_mode` (`null` to inherit from workspace), parent (`null` to detach) or product |
| `get_workspace_settings` | Read workspace settings including `default_verification_mode` and `wip_cap` |
| `update_workspace_settings` | Update workspace settings (`default_verification_mode`, `wip_cap`, `name`, `default_backlog_project_id`; owner/admin only) |
| `list_sprints` | List a product's sprints with real task counts and its cadence |
| `get_sprint` | One sprint: tasks, counts, commitment ledger; optionally candidates + blocked work |
| `create_sprint` | Open a sprint — next on the cadence, or an explicit window |
| `add_tasks_to_sprint` | Commit tasks (refuses a task already in another sprint) |
| `remove_tasks_from_sprint` | Take tasks out of a sprint |
| `close_sprint` | Close it; unfinished work carries forward. Irreversible |
| `get_sprint_cadence` | Read a product's sprint rhythm |
| `set_sprint_cadence` | Set length, start weekday, carry-over, auto-open |

### Agent users

An agent user is a non-human identity your tools and AI sessions act as. It
takes no seat, it cannot sign in, and everything it spends is charged to the
person who owns it. **Requires a paid plan** — a free workspace is refused with
`AGENT_PLAN_UPGRADE_REQUIRED`.

| Tool | Description |
|------|-------------|
| `list_agents` | The workspace's agents, with owner, key counts, last use and next expiry. Each row says `is_mine` and `can_remove` |
| `create_agent` | Create an agent owned by you. Returns the id to put in `IDEA_BASE_AGENT_ID` |
| `issue_agent_key` | Issue an API key owned by an agent. Shown **once**; only its hash is stored |
| `list_agent_keys` | An agent's keys — prefix, scope, last used, expiry, revoked. Never the key itself |
| `revoke_agent_key` | Revoke one key. Immediate, and cannot be undone |
| `remove_agent` | Revoke every key and drop the agent from the workspace. Its past work stays attributed to it |

Who may do what: anyone on a paid plan creates their **own** agents. You may key
and remove the agents you own; an account owner or admin may act on any agent in
the workspace.

### Agent session attribution (Hybrid A + B)

- **Tier A — Persistent agents** (CI bots, coordinators, verifiers): create an
  agent user with `create_agent`, issue its own key with `issue_agent_key`, and
  configure `IDEA_BASE_API_KEY` (and `IDEA_BASE_AGENT_ID`) for that agent.
- **Tier B — Ephemeral worker sessions** (per-issue coding/review workers):
  set **`IDEABASE_AGENT_SESSION`** (1–64 printable chars matching
  `[A-Za-z0-9:._/@ -]`, e.g. `worker:pr-42` or `idea:spoke:594`). The MCP server
  automatically sends `X-Agent-Session: <value>` on every agent API request so
  `time_entries`, `task_events`, `task_assignments`, `work_sessions`, and the
  Time Report record both the Tier A agent identity and the Tier B session label
  without bloating `users`.

```json
{
  "mcpServers": {
    "idea-base": {
      "command": "npx",
      "args": ["-y", "@idea-base/mcp-server"],
      "env": {
        "IDEA_BASE_API_KEY": "ib_your_agent_or_write_key",
        "IDEA_BASE_AGENT_ID": "agent_1795...",
        "IDEABASE_AGENT_SESSION": "worker:issue-42"
      }
    }
  }
}
```

**An agent cannot create agents or issue keys.** If this server is running on an
API key that belongs to an agent user, these six tools are refused with `403`.
That is the rule, not a misconfiguration — provisioning is a person's job. Note
that the refusal is on the key's OWNER, so it does not depend on
`IDEA_BASE_AGENT_ID`: these six tools deliberately do not send
`X-On-Behalf-Of`, because setting up your own tooling is not work an agent did.

### Slash commands (MCP prompts)

Typed directly in Claude Code. The `idea-base` part is whatever you named the
server in your MCP config.

| Command | What it gives you |
| --- | --- |
| `/idea-base:start_sprint [id]` | A sprint laid out to work: goal, window, days left, and items split into assigned-to-you / unassigned / blocked-with-reason. Omit the id for the sprint covering today. |
| `/idea-base:sprint_report [id]` | Committed vs completed, what carried and how often, from the commitment ledger written at close. |
| `/idea-base:plan_sprint <product_id>` | Cadence, the next window, the eligible pool, and what is held back as blocked. |
| `/idea-base:setup` | Whether this project emits session tracking, every missing piece with the literal text to add, and a live check that a heartbeat actually lands. Writes nothing. |
| `/idea-base:features` | What is wired on **this machine** — each capability on, off, configured-but-not-firing, or undetermined with the reason. Read-only. |
| `/idea-base:update` | The installed version, the latest published one, and the one command that updates both the package and what it installed here. Reports; the command does the work. See [Updating](#updating). |

Tracker text in these results is fenced as data, and item lists are capped with
the true total printed.

## Session tracking

With it installed, a long-running agent session appears on the dashboard's
**Agents Working Now** board while it works and leaves within seconds of
ending. Without it the board is empty, and **there is no way to tell that from
"no agents are running"** — which is the failure this exists to prevent.

```sh
npx @idea-base/mcp-server install          # DRY RUN — prints the plan, writes nothing
npx @idea-base/mcp-server install --apply --actor <agent-user-id>
npx @idea-base/mcp-server doctor           # does a heartbeat actually land?
npx @idea-base/mcp-server features         # the inventory, read-only
npx @idea-base/mcp-server@latest update    # move an existing install forward
```

Already installed? [Updating](#updating) is the one you want — `install` leaves
an existing `heartbeat.sh` alone on purpose, so it will not move an older one
forward.

**`install` is safe to run as often as you like.** It merges rather than
overwrites: your other tools' hooks, your `permissions`, your `env` and
everything else in `.claude/settings.json` are preserved, and a second run
leaves the file byte-identical. If it finds the same heartbeat hook registered
twice it collapses it to one — a duplicate heartbeat double-writes. A
`settings.json` it cannot parse is **refused, never rewritten**: a file that
will not parse is not an empty file, and rebuilding it would delete every hook
you have.

It installs three hooks — `SessionStart`, `PostToolUse`, `SessionEnd` — plus
the script they call, at `.claude/hooks/heartbeat.sh`. The script is written
**before** the hooks that reference it, because a hook pointing at a missing
script fails *closed* and can deny `Bash` and `Edit`, including the edit needed
to repair it.

### `--actor` is not optional in practice, and is never guessed

The API key belongs to a person. Without `env.IDEABASE_ACTOR` every heartbeat
an agent posts is attributed to that person, and because the board filters to
agents, the session is filtered off it entirely.

It is never defaulted, deliberately:

| `IDEABASE_ACTOR` | Result |
| --- | --- |
| unset | a row is written, attributed to the key's human owner. Mislabelled, but **visible and fixable**. |
| an id that does not exist | `403` — **no row at all**. |
| an id belonging to a human | `403` — no row. |

A wrong guess lands in the invisible row. So `install` asks for it rather than
inventing one.

### Verifying, and what "verified" means

`doctor` posts one labelled probe and reports **the server's own verdict**, because
`POST /api/heartbeat` answers `HTTP 202` with `{"recorded":false}` when it
discards a ping — a success status for "I threw this away". Exit status:

| Exit | Meaning |
| --- | --- |
| `0` | recorded (or heartbeats are deliberately switched off) |
| `1` | the endpoint refused or skipped it |
| `2` | could not get as far as asking |

`1` and `2` are kept apart on purpose: "I asked and was told no" and "I never
managed to ask" need different fixes.

**A session with no task is untracked, by design.** The hook sends nothing
unless the session has declared what it is working on — normally by calling
`start_working`. Nothing about your branch names or directory layout affects
this. A hub on `main`, an exploratory session, anything not working a task: all
correctly absent, and `doctor` says which.

### What this does not do

It never changes a task's status. A session ending marks the *session*
finished; deciding a task is done is a judgment with a verification gate in
front of it.

These three hooks are **Claude Code** mechanisms. Nothing here transfers to
another agent harness — `POST /api/heartbeat` is not Claude-Code-specific, so
you can wire it to any session lifecycle hook yourself, but there is no
packaged install for another harness today.

Requires `curl` on `PATH`, a **write**-scoped API key, and Node 20+.
`IDEABASE_HEARTBEAT=off` disables emission entirely.

### Tasks

| Tool | Description |
|------|-------------|
| `list_tasks` | List tasks for a project (filter by status). Compact rows by default (`verbose:true` for full rows) |
| `get_task` | Get task details, acceptance criteria, and time entries |
| `create_task` | Create a task with title, description, estimate, priority, start/due dates, assignee, `github_pr_url`; `parent_task_id` makes it a subtask |
| `update_task` | Update task details, priority, start/due dates, assignee, `github_pr_url` (string or `null`/`""` to clear, auto-derives `github_pr_id`); `blocked_by: [ids]` replaces its dependencies |
| `update_task_status` | Change task status (`todo`/`in_progress`/`blocked`/`done`/`canceled`); accepts optional `blocked_reason` or `canceled_reason` (`<= 500` chars) |
| `search_tasks` | Search tasks across all projects, ranked title-first then description then recency. Compact rows by default; filter by `project_id`/`product_id`/`customer_id`/`status`; `verbose:true` for full rows |
| `quick_log` | Create + complete + log MEASURED time in one step; `estimated_minutes` is separate from `minutes` so the estimate and the actual need not be the same number |

### Time Tracking

| Tool | Description |
|------|-------------|
| `log_time` | Hand-log **measured** time against a task. Rarely what you want — see below. Refuses a negative entry, and refuses an agent entirely on a task that already has measured time |
| `start_working` | Open a timed work session on a task, and mark yourself actively working (surfaces the saved resume context + recent work notes so a cold session re-orients). Calling it twice never opens a second session — it resumes or reports the one you have |
| `pause_working` | Pause the open session without ending it, with a required `reason` |
| `resume_working` | Close the pause and carry on in the same session |
| `stop_working` | Close the session with a UTC end instant, **write the task's time entry from the measured duration**, and drop the active flag (optionally capture a `note`, `resume_context`, and structured handoff fields `handoff_why`, `handoff_changed`, `handoff_preview_url`, `handoff_needs_human`). Fails if you have no open session |

### Plain-English Handoff Convention (`Why:` + `Needs Tadd:`)

When handing off or escalating a task that needs a human decision, include
plain-English context so the reviewer can decide in 5 seconds on **Needs Me**
or **Shop Floor** without opening GitHub or decoding engineering jargon:

- **`handoff_why`** (`<= 300` chars): the user or business problem / trade-off in
  plain English (accepted by `set_resume_context`, `stop_working`, `create_task`,
  and `update_task`).
- **`handoff_needs_human`** (`<= 400` chars): the exact decision needed from a
  human.
- **Auto-extraction fallback**: if you write a concise `resume_context`
  (`<= 600` chars) starting with `Why: <plain-English problem>` and
  `Needs Tadd: <decision needed>` (or `Needs Human: ...`), the backend
  automatically extracts both fields when `handoff_why` / `handoff_needs_human`
  are omitted.

```text
Why: iOS PWA users hit a blank white screen after tapping Refresh on the update banner.
Changed: Fixed sw.js skipWaiting activation flow and added regression tests.
Preview: https://github.com/IDEAManagement/idea-base.us/pull/572
Needs Tadd: Confirm the Refresh reload works on iPhone before rollout.
```

**`stop_working` logs your time. You type no number.**

An agent has no clock, so a duration it fills in by hand is a guess about how long
the work felt. Closing a session writes the task's time entry from the session's
measured worked duration — computed by the database from the recorded instants —
and the response tells you the entry it wrote. Each entry records *how* its number
was arrived at:

| `source` | Meaning |
|---|---|
| `measured` | written by `stop_working` from a closed session. Nobody typed it |
| `manual` | somebody supplied the number by hand |
| *(unset)* | **unknown** — the entry predates provenance being recorded. Unknown is not measured |

So: `start_working`, work, `stop_working`. Reach for `log_time` only for work no
session measured, and say in the notes why there is no measurement. Two refusals
you will meet if you ignore that:

* an **agent** hand-logging on a task that already has measured time is refused
  whatever the amount — the measurement exists, so there is nothing to supply;
* **negative minutes are refused** on every path. Correct the original entry
  rather than filing an offsetting one: a correction stored as a second row makes
  the total a chain, and a reader entering it at the wrong row gets a wrong number
  with nothing to signal it.

An **estimate** is a different field — `estimated_minutes` on the task. An estimate
is a plan and is allowed to be wrong; logged time is a measurement and is not.

A session under half a minute rounds to zero and logs nothing, rather than being
rounded up to a minute. That is deliberate — do not then log it by hand.

**The pause reason decides the number.** `start_working` records a UTC start
instant, `stop_working` a UTC end instant, and each pause in between records both
its boundaries plus why work stopped:

| `reason` | Effect on worked time |
|---|---|
| `waiting_on_human` | **Excluded.** A person has to act before you can continue |
| `waiting_on_agent` | **Counted.** A sub-agent blocked on another *active* sub-agent is still working |
| `other` | Counted |

Only waiting on the human is not working. Use `pause_working` rather than
`stop_working` whenever you intend to carry on — `stop_working` ends the session
and the reason is lost.

### Activity & Audit Trail

For AI agents, these leave a durable trail of *what was done and why* on each task — so a future session (or a human reviewer) can see the reasoning, not just the final state.

| Tool | Description |
|------|-------------|
| `add_work_note` | Append a timestamped progress note to a task's activity log (append-only journal) |
| `add_comment` | Add a comment to a task's discussion thread (customer-visible by default) |
| `set_resume_context` | Overwrite the task's pinned "where I left off" block, read first on `start_working` |

### Products

| Tool | Description |
|------|-------------|
| `list_products` | List products (top-level containers) |
| `get_product` | Get product details with linked projects |
| `create_product` | Create a new product |
| `link_project_to_product` | Link a project to a product |

### Support

| Tool | Description |
|------|-------------|
| `report_bug` | File a bug report against IDEA Base itself through the existing Help Desk intake (`POST /api/tickets`, category `bug`) — not a second intake path. Staff see it in the Help Desk queue. A read-only API key is refused. |

## GitHub Action

`action.yml` marks an IDEA Base task `done` when a PR merges. It does nothing
else — it never logs time (idea-base.us#455 / #499 banned fabricating a
"minutes" value from PR size, and that is all the old version ever had to
measure with) and it never guesses the task id from the PR title (a title's
`#123` is routinely a GitHub issue number, not an IDEA Base task id).

```yaml
- uses: IDEAManagement/idea-base-mcp@v2.11.0
  if: github.event.pull_request.merged == true
  with:
    api-key: ${{ secrets.IDEA_BASE_API_KEY }}
    task-id: '991118' # look this up explicitly — never parsed from the PR title
```

| Input | Required | Description |
|-------|----------|--------------|
| `api-key` | Yes | IDEA Base API key |
| `task-id` | Yes | The task to mark done. Resolve it yourself (e.g. from the issue the PR references) — this action never reads the PR title for it |
| `action` | No | `mark_done` or `auto` (identical — both mark the task done; there is no time-logging action) |

The logic lives in `src/github-action.js`, covered by `src/github-action.test.js`.

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `IDEA_BASE_API_KEY` | Yes | Your API key from Settings > API Keys |
| `IDEA_BASE_API_URL` | No | Custom API URL (default: `https://app.idea-base.us/api`) |

## Real-time Notifications

When you use the MCP server to update tasks or log time, changes are broadcast to all connected users. Team members viewing the project in their browser see live toast notifications — when Claude updates a task, everyone sees it immediately.

## Security

- All data access is scoped to your account via API key
- API keys support read/write permissions
- No data is stored locally — all operations go through the IDEA Base API
- Cross-account access is blocked server-side
- Rate limited per API key

## Development

```bash
# Run the server directly
IDEA_BASE_API_KEY=your_key npm start

# Watch mode
IDEA_BASE_API_KEY=your_key npm run dev

# Live integration test — spawns a real server (this checkout, or a
# published version via --cmd) and drives it against the real API.
# Creates and deletes its own scratch tasks; see test/live-mcp.test.mjs.
IDEA_BASE_API_KEY=your_key node test/live-mcp.test.mjs
IDEA_BASE_API_KEY=your_key node test/live-mcp.test.mjs --cmd "npx -y @idea-base/mcp-server@2.5.0"
```

## Updating

One command, run in the repository you want tracked:

```sh
npx @idea-base/mcp-server@latest update
```

`@latest` is the part that does the npm work — npx resolves and fetches the
current version in order to run it. The command then:

1. **Refreshes the files the package installed here.** Today that is
   `.claude/hooks/heartbeat.sh`. `install` deliberately *skips* a script that is
   already present (an installer that clobbers on every run is worse), which
   means an install made at an older version stayed at that version with nothing
   saying so. This is the command that moves it forward.
2. **Re-asserts the three hook registrations**, merging exactly as `install`
   does — your other tools' hooks, your `permissions`, your `env` and everything
   else in `.claude/settings.json` are preserved, and a second run leaves both
   files byte-identical.
3. **Runs `doctor`** and prints its verdict, so you finish knowing whether
   tracking actually works rather than whether files were copied.

**A script you edited yourself is never overwritten.** The decision is made by
sha256 against the list of bodies this package has ever published
(`src/assets/heartbeat.provenance.json`, `known_shas`):

| Your `heartbeat.sh` | What happens |
| --- | --- |
| the current version | nothing is written |
| an older version we shipped | refreshed, with both sha256s printed |
| absent | written |
| anything else | **left exactly as it is**, and reported |

`--dry-run` prints all of the above and writes nothing.

**Then restart.** A running MCP server keeps the code it started with, so none
of this reaches the session you ran it from — start a new session, or restart
your editor. The command says so on every run; it does not pretend to restart
anything for you.

### Knowing you are behind

A running server tells you once, on the first tool call of the session, when a
newer version is published — and tells you the same command. `/idea-base:update`
reports the installed and latest versions on demand.

The check is one unauthenticated `GET` to the npm registry for this package's
`latest` dist-tag: no credential, no request body, and nothing about you, your
project or your data. It is fired once at startup and **never awaited on the
tool path**, so an unreachable registry costs no tool call any time at all — it
simply says nothing, because "I could not ask" and "you are up to date" must not
look the same. Set `IDEA_BASE_UPDATE_CHECK=off` to disable it entirely.

## Releasing

**Merging to `main` does not ship anything.** Every consumer runs whatever
`npm view @idea-base/mcp-server version` currently answers — not whatever is
on `main`. A global `npm install -g` (several deployments run this way) is
frozen at that version until someone explicitly re-installs it; nothing about
publishing a new version moves it. GH #410 is seventeen days of merged work
(`update_task(parent_task_id)`, `update_task(github_issue_id)`) that sat
unreleased because nothing said the registry had fallen behind `main`.

To actually ship a change:

1. Bump `version` in `package.json`, `npm install --package-lock-only`.
2. Commit, push, `gh release create vX.Y.Z` — `publish.yml` (Trusted
   Publisher, Node 24, no tokens) publishes to npm on the release event.
3. **Then check who is still on the old version.** A global install has no
   version spec to resolve and will not move on its own — that upgrade is a
   deliberate decision on each box, not a side effect of publishing.

The `.github/workflows/version-drift.yml` workflow runs on every push to
`main` and reports (as a non-blocking warning) when `main` has commits beyond
the published `gitHead` — so "merged but unpublished" is visible instead of
being rediscovered by whoever trips over it next.

## License

MIT - [IDEA Management LLC](https://ideamngmt.com)
