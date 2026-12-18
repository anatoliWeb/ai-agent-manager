## 1. Settings and localization core

- [x] 1.1 Settings layers with user overrides, locks and sources (`context.mjs`, `overrides.mjs`, `config-store.mjs`, `ai-agent config`). Evidence: `tests/ai/settings-layers.test.mjs`.
- [x] 1.2 i18n core and catalogs `en`/`uk` with a parity test. Evidence: `tests/ai/i18n.test.mjs`.
- [x] 1.3 Existing command line messages (help, status, doctor, run, slots, install, stats) go through the catalogs. Evidence: tests in both languages.

## 2. Statistics

- [x] 2.1 On by default, `AI_STATS=0` switches off, no new record and no analysis when off.
- [x] 2.2 Dedupe by record id across events and processes.
- [x] 2.3 Filters by period, project, agent, model, provider, session and task; `stats export`.
- [x] 2.4 Fields come from real OpenCode metadata (one real-OpenCode run against the mock provider recorded).

## 3. Web panel

- [x] 3.1 Server, API, security checks, token, Host and Origin checks.
- [x] 3.2 `web start|stop|status|open`, single instance, automatic free port, health check, safe stop, two projects.
- [x] 3.3 Pages Dashboard, Agents, Profiles, Statistics, Sessions and Queue, Settings; English and Ukrainian.
- [x] 3.4 Smoke test of the real panel and of the pages in a browser.

## 4. Host integration

- [x] 4.1 Lock `gitMode`, pinned ignore block, `ai:prepare` script, v0.1.0 hosts stay `vendored`.
- [x] 4.2 `.opencode/ai-agent-bootstrap.mjs` with commit, tag and checksum verification.
- [x] 4.3 `ai-agent git status` and `ai-agent git untrack`.
- [x] 4.4 Clean checkout test, update from v0.1.0, rollback, preservation of project-owned files.
- [x] 4.5 `doctor` shows version, lock state and mode (roadmap 2.6).

## 4a. Analytics and advisor

- [x] 4a.1 Outcome ledger and `ai-agent task`; no hidden writes when statistics are off.
- [x] 4a.2 `analytics()` with success rate, tokens and time per task; "not enough data" status.
- [x] 4a.3 Deterministic recommendations and savings simulator.
- [x] 4a.4 Analytics page with charts and filters in the panel.
- [x] 4a.5 AI Advisor core: privacy payload, model selection through OpenCode, mock-tested.
- [x] 4a.6 Proposals: preview, apply with backup and validation, reject, rollback.
- [x] 4a.7 AI Advisor page and API; opt-in settings `analytics.enabled`, `advisor.enabled`, `advisor.model`.

## 5. Documentation

- [x] 5.1 README.md and README.uk.md with a language switch, links to the install prompts.
- [x] 5.2 English documentation and Ukrainian twins for every file.
- [x] 5.3 `prompts/{INSTALL,UPDATE,REMOVE}.{en,uk}.md` and the Quick Start sections of both READMEs.
- [x] 5.3a Submodule method: lock field `submodule`, bootstrap init and verification, `uninstall --managed`.
- [x] 5.3b Install, update and remove scenarios tested on a clean test project (submodule and `--from` clone).
- [x] 5.4 CHANGELOG (both languages) and `.env.example`.
- [x] 5.5 Licence recommendation (no LICENSE file without the owner's decision).

## 6. Release

- [x] 6.1 Unit tests, lint, format check, `openspec validate --all --strict`, secret scan, independent review, publication audit.
- [x] 6.2 Version 0.2.0, commits, annotated tag `v0.2.0`, push of `main` and the tag without force.
- [x] 6.3 First host updated from the pinned tag, bootstrap and panel verified, local commit, no push.

## Evidence (2026-12-18)

- Unit tests: 1076 tests, 1075 pass, 0 fail, 1 skipped (a file symlink needs privileges on Windows).
- Real OpenCode 1.18.3 with the local mock provider: `npm run test:integration` with `AI_INTEGRATION=1`, 20 of 20; the advisor integration test 2 of 2.
- Clean-project scenarios run by an independent QA pass (submodule install, new machine, plain clone, update 0.2.0 to 0.2.1 with rollback, update from v0.1.0, removal, panel with a busy port, Ukrainian output): all passed; the defects found were fixed or documented.
- Independent review and security audit: no critical or high finding; the major and medium items were fixed (CRLF checksums, concurrent `web start`, panel left running after a failed runtime write, advisor child isolation) or documented (single-user token model).
- Publication: `v0.2.0` (566c66c) was published after a clean-clone audit (1076 unit tests, lint, format, OpenSpec, links). Updating the first host showed that two tests installed with `--with-tests` assumed files of the manager repository, so `v0.2.1` (c7af405) fixed them; a clean checkout of that host then showed that the bootstrap dropped `--with-tests`, so `v0.2.2` (bfcbff1) fixed it and added the empty-`git status` assertion to every clean-checkout test. Tags are never moved; `v0.2.2` is the recommended release.
- First host: updated from the pinned tag `v0.2.2`, converted to `pinned` mode (60 files no longer tracked; 25 manager-related files remain tracked), clean checkout plus bootstrap leaves `git status` empty, doctor 16 ok, validate ok, 1066 of 1068 host tests pass (2 skipped), lint, format, secret scan and OpenSpec validation clean, panel started on the configured port and stopped, local commit without a push.
