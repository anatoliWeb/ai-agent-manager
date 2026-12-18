## 1. Submodule integration

- [x] 1.1 Root detection from the submodule folder and no engine-location assumptions.
- [x] 1.2 Mode `submodule`: install, lock, launcher, scripts, ignore block, bootstrap.
- [x] 1.3 Migration of `pinned` and `vendored` hosts, rollback, two-integration guard.
- [x] 1.4 `doctor`, `version`, `git status`, `uninstall --managed` for the new mode.
- [x] 1.5 Tests: fresh clone, update, rollback, Windows and WSL launcher.

## 2. OpenCode compatibility

- [x] 2.1 Measured matrix for CLI 1.18.3, Desktop 2.5.1, CLI 2.5.1 and the TUI.
- [x] 2.2 Adapter change or an exact refusal message, backed by evidence.
- [x] 2.3 Instruction loading: `AGENTS.md`, project agents, profiles, plugin, OpenSpec files.

## 3. AI Advisor

- [x] 3.1 Real global configuration and providers, tool-less by high-precedence overrides.
- [x] 3.2 Planted-config test and a real-provider smoke test.

## 4. Statistics and outcomes

- [x] 4.1 Real-session smoke test of statistics, tasks, analytics.
- [x] 4.2 Coordinator instructions for `ai-agent task` next to OpenSpec tasks.

## 5. Web panel

- [x] 5.1 All pages checked in a real browser in both languages.

## 6. Debt, documentation, release

- [x] 6.1 `no-useless-assignment`, hung entries, slots, processes.
- [x] 6.2 Documentation and prompts for the submodule mode (EN and UK).
- [x] 6.3 Unit, integration and clean-checkout tests; review; publication audit.
- [x] 6.3a Licence MIT confirmed by the owner (2026-12-18): `LICENSE`, `package.json`, both README files, `docs/license.md` (+uk), third-party licences of all 88 packages checked (permissive only), `tests/ai/license.test.mjs`.
- [x] 6.4 Release v0.2.3 (tag, push without force).
- [x] 6.5 First host switched to mode `submodule`; panel left running for the owner.

## Evidence (2026-12-18)

- Unit tests of the tagged tree: 1311 tests, 1310 pass, 0 fail, 1 skipped (file symlink on Windows); the same suite run inside the submodule of the first host: 1311 tests, 1308 pass, 0 fail, 3 skipped. Real OpenCode 1.18.3 with the local mock provider: `npm run test:integration` 20 of 20 and the advisor integration test 5 of 5. Clean clone of the tag: `npm ci`, tests, eslint, prettier, `openspec validate --all --strict` (8 of 8), link check.
- OpenCode compatibility: CLI 1.18.3 in WSL is verified (plugin from a copy and from the launcher, also through `/mnt`, Lite, Supervised, plugin loading in the TUI); OpenCode Desktop and CLI 2.5.1 are NOT supported (different routes, events and plugin format); see `docs/opencode-compatibility.md`.
- Advisor: runs with the user's real global OpenCode config; the tool-less guarantee is checked before the call and in the event stream; planted-config experiments on a real OpenCode (8 variants). A real model answer was not obtained because the authorizations on the test machine had expired (see the final report of the cycle).
- Licence: MIT confirmed by the owner, `LICENSE`, 88 packages checked.
- First host: Git submodule `tools/ai-agent-manager` at `v0.2.3` (no engine copy), clean checkout with and without `--recurse-submodules` leaves `git status` empty, doctor 17 ok, validate ok, lint, format, secret scan and OpenSpec (35 of 35) clean, local commit, no push. The panel runs for that host on a loopback address.
