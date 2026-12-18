# Git integration of host projects

Українська: [uk/git-integration.md](uk/git-integration.md)

A host project is a project that uses the manager. v0.1.0 copied about eighty engine files into the host and the host committed them. v0.2.0 adds a second mode in which the host commits a lock file, a small bootstrap script and its own settings, and the engine is restored from the pinned version and ignored by Git.

## Modes

The mode is the field `gitMode` of the lock file `.opencode/ai-agent-manager.lock.json`.

| Mode        | Engine files (`scripts/ai/**`, plugin)                 | When it is used                                                                          |
| ----------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `vendored`  | Tracked by the host (the behaviour of v0.1.0).         | Kept on update of a host that has a lock file of v0.1.0.                                 |
| `pinned`    | Restored from the pinned version and ignored by Git.   | The default for a clone that is not a registered submodule; `git untrack --yes` sets it. |
| `submodule` | Not copied at all: the engine runs from the submodule. | The default for a registered submodule in a host without a lock file (recommended).      |

Pinned mode needs Git and network access (or a cache or `--from`) on a new machine. The bootstrap explains this when it cannot find a source.

### Mode `submodule`

The host keeps the manager as a Git submodule at a pinned commit and **no copy of `scripts/ai/**` or `tests/ai/**`**. The manager tests run inside the submodule. Target layout:

```text
<host>/
  tools/ai-agent-manager/            the submodule (never ignored)
  .gitmodules
  .opencode/
    ai-agent-manager.lock.json       tracked
    ai-agent-bootstrap.mjs           tracked
    plugins/ai-agent-manager.js      tracked launcher (one line, see below)
    agents/ config/ profiles/        tracked, project-owned
    runtime/ local.json opencode.jsonc   ignored
  AGENTS.md  openspec/               tracked, project-owned
```

