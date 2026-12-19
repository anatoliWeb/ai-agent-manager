# Installation

Українська: [uk/installation.md](uk/installation.md)

> Purpose: prepare a new computer, connect the manager to another project, update it and roll back.

Overview: [../README.md](../README.md). Commands: [commands.md](commands.md).

## Requirements

| Item     | Version / note                                                            |
| -------- | ------------------------------------------------------------------------- |
| Node.js  | 20 or newer (`doctor` warns about an older one)                           |
| Git      | any recent version; `doctor` checks file ignoring with `git check-ignore` |
| OpenCode | 1.x; tested with 1.18.3                                                   |
| npm      | not required: `node scripts/ai/ai-agent.mjs` works without it             |

The tools are needed in the runtime that executes OpenCode, which is not always the shell you type in. Under WSL it is the Linux distribution:

- Git, Node.js 20 or newer and Bash must be installed there. Windows `git.exe` and `node.exe` on the WSL `PATH` do not count: they are not found as `git` and `node`.
- The package manager that the project lockfile selects (`pnpm-lock.yaml` selects pnpm, `package-lock.json` selects npm) must start there. Current pnpm needs Node.js 22.13 or newer; with an older Node.js it is found on the `PATH` but does not run. Preflight reports it.
- PowerShell (`pwsh`, `powershell`) is optional. A missing optional tool is only a warning.
- Child sessions of the agents start in the same runtime, so these tools are what they run.

`ai-agent preflight` checks all of this without a model request, and a supervised `run` or `resume` runs it first. Install steps for a distribution: [troubleshooting.md](troubleshooting.md).

OpenCode 1.x is the only supported generation. A new generation needs a new adapter. The manager has no runtime dependencies and needs no `npm install` (it is needed only for the linter and formatter of this repository).

## New computer

### Windows through WSL

OpenCode can run inside WSL. A wrapper `opencode.bat` (or `.cmd`) on `PATH` that contains

```bat
wsl -d Debian opencode
```

is detected by the manager: `where.exe opencode` finds the `.bat`, the text is searched for a call `wsl ... opencode`, and later calls go as `wsl.exe -d Debian --cd <directory> -e opencode <arguments>`. This passes arguments unchanged (verified: `.bat` distorts arguments, a direct `wsl.exe --cd ... -e` does not; see [verification.md](uk/verification.md), Ukrainian).

An explicit setting, when the autodetection does not fit (`.opencode/local.json`, not committed):

```json
{
  "openCode": { "bin": "wsl", "wslDistro": "Debian" }
}
```

Or with environment variables for one session: `AI_OPENCODE_BIN=wsl` and `AI_OPENCODE_WSL_DISTRO=Debian`.

### Linux

`opencode` must be on `PATH` (`command -v opencode`). Otherwise set `AI_OPENCODE_BIN` or `openCode.bin` in `local.json`.

### Steps

Run from the repository that holds the manager:

```powershell
git clone https://github.com/anatoliWeb/ai-agent-manager.git
cd ai-agent-manager
opencode --version
opencode providers login openai
opencode providers login anthropic
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs use hybrid
node scripts/ai/ai-agent.mjs run
```

1. The first OpenCode start in a directory with `.opencode/` takes about 70-150 s, once per clone: OpenCode itself installs the plugin package `@opencode-ai/plugin` into `.opencode/` (`node_modules`, `package.json`, `package-lock.json`, `.gitignore`). It was observed on `/mnt` through WSL; do not put the repository there. The manager does not cause this delay and downloads nothing itself; all these files are ignored by Git. A supervised run waits for the server up to `openCode.startupSeconds` (240 s).
2. Log in with your own accounts for each provider. Log in only to the providers you use. Do not copy credential files between computers and do not put them into the repository.
3. `doctor` checks Node, the standard version, the registry, the OpenCode version, connected providers, the presence of the registry models in `opencode models`, the plugin, the overlay and Git ignoring.
4. `use hybrid` writes `profile` to `.opencode/local.json` and creates the overlay.
5. `run` in `lite` mode (the default) opens the normal interactive OpenCode without extra processes. To switch on automatic fallback and `resume`, set the `supervised` mode with `AI_AGENT_MODE=supervised` (or `"mode": "supervised"` in `.opencode/local.json`) or with the flag `--supervised`; then `node scripts/ai/ai-agent.mjs run -- "<prompt>"` starts the supervisor. The supervisor starts its own `opencode serve` on `127.0.0.1` for the run only ([architecture.md](architecture.md)); there are no new ports, services, Docker or dependencies.

