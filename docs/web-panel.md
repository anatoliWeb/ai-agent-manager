# Web panel

Українська: [uk/web-panel.md](uk/web-panel.md)

The web panel is an optional local page that shows the state of the manager and writes settings through the same functions as the command line. It is off by default, runs only on request, listens on a loopback address and has no sample data: a value that is not available is shown as unavailable.

It needs no npm dependency. `node:http` serves the static files and the JSON API; the chart library is shipped inside the repository with its licence notice.

## Enable

The key `web.enabled` is `false` by default. Switch it on in one of two ways:

```powershell
node scripts/ai/ai-agent.mjs config set web.enabled true
```

or set `AI_WEB_ENABLED=1` in the environment. If `AI_WEB_ENABLED` has a false value, the key is locked off and `config set` and the panel cannot switch it on ([configuration.md](configuration.md#locks)).

Settings of the panel:

| Key            | ENV                | Default     | Meaning                                           |
| -------------- | ------------------ | ----------- | ------------------------------------------------- |
| `web.enabled`  | `AI_WEB_ENABLED`   | `false`     | Allows `web start` and `web open`.                |
| `web.host`     | `AI_WEB_HOST`      | `127.0.0.1` | Loopback address only. It has no override.        |
| `web.port`     | `AI_WEB_PORT`      | `8095`      | Preferred port, 0-65535. `0` means any free port. |
| `web.autoPort` | `AI_WEB_AUTO_PORT` | `true`      | Try the next ports when `web.port` is busy.       |

## Commands

```powershell
node scripts/ai/ai-agent.mjs web start
node scripts/ai/ai-agent.mjs web status
node scripts/ai/ai-agent.mjs web open
node scripts/ai/ai-agent.mjs web stop
```

- `web start` starts the panel (or reuses a running one of this project) and prints the address. The browser opens unless `--no-open` is given.
- `web open` opens the address of the running panel in the browser.
- `web status` prints the state of the panel.
- `web stop` stops the panel.
- `start` and `open` need `web.enabled`. If it is false, the command prints how to enable it (`ai-agent config set web.enabled true` or `AI_WEB_ENABLED=1`) and exits with code 2.
- The internal command `web serve` runs the server in the foreground. It is what `start` spawns; you do not need it.

## Start sequence and port selection

1. `web start` reads `.opencode/runtime/web.json`. If it names a live process and `GET /api/health` returns the `instance` of this project, the running panel is reused and its address is printed.
2. Otherwise a stale file is removed, a detached `node <engine> --root <root> web serve` is spawned (no console window, stdio ignored), and the command waits up to 15 s for `web.json` and a successful health check.
3. `serve` tries `web.port`. On `EADDRINUSE` or `EACCES`, when `web.autoPort` is true, it tries the next port, at most 20 further ports. With `web.autoPort` false it fails with a clear message. Port `0` means any free port. The configured value is never changed; the actual port goes to `web.json` only.
4. After `listen`, it requests `/api/health` on the real address and checks `instance`. On failure it closes and exits with code 1.
5. It writes `web.json` with the permissions `0600`: `{ instance, pid, host, port, url, root, version, startedAt, token }`. The file is in the runtime folder, so Git ignores it.

`web stop` reads `web.json` and calls `POST /api/shutdown` with the token, then waits until the port is closed. It never kills a process by pid. If the address answers with another instance, or does not answer and the pid is dead, only the stale file is removed. A third-party process on the port is never touched.

Two projects run two panels: each has its own runtime file, instance id and port.

## Pages

Dashboard, Agents, Profiles, Statistics, Analytics, Sessions and queue, Settings and AI Advisor. The header has a language switch English / Українська.

| Page               | Shows                                                                                                                 | Actions                                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Dashboard          | Overview: profile, providers, mode, active agents.                                                                    | None.                                                                                                               |
| Agents             | Roles with their effective model and alias.                                                                           | Assign an alias to a role (the same checks as `ai-agent assign`).                                                   |
| Profiles           | Profiles and the configured and effective one.                                                                        | Switch the profile (`use`), enable or disable a provider.                                                           |
| Statistics         | The statistics table and charts with the groups and the period of [statistics.md](statistics.md).                     | Export; clear the statistics (asks twice).                                                                          |
| Analytics          | Task results per model, agent or provider with charts, and a comparison of two models ([analytics.md](analytics.md)). | None: outcomes are entered with `ai-agent task`.                                                                    |
| Sessions and queue | Active agent slots, the wait queue and file leases.                                                                   | Clear the slots (asks twice).                                                                                       |
| AI Advisor         | Recommendations, the simulator, AI actions, proposals and the advisor token use ([advisor.md](advisor.md)).           | Create, preview, apply, reject and roll back proposals; run Analyze and Recommend (a confirmation names the model). |
| Settings           | The keys of [configuration.md](configuration.md#settings-layers) with value, source and lock.                         | Set and reset a user override.                                                                                      |

The actions follow the write endpoints of the API below. The exact text of every page is in the panel itself.

Behaviour that was checked in a real browser against a project with real data:

- Pages that need the model list of OpenCode (the AI Advisor page and the advisor model in Settings) open at once and fill in that part when OpenCode answers. This can take many seconds on a slow machine; nothing else waits for it. A stored advisor model that OpenCode does not list is shown as unavailable, and no model is preselected for Analyze or Recommend. The list is cached for 60 seconds and shared by simultaneous requests; when the last request that waits for it is cancelled (the page was closed), the `opencode models` process is stopped.
- A chart for which OpenCode reported no value is replaced by the words "no values were reported for this selection"; the panel never draws empty axes. When there is no task at all, the Analytics charts section says so once.
- A provider state is shown in words ("no recent failure", "paused after failures", "being probed"), not as the internal state name.
- With the advisor off, the AI Advisor page is still reachable by its address, but the navigation hides it. It then shows how to turn the advisor on and the existing proposals, which can still be rejected and rolled back.

## Settings and priority

The Settings page writes the user overrides, the same layer as `ai-agent config set`. It shows the source of each value and marks a locked key. When an environment variable wins over a profile or provider choice written by `use`, `provider` or `assign`, the panel shows it. The panel cannot widen provider permissions and cannot switch on a key that a false `AI_STATS` or `AI_WEB_ENABLED` locks off.

The language of the panel is kept in the browser (`localStorage`). The first value is the override `language` when it is not `auto`, otherwise the language of the browser. Language rules for command output: [configuration.md](configuration.md#language).

## Live updates

Open pages follow the data without a reload. The panel serves a Server-Sent Events stream, `GET /api/events`, on the same local server: no WebSocket, no second port, no new dependency.

**What is streamed.** Only the names of the topics that changed and counters. The topics are `agents`, `slots`, `stats`, `outcomes`, `errors`, `fallback`, `settings`, `proposals` and `session`. An event never carries a record, a path, a token or file content; the page asks the existing GET endpoints for the data. The events are `hello` (instance, version, counters, heartbeat), `invalidate` (`seq`, `topics`, `versions`, `at`), `resync`, `shutdown` and a `: ping` comment every 15 seconds. Every event has an `id`; the server keeps the last 200 for `Last-Event-ID`, and answers with `resync` when the id is too old or comes from another run.

**Where the events come from.** The panel cannot subscribe to your OpenCode process. It watches the files that the plugin, the supervisor and the commands already write, and nothing else. A change that is not written to one of these files does not reach the panel.

| File                                                  | Topics                                                                                        |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `.opencode/runtime/slots.json`, `leases.json`         | `slots`                                                                                       |
| `.opencode/runtime/state.json`                        | `agents`, `fallback`                                                                          |
| `.opencode/runtime/session.json`, `task-current.json` | `session`                                                                                     |
| `.opencode/runtime/stats.jsonl`                       | `stats`, and `errors` (and `fallback`) when the new tail holds error, retry or switch records |
| `.opencode/runtime/outcomes.jsonl`                    | `outcomes`                                                                                    |
| `.opencode/runtime/log.jsonl`                         | `fallback`                                                                                    |
| `.opencode/local.json`                                | `settings`, `agents`                                                                          |
| `.opencode/runtime/advisor/proposals/*`               | `proposals`                                                                                   |

For the statistics file the server reads only the newly appended bytes (at most 64 KiB) and only looks for the record kinds; it sends none of the content.

**What each page follows.** Dashboard: `slots`, `agents`, `fallback`, `session`, `stats`, `errors`, `settings`. Agents: `agents`, `settings`, `fallback`, `slots`. Profiles: `agents`, `settings`. Statistics: `stats`, `errors`, `fallback`. Analytics: `stats`, `outcomes`. Sessions and queue: `slots`, `session`, `fallback`. Settings: `settings`. AI Advisor, the proposals list: `proposals`. The map is in `scripts/ai/web/public/live-map.js`.

**What a refresh does.** It changes cells, rows and chart data in place. It does not rebuild the page, the filter bar or a form, so the filters, the period and grouping, the scroll position and the focus stay. On Settings a field that you changed keeps your value and shows "Changed elsewhere to ..." with a button to take the new value; untouched fields, the source and the lock labels update. A select that you are changing on Agents keeps its choice. Charts are redrawn at most once per 5 seconds and only while the tab is visible. The AI Advisor list does not refresh while an apply, reject, rollback or AI run is in progress; it loads once afterwards. A hidden tab refreshes when it becomes visible again. The model list of OpenCode (`/api/opencode`, `/api/advisor/models`) is never loaded because of an event, only by its own cache or by opening the page. Values that depend on time, such as the age of a session, also refresh every 5 seconds on Sessions and queue.

**The indicator.** The header shows the state in words and the time of the last data update, in local time, in English or Ukrainian:

| State        | Meaning                                                                                        |
| ------------ | ---------------------------------------------------------------------------------------------- |
| Connecting   | The stream is being opened.                                                                    |
| Live         | The stream is open; changes appear as they happen.                                             |
| Reconnecting | The stream was lost or the server does not answer; the page retries.                           |
| Polling      | The stream is unavailable but the server answers; the page asks `GET /api/changes` every 10 s. |
| Offline      | The browser is offline, or the panel announced that it stops (`shutdown`).                     |

**Reconnect and fallback.** After a lost connection the page retries after 1, 2, 5, 10 and then 30 seconds, with a random spread of 20 percent. It sends `Last-Event-ID`, and on the new `hello` compares the counters of every topic with the ones it knew and refreshes only the topics that changed; another instance (the panel was restarted) refreshes everything. After 3 failed attempts, or when the browser or a proxy does not deliver the body as a stream, the page polls `GET /api/changes` and refreshes the topics whose counter changed, while the stream is still retried in the background. If the panel was restarted, its token changed: the page reads the new token from the `index.html` that the panel serves and continues without a reload. A tab that has been hidden for more than 60 seconds closes the stream and opens it again when it is shown. A stream without any data (not even a heartbeat) for 45 seconds is closed and reopened. The connection is closed when the page is closed (`pagehide`).

**Limits.** At most 8 streams are open at once; the ninth gets `429`. Events of one topic are at least 500 ms apart and the topics of one moment are merged into one event. The server watches the folders with `fs.watch`, waits 200 ms for a burst of writes, and also compares the size and the time of the files every 5 seconds, because `fs.watch` is not reliable on every system (WSL, network drives) and misses some atomic renames. The watchers start with the first page and stop 30 seconds after the last one is closed; closing the panel (`web stop`) sends `shutdown`, ends the streams and releases the watchers and the timers. An event never starts an AI request or an `opencode` process.

**Protection.** The stream needs the same checks as the other requests and more: the header `X-AAM-Token` with the token of the run, the `Host` check, the `Sec-Fetch-Site` rule and the `Origin` check. A request without the token, with a wrong token, with a foreign `Host`, from another site, or with a `token` in the query string answers `403` and opens no stream. The token is never accepted in the URL: an address is written to the history, to logs and to the `Referer` of other requests, and a header is not. `EventSource` cannot set a header, so the page reads the stream with `fetch`.

## Connection indicator

The header has one control next to the language switch: an icon, the state in words, the latency of the local server and, on a wide screen, the time of the last data update. The icon differs by shape as well as by colour, so colour is never the only signal. On a narrow screen the word is kept for screen readers and the control shows the icon and the latency.

| Icon                    | State        | Colour | Meaning                                                                                |
| ----------------------- | ------------ | ------ | -------------------------------------------------------------------------------------- |
| Solid disc              | Live         | green  | The SSE stream is open.                                                                |
| Open ring               | Connecting   | yellow | The stream is being opened.                                                            |
| Dashed ring             | Reconnecting | yellow | The stream was lost or the server does not answer; the page retries.                   |
| Ring with a dot         | Polling      | yellow | The stream is unavailable but the server answers; `GET /api/changes` every 10 seconds. |
| Ring with a cross       | Offline      | red    | The browser is offline, or the panel announced that it stops.                          |
| Dotted ring with a dash | Unknown      | grey   | Before the first result, right after the page opens.                                   |

**Latency** is the round trip, in milliseconds, of a light local request to `GET /api/health` (no token, no file read, no process), measured with `performance.now()` around the request. It is measured once when the stream connects, then at most every 30 seconds while the tab is visible (on the timer that already watches the stream, no new timer), and once when the popover opens if the last value is older than 5 seconds. In the Polling state the time of the `/api/changes` request itself is used and no extra request is made. Only one such request is in flight at a time, and there is only one SSE connection. The value is never derived from the heartbeat or from the arrival time of events. It shows "-" when it is unknown or when the request failed, and a failed or successful health request never changes the connection state.

**Popover.** Hover, focus or click on the control opens one small popover (click pins it; Escape, a click outside or leaving the control closes it). It shows the connection state, the transport (SSE, Polling or "-"), the latency, the time of the last heartbeat (the `: ping` comment or any event), the time of the last successful data refresh and the AI Agent Manager version.

**What it does not mean.** It shows the state of the local panel server only. It does not show whether Claude, GPT or any other provider is available; the provider state is on the Dashboard.

**Sleep and wake.** The timers that watch the stream and the polling notice a gap: a tick that arrives later than 2.5 times its interval. The events `online` and `pageshow` (a page restored from the back/forward cache) and a tab shown again after more than 40 seconds without any data do the same: the stale stream is aborted, a new one is opened, the counters of the topics are compared (only what changed is refreshed) and the latency is measured again. A restarted panel (new instance and token) is taken up without a reload. This was tested with a fake clock and with a clock jump in a real browser; a real suspend of the computer was not tested.

The logo (a coordinator node and four sub-agent nodes, blue and green) is `scripts/ai/web/public/favicon.svg`, with `favicon.ico` (16, 32 and 48 px, made by `node scripts/make-favicon.mjs` without a dependency). The same artwork is `docs/assets/logo.svg` for the README files and is shown in the header. Both favicon files are served without a token.

## Threat model

The panel is a single-user local tool. The token and the checks of the `Host` and `Origin` headers protect against other web pages that your browser opens and against DNS rebinding. They do not protect against another operating-system account on the same computer: the token is embedded in the page that the panel serves on the loopback address, so a local user who can reach that address can read it and write settings. Use the panel only on a computer whose accounts you trust, and do not forward its port.

Starting is guarded by the lock `.opencode/runtime/web.start.lock`: two `web start` commands at the same time start one panel, and the second one reuses it (or reports that a start is busy). `.opencode/runtime/web.json` is trusted only when its `host` is a loopback address and its `url` matches the host and the port of the file; otherwise it is treated as stale and removed, and nothing is sent to the address in it.

## Security rules

- It binds only to a loopback host (`127.0.0.0/8`, `::1`, `localhost`) and refuses anything else at start.
- It rejects a request whose `Host` header is not the bound loopback address and port (DNS rebinding).
- It rejects an API request that the browser marks as coming from another site: `Sec-Fetch-Site: cross-site`, or `same-site` without an `Origin` equal to the panel origin, with status 403 (`request from another site`). A request without the header (a command line client) and `same-origin` or `none` pass these checks; the token is still required for every `POST`.
- Every `POST` needs the header `X-AAM-Token` equal to the token of the run, an `Origin` (when sent) equal to the panel origin and `Content-Type: application/json`. The token is embedded in the served `index.html` only. No CORS headers are sent.
- The body limit is 64 KiB. Only JSON is accepted. No endpoint accepts a file path, a command or a URL. The settings keys are a fixed list.
- No endpoint returns environment values, API keys, authorization files, prompts or file contents. Data about providers and models is limited to identifiers.
- `stats clear` and `slots clear` need the body field `confirm: "yes"`; the interface asks twice.
- No telemetry and no outbound request, except to the local OpenCode CLI that the manager already uses. The AI Advisor calls a model through that CLI only when you click, and only with the aggregated payload of [advisor.md](advisor.md).
- Applying and rolling back an advisor proposal need `confirm: "yes"` in the body as well, and the interface asks first.
- The live stream `GET /api/events` is read-only and needs the header `X-AAM-Token` as well; a token in the URL is refused with 403 (see [Live updates](#live-updates)).

More: [security.md](security.md).

## API

All answers are JSON, with the prefix `/api`.

| Method | Path                                                                                                                                                                                                                                                                                     |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `health`, `features`, `changes`, `overview`, `opencode`, `agents`, `profiles`, `stats`, `stats/export`, `slots`, `settings`, `analytics`, `advisor/status`, `advisor/models`, `advisor/recommendations`, `advisor/proposals`, `advisor/proposals/<id>`, `advisor/proposals/<id>/preview` |
| POST   | `agents/assign`, `profiles/use`, `providers/set`, `settings/set`, `settings/reset`, `stats/clear`, `slots/clear`, `advisor/simulate`, `advisor/run`, `advisor/propose`, `advisor/proposals/<id>/apply`, `advisor/proposals/<id>/reject`, `advisor/proposals/<id>/rollback`, `shutdown`   |

`GET /api/events` is the live stream ([Live updates](#live-updates)); it is not a JSON endpoint. `GET /api/changes` answers `{ ok, instance, seq, topics: { <topic>: <counter> }, at }`, built from the counters of the stream hub or from a size and time comparison of the files; it reads no data file and starts no process. Like the other GET endpoints it needs no token, because it returns only counters and the instance id: no record, path, setting or secret.

A value that is not available is returned as `{ "available": false, "reason": "..." }` and shown as such. The panel has no sample data.

### Errors of the advisor page

A refused advisor request answers `{ "ok": false, "error": "...", "code": "..." }` with a status that depends on the code (the codes are those of [advisor.md](advisor.md)):

| Status | Codes                                                                                                                                                                     |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 403    | `advisor-unsafe` (the tool-less check failed or the run produced a tool event; nothing is applied), `disabled`, `locked`, `stats-disabled`                                |
| 503    | `environment-unavailable` (`opencode debug config` or the model list could not be read; retry)                                                                            |
| 422    | `config-too-large` (the inline configuration is over about 24 KB), `validation-failed`, unsupported or invalid proposal fields, `invalid-answer`, `model-unavailable`     |
| 409    | `env-override` (`AI_ROLE_OVERRIDES` is set), `active-agents`, `already-applied`, `stale-proposal`, `role-changed`, and `advisor_busy` (another Analyze or Recommend runs) |
| 500    | `apply-failed` (the backup was restored)                                                                                                                                  |
| 404    | `not-found` (no such proposal)                                                                                                                                            |
| 400    | a missing confirmation (`confirm: "yes"`), an invalid proposal id, an invalid body, and every code not listed above (for example `model-failed`, `timeout`, `aborted`)    |

Only one Analyze or Recommend runs at a time. The status follows the code in `scripts/ai/lib/web/respond.mjs` (`statusForCode`); it was read from the code, not exercised for every code.

## Files

The code is in `scripts/ai/lib/web/{server,api,events,ports,runtime,open}.mjs` and `scripts/ai/lib/cli/web.mjs`. The static files are in `scripts/ai/web/public/`: `index.html`, `favicon.svg`, `favicon.ico`, `app.js`, `events.js`, `live.js`, `live-map.js`, `morph.js`, `styles.css`, `i18n/en.json`, `i18n/uk.json` and `vendor/chart.umd.js` with its licence (Chart.js, see `vendor/THIRD-PARTY.md`). See [license.md](license.md) for the licence of the vendored chart library.

## Troubleshooting

- `web start` exits with code 2 and tells you to enable the panel: set `web.enabled` as above.
- The panel is on another port than `web.port`: the port was busy and `web.autoPort` is true. `web status` prints the real address.
- No free port is found: `web.port` and the next 20 ports are busy, or `web.autoPort` is false. Set another `web.port` or `0`.
- The panel refuses to start: `web.host` is not a loopback address.
- A stale `web.json` after a crash: `web start` removes it when the process is dead.
- More cases: [troubleshooting.md](troubleshooting.md).
