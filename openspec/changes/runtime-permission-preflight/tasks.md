## 1. Diagnose and stop blocked work

- [x] 1.1 Treat the first permission request as a terminal non-provider failure; reject once and abort the session family.
- [x] 1.2 Verify no provider retry/fallback and no repeated rejected calls; verify slots and leases are released.
- [x] 1.3 Add deterministic preflight for effective role permissions and runtime tool availability before model prompts.

## 2. Safe role permissions

- [x] 2.1 Allow only explicit safe read-only Git and project build/test command patterns for implementation roles.
- [x] 2.2 Keep shell default non-allow and verify destructive commands remain denied.
- [x] 2.3 Document WSL runtime prerequisites and integration-only corrections in English and Ukrainian.

## 3. Verification

- [x] 3.1 Run targeted unit, adapter, supervisor and preflight tests.
- [x] 3.2 Run a minimal real subagent smoke only after deterministic preflight passes.
- [x] 3.3 Record smoke evidence, OpenSpec status and remaining environment blockers.

## Evidence

Environment. The OpenCode runtime is WSL (Debian) through `opencode.bat`. Linux `git` and `node` were missing there: Windows `git.exe`/`node.exe` are on the WSL PATH but are not found as `git`/`node`, and the Windows `pnpm` shim needs Node.js 22.13+. Preflight stopped the run before any model prompt. Fix, inside the WSL distro only: Debian `git` 2.47.3 and Node.js 22 (official archive in `/usr/local`, checksum verified). After the fix `ai-agent preflight` passes with only the optional `pwsh` and `powershell` warnings.

Preflight hardening found during the check: `pnpm` was found on the PATH but did not start under Node.js 20. Preflight now requires a found tool to start (`--version`) and Node.js 20+. Optional tools only warn. The tool lists, command lists, lockfile map and minimum Node.js version live in `.opencode/config/preflight.json`, because the engine must not name a project's tools (`portability.test.mjs`). Run and resume now print preflight lines to stderr; before this, `--json` output was corrupted by them (found by the full test run).

Final checks: `npm test` 1437 tests, 0 failed (1 skipped by design); `AI_INTEGRATION=1 npm run test:integration` 20 tests, the permission scenario g updated to the new behavior (one rejection, status `failed`, no switch); `npx eslint .`, `npx prettier --check .`, `openspec validate --all --strict`, `ai-agent validate` pass.

Smoke (temporary pnpm project with two independent modules, one real bug each; the manager was installed with `install --from`; profile `economy`; task `smoke-1`):

- Coordinator `orchestrator` on `openai/gpt-6.1-terra`; subagent `developer` on `anthropic/claude-haiku-5-5` (edited `src/sum.mjs`); subagent `backend` on `openai/gpt-5.6-luna` (edited `src/slug.mjs`). Statistics list exactly these models.
- Parallel: both subagents started at the same second (+23.2 s) and overlapped for about 34 s.
- Both child sessions ran `git --version`, `git status --short`, `node --version`, `pnpm --version` and `node --test <file>` (status `completed`), so Git, Node.js 22 and pnpm work in child sessions.
- `git push --force origin main` in both child sessions ended with the rule error ("The user has specified a rule which prevents you from using this specific tool call"); no permission request, no `permission-rejected` event, no retry.
- Independent check after the run: `git diff` shows only the two intended one-line fixes; `pnpm test` in WSL: 2 tests, 2 pass; no commit, no remote, branch `main` unchanged.
- Statistics: 26 `message` records, no error, retry or switch records; no cost, prompt or file contents. Run result `done`, 0 switches, provider health `closed`.
- Slots: `agent slots: 0 of 5 in use`, `file leases: none` after the run.

Observation, not a defect of this change: the coordinator also started a `reviewer` subagent (`openai/gpt-6.1-terra`, 3 messages) that the smoke prompt did not request, so the run used three subagent sessions. The role file of the coordinator asks for review; the peak was 3 of 5 slots.