## install and uninstall

`ai-agent install` is a repeatable command: it creates only what is missing and prints what it skipped.

```powershell
node scripts/ai/ai-agent.mjs install
```

What it does:

| Action                                                                                        | Result                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Directory `.opencode/runtime/`                                                                | created if missing                                                                                                                                                                                                                                                     |
| Block in `.gitignore` between `# >>> ai-agent-manager (managed)` and `# <<< ai-agent-manager` | created or updated; a block with a start but no end is skipped                                                                                                                                                                                                         |
| Script `ai-agent` in `package.json`                                                           | added if missing                                                                                                                                                                                                                                                       |
| OpenCode version                                                                              | checked; another major version blocks the configuration write (exit 2), `--force` bypasses it                                                                                                                                                                          |
| `.opencode/opencode.jsonc` and `opencode.jsonc`                                               | generated (the root file is written only by `install` and `apply`); a foreign `opencode.jsonc` without the marker in the first line is not overwritten and the command prints how to merge by hand; a foreign `.opencode/opencode.jsonc` stops `install` with an error |

The output consists of lines `created|updated|unchanged|skipped: <target>` and ends with `effective profile: ...` and `installed: nothing changed` or `installed: done`. A second run changes nothing.

Removal:

```powershell
node scripts/ai/ai-agent.mjs uninstall --yes
```

The generated files (the root `opencode.jsonc` and `.opencode/opencode.jsonc`) contain `enabled_providers`, which also hides providers outside the profile (`opencode`, `openrouter`, `ollama` and others) from the plain `opencode` in this repository. `uninstall --yes` or deleting these files lifts the limit. The manager sets neither `default_agent` nor a global `model`, so the plain `opencode` keeps its own default agent and model.

Without `--yes` the command only prints what it would remove and ends with exit code 2. With `--yes` it removes: the overlay and the root `opencode.jsonc` (only with the marker in the first line), the known state files (`state.json`, `session.json`, `log.jsonl`, `log.jsonl.1`, `opencode-version.json`, `state.lock`, `state.lock.session`) and the `.opencode/runtime/` directory only if it is empty. The managed `.gitignore` block is removed only when no `.opencode/local.json` and no foreign files in `runtime/` are left; otherwise the block is kept and the command says so. Registries, roles, profiles, scripts and `.opencode/local.json` stay.

## Connect to another project

The main route is a short prompt for an AI coding agent. It points the agent at the full instructions on the `main` branch:

```text
Install AI Agent Manager into this project. Follow the instructions at https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/INSTALL.en.md
```

The instruction files are [../prompts/INSTALL.en.md](../prompts/INSTALL.en.md), [../prompts/UPDATE.en.md](../prompts/UPDATE.en.md) and [../prompts/REMOVE.en.md](../prompts/REMOVE.en.md) (Ukrainian twins: `INSTALL.uk.md`, `UPDATE.uk.md`, `REMOVE.uk.md`). They do not depend on a project name, an operating system or absolute paths. The agent checks that the instructions come from the official repository, shows a plan and waits for your go-ahead, finds the newest stable tag, verifies it (an annotated tag `vMAJOR.MINOR.PATCH` that is reachable from `origin/main`, whose `scripts/ai/manifest.json` version equals the tag), shows you its commit, makes a dry run, installs, checks the providers and models that really exist and proposes a profile. The instructions are read from `main`, which can change between releases; the manager code is never taken from `main`, only from the verified tag.

### Method: Git submodule (recommended)

The manager repository is added to the host as a submodule at a stable tag, and the installer runs from that folder. Default path: `tools/ai-agent-manager`; choose another one if you want. The host commits `.gitmodules` and the submodule pointer, which pin the exact commit, together with the lock file, the bootstrap, a one-line plugin launcher and its own agents, settings and profiles. The mode is `submodule`: the host keeps **no copy** of `scripts/ai` or `tests/ai`; the engine runs from the submodule and the manager tests run inside it.

```powershell
git submodule add https://github.com/anatoliWeb/ai-agent-manager.git tools/ai-agent-manager
git -C tools/ai-agent-manager fetch --tags origin main
git -C tools/ai-agent-manager cat-file -t v0.2.0
git -C tools/ai-agent-manager rev-list -n 1 v0.2.0
git -C tools/ai-agent-manager merge-base --is-ancestor <commit-from-the-previous-command> origin/main
git -C tools/ai-agent-manager checkout --detach v0.2.0
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version 0.2.0 --dry-run
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version 0.2.0
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . doctor
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . validate
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . git status
```