- **Install:** `node <sub>/scripts/ai/ai-agent.mjs --root . install --from <sub> --version <x.y.z>`. The installer refuses a submodule with uncommitted changes, a `HEAD` that is not the release tag `v<x.y.z>` and an `origin` that is not https or ssh. `--with-tests` is refused (the tests live in the submodule). `--git-mode pinned|vendored` with a registered submodule is refused: that would be two integrations.
- **Launcher:** `.opencode/plugins/ai-agent-manager.js` is generated (kind `launcher` in the lock). It holds a header comment and one line, `export { default } from "../../<sub>/.opencode/plugins/ai-agent-manager.js";`, with the relative posix path of the submodule. The plugin of the submodule takes the project root from the `directory` and `worktree` that OpenCode passes, so it works for the host, not for the submodule. Checked with a real OpenCode that runs in WSL on a host that lies on a Windows drive: the launcher loads through `/mnt/...` and the statistics land in the host's `.opencode/runtime/`, not in the submodule.
- **`package.json` scripts:** `ai-agent` is `node <sub>/scripts/ai/ai-agent.mjs --root .`, `ai:prepare` is `node .opencode/ai-agent-bootstrap.mjs` (added only when the script is absent; a script that still has the manager's own value from another mode is updated).
- **Ignore block:** runtime, local settings, the generated overlay, `node_modules` and package files of `.opencode`, and the root `opencode.jsonc` when it is generated. It never lists `scripts/ai/`, `tests/ai/`, the plugin or the submodule path.
- **Root detection** (`findRoot`): `--root`, then `AI_AGENT_ROOT`, then the nearest ancestor of the current directory that has `.opencode/config/defaults.json` and is not the manager's own submodule checkout. A folder is skipped only when all three hold: its `.git` is a gitlink file whose gitdir contains `/.git/modules/` (a linked worktree, `.git/worktrees/...`, is not a submodule, wherever it is stored), it has `scripts/ai/manifest.json`, and it has no `.opencode/ai-agent-manager.lock.json`. So a host that is itself a submodule of a monorepo (it has a lock file) resolves to itself. From inside the manager's submodule the host is used. If no ancestor has the marker, the superproject of that submodule is used only when it has a lock file or the marker, or when the submodule is the running engine itself (the first install into a host that has no `defaults.json` yet). Otherwise, and outside every project, the root of the running engine is used, so a standalone engine started inside an unrelated project's submodule writes nothing into that project. The manager repository itself keeps resolving to itself. The engine location is never assumed to be `<root>/scripts/ai`.
- **Bootstrap:** it initialises the submodule (`git submodule update --init -- <path>`, after the URL check), verifies the `HEAD` against the lock, the manifest name and version, and the sha256 of the bootstrap and of the seed files that the host has not customised, then runs the installer from the submodule for the local setup. It never copies an engine. A fresh `git clone --recurse-submodules` and a clone without submodules plus the bootstrap both leave `git status` empty.
- **Doctor, version, git status:** they show the submodule, whether it is initialised, whether its `HEAD` equals the locked commit and whether tracked files of it are changed. In the `submodule` mode `doctor` reports a `HEAD` that differs from the lock, uncommitted changes to tracked files and an uninitialised submodule as `FAIL` (exit code 1), each with the fix (`git -C <sub> checkout <commit>`, `git -C <sub> checkout -- .`, `git submodule update --init -- <sub>`); in the copy modes a submodule recorded in the lock only warns. `doctor` warns about two integrations when `scripts/ai/ai-agent.mjs` exists next to an active launcher.
- **Path and URL rules:** the submodule path must match `^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$` without a `.` or `..` segment. A registered submodule whose path has a space, `%`, `?`, `#`, a quote, `;`, `&`, `$`, a backtick or a bracket is refused before anything is written, and the same path in a lock file makes the lock invalid. The bootstrap refuses a `.gitmodules` url that has credentials, a query or a fragment, and compares the url exactly with the `remote` of the lock.

#### Trust model

The launcher imports the plugin of the pinned submodule at every OpenCode start, and the plugin and the engine run with the rights of the user. The integrity of that code is the pin: the submodule commit that the host commits, which `.opencode/ai-agent-manager.lock.json` repeats. There is no verification at load time: the launcher does not hash the engine, and the bootstrap verifies the submodule only when it runs. A moved or edited submodule is visible in `git status` of the host (the pointer is modified, or the submodule is marked as having modified content), in `ai-agent version` (whether `HEAD` equals the locked commit) and in `doctor` (`FAIL`). Run `doctor` after a pull, before a release and when the host runs unreviewed branches; review a change of the submodule pointer like a change of code that runs on every developer machine.

#### Migration of a `pinned` or `vendored` host

```powershell
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version <x.y.z> --git-mode submodule --dry-run
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version <x.y.z> --git-mode submodule --yes
```

Without `--yes` the migration only prints the plan and exits with code 2. It stops without changing anything when the source is not a registered submodule, is not at the stable tag, or when an engine copy differs from the lock. With `--yes` it writes a backup of everything it removes under `.opencode/runtime/backups/`, deletes the copies of `scripts/ai` and `tests/ai`, replaces the copied plugin with the launcher, rewrites the lock file and the ignore block, updates the `ai-agent` script and runs `git rm --cached` on the tracked copies. It never commits. `install --rollback` restores the copies, the plugin and the lock, puts the index entries back and refreshes the ignore block and the scripts.

## File classes

| Class                | Paths                                                                                                                                                                                                                          | Git in `pinned` mode               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| Pin and bootstrap    | `.opencode/ai-agent-manager.lock.json`, `.opencode/ai-agent-bootstrap.mjs`                                                                                                                                                     | tracked                            |
| Manager source       | the submodule folder (default `tools/ai-agent-manager`) and `.gitmodules`, when the manager is added as a submodule                                                                                                            | tracked as a submodule pointer     |
| Project-owned        | `.opencode/agents/**`, `.opencode/config/**`, `.opencode/profiles/**`, `AGENTS.md`, `openspec/**`, connection docs, `package.json`, `.gitattributes` (with the managed block that keeps the bootstrap and the lock file on LF) | tracked                            |
| Restorable universal | `scripts/ai/**`, `.opencode/plugins/ai-agent-manager.js`, `tests/ai/**` (only with `--with-tests`)                                                                                                                             | ignored, restored by the bootstrap |
| Generated            | `.opencode/opencode.jsonc`, root `opencode.jsonc` with the generated marker                                                                                                                                                    | ignored                            |
| Local                | `.opencode/runtime/**`, `.opencode/local.json`, `.opencode/node_modules`, `.opencode/package*.json`, `.opencode/bun.lock*`, `.opencode/.gitignore`                                                                             | ignored                            |

The managed block in `.gitignore` (between `# >>> ai-agent-manager (managed)` and `# <<< ai-agent-manager`) is regenerated from the mode of the lock file. In `pinned` mode it also lists the restorable and generated paths. A root `opencode.jsonc` without the marker is never ignored and never touched. The whole `.opencode` folder is never ignored.

`ai-agent git status` lists the files by class with their Git state:

```powershell
node scripts/ai/ai-agent.mjs git status
```

## What the host commits

- Always: the lock file, the bootstrap, `.gitattributes` (it holds the managed block that keeps the bootstrap and the lock file on LF), its own agents, registries and profiles in `.opencode/agents`, `.opencode/config` and `.opencode/profiles`, `AGENTS.md`, `openspec/`, and `package.json` (it gets the `ai-agent` and `ai:prepare` scripts).
- In `vendored` mode also the engine and the plugin.
- Never: `.opencode/runtime/`, `.opencode/local.json`, `.opencode/opencode.jsonc`, secrets.

## Lock file

Version 1, extra fields are allowed:

```text
{ lockVersion, name, version, commit, ref, remote, withTests, gitMode, submodule, files }
```

`commit` and `remote` are required for `pinned` and `submodule`; `submodule` is required for `submodule`. In that mode `files` lists the seeds, the launcher (kind `launcher`) and the bootstrap with their sha256 and no engine file: the pinned submodule commit is the integrity of the engine. The `remote` address is recorded without credentials and only for `http(s)`, `ssh` and `git@` remotes. `files` lists every managed file with its sha256.

`submodule` is optional. When `install --from` gets a folder that is registered as a submodule of the host (its path is listed in `.gitmodules`), the lock file records the relative path with forward slashes. `ai-agent version`, `doctor` and `git status` then show the submodule, whether it is initialised and whether its `HEAD` equals the locked commit. If it does not, the message says how to fix it: `git -C <path> checkout <commit>`, or `ai-agent install --from <path>` to pin the new commit. The submodule path is never put into the managed ignore block.

## Bootstrap

`.opencode/ai-agent-bootstrap.mjs` imports only `node:*` modules. `install --from` installs it as a managed file that the host tracks. Run it by hand when the engine is missing:

```powershell
node .opencode/ai-agent-bootstrap.mjs
node .opencode/ai-agent-bootstrap.mjs --check
node .opencode/ai-agent-bootstrap.mjs --from <manager-clone>
node .opencode/ai-agent-bootstrap.mjs --verify-source
node .opencode/ai-agent-bootstrap.mjs --remote <url-or-path> --root <host>
```

Flags: `--check` verifies and writes nothing; `--verify-source` verifies the source even when the engine is up to date (it implies `--check`); `--from <dir>` gives the source; `--remote <url-or-path>` replaces the clone address; `--root <dir>` selects the project (the default is the folder that holds `.opencode`). The same is available as the script `ai:prepare` that `install --from` adds to `package.json` (`npm run ai:prepare`).

Steps:

1. Read the lock file. It fails with a readable message when the file is missing or has no `commit`, `remote` and `version`.
2. If every managed file listed in the lock exists with the recorded sha256 and `scripts/ai/ai-agent.mjs` exists, it prints `up to date` and goes to step 6.
3. Choose the source: `--from <dir>`, else the submodule of the lock file, else the cache `<cache>/<commit>` (`AI_AGENT_CACHE`, else the per-user cache folder of the operating system), else `git clone` of the `remote` of the lock (https or ssh only, credentials stripped) and `git checkout --detach <commit>`. For the submodule, the bootstrap first compares the URL in `.gitmodules` with the `remote` of the lock (credentials stripped); if they differ, it stops and writes nothing. If the submodule is not initialised, it runs `git submodule update --init -- <path>` (with `--check` it only reports that the submodule is not initialised).
4. Verify: the source is the top folder of a Git checkout; `git rev-parse HEAD` equals the pinned `commit` (for a submodule the message tells how to fix a moved `HEAD`); the tag `ref`, when the lock has one, resolves to the same commit; `scripts/ai/manifest.json` has the pinned `version` and `name`; the sha256 of every `managed` entry of the lock equals the sha256 of the same file in the source; the source has no uncommitted changes. Any mismatch stops the run before a file is written.
5. Run `node <source>/scripts/ai/ai-agent.mjs --root <host> install --from <source> --version <version>` (the existing installer, with backup and lock).
6. Print `doctor` and `validate` as the next steps.

`--check` does steps 1 to 4 and writes nothing.

The bootstrap never downloads a "latest" version, never runs a script it did not verify and never installs a Git hook. A host runs it explicitly.

Details of the bootstrap that matter in practice:

- Line endings. `install --from` adds a managed block to the `.gitattributes` of the host (between the same marker lines as the `.gitignore` block) with the lines `.opencode/ai-agent-bootstrap.mjs text eol=lf` and `.opencode/ai-agent-manager.lock.json text eol=lf`. The reason is `core.autocrlf`: on Windows Git may check these files out with CRLF, which would change their checksum. All checksum comparisons of the installer and the bootstrap (managed and seed files) turn CRLF into LF first, so a CRLF checkout does not count as a change; files are still written byte for byte. Commit `.gitattributes` with the bootstrap.
- Remote addresses. The `remote` of the lock file has passwords and query strings stripped; for an `ssh://` address the user name stays (`ssh://git@host/path`), for `https://` the whole user info is removed. `--remote` accepts only an existing local folder, an `https://` or `ssh://` address, or an scp-like address (`git@host:path`). Anything else (an option-like value, `ext::` and similar helper transports) is refused with exit code 2. Passwords are also hidden in every message the bootstrap prints.
- Cache. A cache entry `<cache>/<commit>` that fails verification is never deleted automatically. The message names the folder; delete it by hand to fetch a fresh copy.
- Git hardening. The bootstrap runs Git with `core.fsmonitor=false`, with hooks disabled, with the `ext` transport blocked and with the `file` protocol limited to `user`. The environment variable `AI_AGENT_ALLOW_FILE_PROTOCOL=1` lifts the `file` limit and exists for the tests of the manager only. Do not set it.

## Switch a vendored host to pinned: `git untrack`

```powershell
node scripts/ai/ai-agent.mjs git untrack
node scripts/ai/ai-agent.mjs git untrack --yes --from <manager-clone>
```

Without `--yes` the command is a dry run and prints the plan. With `--yes` it:

1. checks that the lock file is complete and the bootstrap exists;
2. checks that no restorable file differs from the lock;
3. checks that the pinned source is verifiable (`--from`, the cache or a clone);
4. writes a backup of the file list and the files under `.opencode/runtime/backups/`;
5. runs `git rm --cached` on the restorable and generated files only;
6. switches the lock file to `pinned` and rewrites the ignore block.

Working files stay on disk. The command never commits: review `git status` and commit the result yourself.

## New machine

After `git clone` of a pinned host the engine is not in the working tree. Clone with `git clone --recurse-submodules <host-repository>` (or run `git submodule update --init` afterwards) when the host uses a submodule, and restore the engine:

```powershell
node .opencode/ai-agent-bootstrap.mjs
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
```

With no network and no cache, give a clone of the manager at the pinned commit: `node .opencode/ai-agent-bootstrap.mjs --from <manager-clone>`.

## Update

```powershell
git -C <manager-clone> fetch --tags
git -C <manager-clone> checkout v<new>
node <manager-clone>/scripts/ai/ai-agent.mjs --root <host> install --from <manager-clone> --version <new> --dry-run
node <manager-clone>/scripts/ai/ai-agent.mjs --root <host> install --from <manager-clone> --version <new>
```

`install --from` rewrites the lock file (new commit, version and hashes). In `pinned` mode nothing else becomes tracked. The host reviews and commits the lock file and the bootstrap. The full procedure is in [updating.md](updating.md).

With a submodule, the update is: `git -C <submodule-dir> fetch --tags origin main`, check that the new tag is annotated, reachable from `origin/main` and that its manifest version equals the tag, `git -C <submodule-dir> checkout --detach v<new>`, then `install --from <submodule-dir> --version <new> --dry-run` and the same command without `--dry-run`. In the submodule mode the real install rewrites only the lock file, seed updates and the setup. The host commits the changed submodule pointer together with the lock file.

## Rollback

Run `node scripts/ai/ai-agent.mjs install --rollback`, or restore the previous lock file from Git and run the bootstrap. With a submodule also run `git -C <submodule-dir> checkout --detach <old-commit>`. See [updating.md](updating.md#backup-and-rollback).

## Host checks

The host's own linter, formatter and test runner must not process the manager. Exclude the submodule folder (in the submodule mode that is all: no copies exist). In the copy modes also exclude the copied `scripts/ai`, `.opencode/plugins/ai-agent-manager.js` and, with `--with-tests`, `tests/ai`. The managed `.gitignore` block hides the copies from Git but not from tools that ignore `.gitignore`. A test command such as `node --test` without paths would run the manager tests: give it explicit paths of the host's own tests.

## Removal

`ai-agent uninstall --managed [--keep-runtime] [--export-stats <file>] [--yes]` removes what the manager installed. Without `--yes` it prints the plan and exits with code 2. The plan lists:

- the managed files of the lock file whose sha256 still equals the lock (removed), and managed files that changed locally (kept and named);
- the bootstrap and the lock file (removed);
- the generated configuration with the generated marker (removed, so OpenCode runs with its normal configuration again); a foreign `opencode.jsonc` is never touched;
- the `ai-agent` and `ai:prepare` scripts of `package.json` when they still have the manager's value;
- the managed block of `.gitattributes` (the file is deleted when nothing else is left in it);
- the managed `.gitignore` block (after that, `.opencode/local.json` is no longer ignored, and the command says so);
- `.opencode/runtime`: kept with `--keep-runtime`; `--export-stats <file>` first writes the statistics as JSON to that new file, which must be outside `.opencode/runtime`. Files that you put into `.opencode/runtime` yourself are kept and listed (the folder stays), while the manager's own files and `backups` are removed: keep your backups elsewhere.

Seed files (own agents, registries and profiles), `.opencode/local.json`, `AGENTS.md`, OpenSpec and every other project file are never removed. In the submodule mode there are no managed engine files: the plan lists the plugin launcher, the bootstrap and the lock file. The command does not remove the submodule: it prints `git submodule deinit -f <path>` and `git rm -f <path>`, and you delete `.git/modules/<path>`. After `git rm`, check `.gitmodules`: if no section is left, remove the file with `git rm -f .gitmodules`; remove an empty parent folder such as `tools/` only after asking. It commits and unstages nothing. The older `uninstall --yes` keeps its meaning of v0.1.0. Run the command with the engine of the manager folder, not with the copy it deletes: `node <engine-dir>/scripts/ai/ai-agent.mjs --root <host> uninstall --managed`. Short prompt and steps: [../prompts/REMOVE.en.md](../prompts/REMOVE.en.md).

## Related

- [installation.md](installation.md), [updating.md](updating.md), [security.md](security.md).
- The instructions for an AI agent: [../prompts/INSTALL.en.md](../prompts/INSTALL.en.md), [../prompts/UPDATE.en.md](../prompts/UPDATE.en.md), [../prompts/REMOVE.en.md](../prompts/REMOVE.en.md).
