## 1. Submodule integration

- [ ] 1.1 Root detection from the submodule folder and no engine-location assumptions.
- [ ] 1.2 Mode `submodule`: install, lock, launcher, scripts, ignore block, bootstrap.
- [ ] 1.3 Migration of `pinned` and `vendored` hosts, rollback, two-integration guard.
- [ ] 1.4 `doctor`, `version`, `git status`, `uninstall --managed` for the new mode.
- [ ] 1.5 Tests: fresh clone, update, rollback, Windows and WSL launcher.

## 2. OpenCode compatibility

- [ ] 2.1 Measured matrix for CLI 1.18.3, Desktop 2.5.1, CLI 2.5.1 and the TUI.
- [ ] 2.2 Adapter change or an exact refusal message, backed by evidence.
- [ ] 2.3 Instruction loading: `AGENTS.md`, project agents, profiles, plugin, OpenSpec files.

## 3. AI Advisor

- [ ] 3.1 Real global configuration and providers, tool-less by high-precedence overrides.
- [ ] 3.2 Planted-config test and a real-provider smoke test.

## 4. Statistics and outcomes

- [ ] 4.1 Real-session smoke test of statistics, tasks, analytics.
- [ ] 4.2 Coordinator instructions for `ai-agent task` next to OpenSpec tasks.

## 5. Web panel

- [ ] 5.1 All pages checked in a real browser in both languages.

## 6. Debt, documentation, release

- [ ] 6.1 `no-useless-assignment`, hung entries, slots, processes.
- [ ] 6.2 Documentation and prompts for the submodule mode (EN and UK).
- [ ] 6.3 Unit, integration and clean-checkout tests; review; publication audit.
- [x] 6.3a Licence MIT confirmed by the owner (2026-12-18): `LICENSE`, `package.json`, both README files, `docs/license.md` (+uk), third-party licences of all 88 packages checked (permissive only), `tests/ai/license.test.mjs`.
- [ ] 6.4 Release v0.2.3 (tag, push without force).
- [ ] 6.5 First host switched to mode `submodule`; panel left running for the owner.