(`npm run ai-agent -- doctor` does the same when the host has a `package.json`: the installer adds that script.) `cat-file` prints `tag` for an annotated tag, `rev-list -n 1` prints the commit of the tag, and `merge-base --is-ancestor` exits with 0 when that commit is reachable from `main`. These forms avoid the `<tag>^{commit}` syntax, which some shells (PowerShell 5.1, cmd) mangle; check each command by its own exit status. Check also that `git -C tools/ai-agent-manager show v0.2.0:scripts/ai/manifest.json` has the version `0.2.0`.

When `--from` is a submodule registered in `.gitmodules` and the host has no lock file, the lock file gets `gitMode: submodule` and records the path in the field `submodule`; the output has the lines `submodule: <path> (recorded in the lock)` and `git mode: submodule; ...`. The installer refuses a submodule with uncommitted changes or a `HEAD` that is not the release tag `v<x.y.z>`, refuses `--with-tests` and refuses `--git-mode pinned|vendored` (two integrations). The submodule path is never put into the ignore block. A host that is already `pinned` or `vendored` is migrated with `install --from <submodule> --version <x.y.z> --git-mode submodule` (a dry run until `--yes`; [git-integration.md](git-integration.md#mode-submodule)).

### Method: another local clone

`install --from` with any local clone at the release tag works as before. A clone outside the host is pinned by commit and remote in the lock file, and the bootstrap clones the commit on demand.

```powershell
git clone --branch v0.2.0 --depth 1 https://github.com/anatoliWeb/ai-agent-manager.git ../ai-agent-manager
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0 --dry-run
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0
```

- `--root <project>` selects the host project. `--from` may be omitted when the engine runs from the clone.
- `--version` refuses a clone whose manifest version differs. This pins the version.
- `--dry-run` prints the plan and changes nothing. `--no-setup` skips the normal setup after copying. `--with-tests` also installs `tests/ai/**` as managed files.
- `--git-mode vendored|pinned|submodule` chooses the Git mode of a project without a lock file; `submodule` is the default for a registered submodule. `--yes` confirms a migration to `submodule`. Without it a new project with a clone that is not a submodule gets `pinned`, and falls back to `vendored` when the source is not a clean Git checkout with an https or ssh `origin`. With `--git-mode pinned` such a source is an error. It cannot change the mode of an existing lock file: use `ai-agent git untrack`.
- A project without `package.json` gets no `ai-agent` and `ai:prepare` scripts (the installer never creates the file); run `node scripts/ai/ai-agent.mjs` directly.

File classes:

| Class            | Files                                                           | Behaviour                                                                                                                      |
| ---------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Engine (managed) | `scripts/ai/**`, `.opencode/plugins/**`                         | copied and updated; a file changed by the project is not overwritten (a conflict, exit 1); `--force` overwrites after a backup |
| Seed             | `.opencode/config/`, `.opencode/profiles/`, `.opencode/agents/` | copied only when missing; a customized copy is kept; an unmodified copy is updated                                             |
| Bootstrap        | `.opencode/ai-agent-bootstrap.mjs`                              | a managed file that the project commits; copied and updated like the engine                                                    |
| Project files    | own roles and profiles, `.opencode/local.json`                  | never touched                                                                                                                  |

- The lock file `.opencode/ai-agent-manager.lock.json` (commit it) records the version, commit, ref, remote and sha256 of every installed file.
- A backup is created before any change in `.opencode/runtime/backups/<UTC stamp>/` (the 5 newest are kept); `ai-agent install --rollback [--backup <stamp>]` restores it.
- A second plugin copy in `.opencode/plugins/` is refused (exit 2). Running the command again changes nothing.
- After copying, the normal setup runs: the managed `.gitignore` block, the `ai-agent` script in `package.json` and the generated OpenCode config.
- `ai-agent version` prints the installed version, the lock source and the number of locally modified managed files.
- Do not edit the engine files inside the project: changes belong to the manager repository.
- A project without a lock file gets the `pinned` mode: `install --from` adds `.opencode/ai-agent-bootstrap.mjs`, the script `ai:prepare` in `package.json` and the field `gitMode` in the lock file; the `.gitignore` block also ignores the engine and the generated files. A project with a lock file of v0.1.0 stays in `vendored` mode until `ai-agent git untrack --yes`. Details: [git-integration.md](git-integration.md).

### New machine for a pinned project

After `git clone` of the project the engine is not in the working tree (in the `submodule` mode it is in the submodule, which is empty until initialised). Clone with submodules, or initialise them afterwards, and run the bootstrap; in the copy modes it restores the engine with the pinned version, in the `submodule` mode it only runs the local setup:

```powershell
git clone --recurse-submodules <host-repository> <project-dir>
node .opencode/ai-agent-bootstrap.mjs
```

For a project that was cloned without submodules, `git submodule update --init` does the same as the first step; the bootstrap also runs it itself when the lock file has a `submodule` and the folder is empty. Or run `npm run ai:prepare`. The bootstrap reads the lock file and chooses the source: `--from <directory>`, else the submodule of the lock file (only when the URL in `.gitmodules` equals the `remote` of the lock file), else the cache `AI_AGENT_CACHE`, else a `git clone` of the `remote`. It verifies the commit, the tag, the version and the sha256, and only then runs the installer. Flags: `--check` verifies and writes nothing, `--verify-source` verifies the source even when the engine is up to date, `--remote <url>` replaces the clone address and `--root <dir>` selects the project. Without network and cache give `--from <clone at the pinned commit>`.

A first check after the install: `node .opencode/ai-agent-bootstrap.mjs --check`.

### Exclude the manager from the host's own checks

Linters, formatters and test runners of the host must not process the manager. Exclude the submodule folder (in the `submodule` mode that is all: no copies exist). In the copy modes also exclude the copied `scripts/ai`, `.opencode/plugins/ai-agent-manager.js` and, with `--with-tests`, `tests/ai`. A test command such as `node --test` without paths would run the manager tests from these folders: give it explicit paths of the host's own tests. The install instructions offer to make these changes for you, and the removal instructions offer to take them out.

Then adapt the manager to the project:

1. `.opencode/config/agents.json`: keep the roles you need, mark the rest `"active": false` with `coveredBy`.
2. `.opencode/profiles/*.json`: every profile must have an alias for every active role (otherwise `validate` gives an error).
3. `.opencode/config/models.json`: the current models of your subscriptions (`ai-agent models --check`).
4. Role files: the texts refer to `AGENTS.md` of the project; check that such a file exists or change the reference. Role files must not name models.
5. If the project checks `scripts/` with a linter or formatter, add `scripts/ai/` to its rules if needed.

The manager finds the project root like this: `AI_AGENT_ROOT`, then a search upward from the current directory for the file `.opencode/config/defaults.json`, otherwise the location of the script.

## Removal

Short prompt: `Remove AI Agent Manager from this project. Follow the instructions at https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/REMOVE.en.md`. By hand:

```powershell
node <engine-dir>/scripts/ai/ai-agent.mjs --root . uninstall --managed [--keep-runtime] [--export-stats <file>]
node <engine-dir>/scripts/ai/ai-agent.mjs --root . uninstall --managed --yes [--keep-runtime] [--export-stats <file>]
```

Without `--yes` the command prints the plan and exits with code 2. The plan removes the managed files whose content still equals the lock file, the lock file, the bootstrap, the generated configuration with the generated marker, the scripts `ai-agent` and `ai:prepare` of `package.json` when they still have the manager's value, the managed `.gitignore` block, the managed block of `.gitattributes` and `.opencode/runtime` (`--keep-runtime` keeps it; `--export-stats <file>` first writes the statistics as JSON to a new file outside `.opencode/runtime`). Managed files that changed locally are kept and named. Own agents, registries and profiles, `.opencode/local.json`, `AGENTS.md`, OpenSpec, other project files, a foreign `opencode.jsonc` and the submodule are never touched. Run the command with the engine of the manager folder (`<engine-dir>`), not the copy that the command deletes. Removing the submodule is a separate step: `git submodule deinit -f <path>`, `git rm -f <path>`, then delete `.git/modules/<path>`. Nothing is committed. Details: [git-integration.md](git-integration.md#removal).

## Update and rollback

Short prompt: `Update AI Agent Manager in this project. Follow the instructions at https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/UPDATE.en.md`. There is no automatic update. Update the clone (`git fetch --tags`, `git checkout v<new>`), repeat `install --from ... --version <new>` (with `--dry-run` first), review conflicts, run `validate` and `doctor`. To go back run `ai-agent install --rollback`, or check out the old tag and reinstall with `--force`. Compare `standardVersion` and read [../CHANGELOG.md](../CHANGELOG.md). The full description, including the migration from v0.1.0: [updating.md](updating.md).
