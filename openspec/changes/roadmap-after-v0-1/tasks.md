## 1. Platforms and OpenCode generations

- [ ] 1.1 (was 6.2 and 10.1) **[P1 · research · dep: none]** Run the manager natively on Linux and on macOS (Node on the host, OpenCode without the WSL wrapper). Status: not run; only Windows with OpenCode in WSL Debian was verified. Acceptance: `ai-agent doctor`, `npm test` and one supervised run against the mock provider pass on each platform; results recorded.
- [ ] 1.2 (was 10.6) **[P1 · ops · dep: none]** Observe the plugin in a real interactive TUI session and measure whether a model switch in flight is possible. Status: not run. Acceptance: recorded result; documentation adjusted.
- [ ] 1.3 (was 10.5) **[P1 · ops · dep: none]** Adapter for the next generation of the OpenCode API (the desktop application already ships a 2.x server whose routes differ from the 1.x routes used by `scripts/ai/lib/adapter/v1.mjs`). Acceptance: a new adapter file with its own tests and one real run; OpenCode is never upgraded or downgraded by the manager.

## 2. Reliability

- [ ] 2.1 (new) **[P2 · design · dep: none]** Global limit of active agents for several coordinators. Status: coordinators started by the user are always admitted, so several coordinators can exceed `AI_MAX_AGENTS`. Acceptance: a design note and a test with two OpenCode processes in one project.
- [ ] 2.2 (new) **[P2 · dev · dep: none]** Detect and report shell commands started by OpenCode that outlive their session (observed: two PowerShell children kept one CPU core busy for almost four hours after the subagent had finished). Acceptance: a read-only diagnostic command lists orphaned processes with their parent, age and CPU; it never kills anything without confirmation.
- [ ] 2.3 (new) **[P3 · dev · dep: none]** `status` and `doctor` ignore per-task provider exclusions and `--escalate`, because the exclusions live only in memory of the supervisor. Acceptance: both commands show them for a running supervised task.
- [ ] 2.4 (new) **[P3 · dev · dep: none]** Slot queue is first-in-first-out per waiter, but two slots released at the same instant can admit the second ticket first. Acceptance: a deterministic test and a fix.
- [ ] 2.5 (new) **[P3 · dev · dep: none]** Entries of a process on another operating system (Windows and WSL share the files) are removed by age only (four hours). Acceptance: a heartbeat-based rule shorter than the age limit.
- [x] 2.6 (new) **[P3 · dev · dep: none]** Show the installed version and the lock file state in `ai-agent doctor`. Acceptance: `doctor` prints them and warns about locally modified managed files. Done in v0.2.0 (change `release-v0-2-0`, `doctor` lines for version, lock, git mode, submodule and modified files).

## 3. Features not started

- [x] 3.1 (was 10.2) **[P3 · design · dep: none]** Optional web panel, off by default, reading the same state files. ENV stays the default source of settings and the panel stores separate user overrides. Acceptance: a design note; no panel in this repository until then. Done in v0.2.0: design in `release-v0-2-0/design.md`, panel in `scripts/ai/lib/web` and `scripts/ai/web`. One panel serves one project; a central panel for several projects is not planned.
- [x] 3.2 (was 10.3) **[P3 · design · dep: none]** Extended statistics beyond the minimal set of v0.1.0. Acceptance: a design note; nothing invented, no cost accounting. Done in v0.2.0: dedupe, filters, export, explicit task outcomes, analytics with a minimum sample, recommendations and a simulator (design sections 3 and 9-11).
- [ ] 3.3 (new) **[P3 · design · dep: #1.3]** Automatic adaptive routing of roles to models from observed outcomes. Acceptance: a design note with the data it needs and the risks. Status: v0.2.0 ships only recommendations and the AI Advisor, where every change is a proposal that the user previews, confirms, applies and can roll back; automatic routing without the user stays not planned.
- [ ] 3.4 (new) **[P3 · design · dep: none]** Optional libraries for saving tokens. Acceptance: a design note; no library in the engine.

## 4. Repository

- [x] 4.1 (new) **[P1 · owner · dep: none]** The owner chooses a licence for the code and a copyright holder; until then no LICENSE file exists. Acceptance: LICENSE added and `package.json` updated by the owner's decision. Done in v0.2.3: the owner confirmed MIT on 2026-12-18; `LICENSE` (copyright holder anatoliWeb), `package.json`, both README files and `docs/license.md` (third-party licences of all 88 packages checked: permissive only).
- [ ] 4.2 (new) **[P2 · ops · dep: none]** Continuous integration for the repository (unit tests, lint, format, OpenSpec validation). Acceptance: a workflow that runs the same commands as `npm test`, `npx eslint .`, `npx prettier --check .` and `openspec validate --all --strict`.
- [ ] 4.3 (new) **[P3 · ops · dep: #1.1]** Re-check the install procedure on a project that is not the one the manager was built in, on Linux and macOS. Acceptance: recorded result for both systems.
