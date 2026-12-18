# Git integration of host projects

Українська: [uk/git-integration.md](uk/git-integration.md)

A host project is a project that uses the manager. v0.1.0 copied about eighty engine files into the host and the host committed them. v0.2.0 adds a second mode in which the host commits a lock file, a small bootstrap script and its own settings, and the engine is restored from the pinned version and ignored by Git.

## Modes

The mode is the field `gitMode` of the lock file `.opencode/ai-agent-manager.lock.json`.

| Mode       | Engine files (`scripts/ai/**`, plugin)               | When it is used                                                                                      |
| ---------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `vendored` | Tracked by the host (the behaviour of v0.1.0).       | Kept on update of a host that has a lock file of v0.1.0.                                             |
| `pinned`   | Restored from the pinned version and ignored by Git. | The default for a new `install --from` into a host without a lock file; `git untrack --yes` sets it. |

Pinned mode needs Git and network access (or a cache or `--from`) on a new machine. The bootstrap explains this when it cannot find a source.

## File classes

| Class                | Paths                                                                                                                                                                                                        | Git in `pinned` mode               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| Pin and bootstrap    | `.opencode/ai-agent-manager.lock.json`, `.opencode/ai-agent-bootstrap.mjs`                                                                                                                                   | tracked                            |
| Manager source       | the submodule folder (default `tools/ai-agent-manager`) and `.gitmodules`, when the manager is added as a submodule                                                                                          | tracked as a submodule pointer     |
| Project-owned        | `.opencode/agents/**`, `.opencode/config/**`, `.opencode/profiles/**`, `AGENTS.md`, `openspec/**`, connection docs, `package.json`, `.gitattributes` (with the managed block that keeps the bootstrap on LF) | tracked                            |
| Restorable universal | `scripts/ai/**`, `.opencode/plugins/ai-agent-manager.js`, `tests/ai/**` (only with `--with-tests`)                                                                                                           | ignored, restored by the bootstrap |
| Generated            | `.opencode/opencode.jsonc`, root `opencode.jsonc` with the generated marker                                                                                                                                  | ignored                            |
| Local                | `.opencode/runtime/**`, `.opencode/local.json`, `.opencode/node_modules`, `.opencode/package*.json`, `.opencode/bun.lock*`, `.opencode/.gitignore`                                                           | ignored                            |

The managed block in `.gitignore` (between `# >>> ai-agent-manager (managed)` and `# <<< ai-agent-manager`) is regenerated from the mode of the lock file. In `pinned` mode it also lists the restorable and generated paths. A root `opencode.jsonc` without the marker is never ignored and never touched. The whole `.opencode` folder is never ignored.

`ai-agent git status` lists the files by class with their Git state:

```powershell
node scripts/ai/ai-agent.mjs git status
```

## What the host commits

- Always: the lock file, the bootstrap, `.gitattributes` (it holds the managed block that keeps the bootstrap on LF), its own agents, registries and profiles in `.opencode/agents`, `.opencode/config` and `.opencode/profiles`, `AGENTS.md`, `openspec/`, and `package.json` (it gets the `ai-agent` and `ai:prepare` scripts).
- In `vendored` mode also the engine and the plugin.
- Never: `.opencode/runtime/`, `.opencode/local.json`, `.opencode/opencode.jsonc`, secrets.

## Lock file

Version 1, extra fields are allowed:

```text
{ lockVersion, name, version, commit, ref, remote, withTests, gitMode, submodule, files }
```

`commit` and `remote` are required for `pinned`. The `remote` address is recorded without credentials and only for `http(s)`, `ssh` and `git@` remotes. `files` lists every managed file with its sha256.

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

With a submodule, the update is: `git -C <submodule-dir> fetch --tags origin main`, check that the new tag is annotated and reachable from `origin/main`, `git -C <submodule-dir> checkout --detach v<new>`, then `install --from <submodule-dir> --version <new>`. The host commits the changed submodule pointer together with the lock file.

## Rollback

Run `node scripts/ai/ai-agent.mjs install --rollback`, or restore the previous lock file from Git and run the bootstrap. With a submodule also run `git -C <submodule-dir> checkout --detach <old-commit>`. See [updating.md](updating.md#backup-and-rollback).

## Host checks

The host's own linter, formatter and test runner must not process the manager. Exclude the submodule folder, the copied `scripts/ai`, `.opencode/plugins/ai-agent-manager.js` and, with `--with-tests`, `tests/ai`. The managed `.gitignore` block hides the engine from Git but not from tools that ignore `.gitignore`. A test command such as `node --test` without paths would run the manager tests: give it explicit paths of the host's own tests.

## Removal

`ai-agent uninstall --managed [--keep-runtime] [--export-stats <file>] [--yes]` removes what the manager installed. Without `--yes` it prints the plan and exits with code 2. The plan lists:

- the managed files of the lock file whose sha256 still equals the lock (removed), and managed files that changed locally (kept and named);
- the bootstrap and the lock file (removed);
- the generated configuration with the generated marker (removed, so OpenCode runs with its normal configuration again); a foreign `opencode.jsonc` is never touched;
- the `ai-agent` and `ai:prepare` scripts of `package.json` when they still have the manager's value;
- the managed block of `.gitattributes` (the file is deleted when nothing else is left in it);
- the managed `.gitignore` block (after that, `.opencode/local.json` is no longer ignored, and the command says so);
- `.opencode/runtime`: kept with `--keep-runtime`; `--export-stats <file>` first writes the statistics as JSON to that new file, which must be outside `.opencode/runtime`. Files that you put into `.opencode/runtime` yourself are kept and listed (the folder stays), while the manager's own files and `backups` are removed: keep your backups elsewhere.

Seed files (own agents, registries and profiles), `.opencode/local.json`, `AGENTS.md`, OpenSpec and every other project file are never removed. The command does not remove the submodule: it prints `git submodule deinit -f <path>` and `git rm -f <path>`, and you delete `.git/modules/<path>`. After `git rm`, check `.gitmodules`: if no section is left, remove the file with `git rm -f .gitmodules`; remove an empty parent folder such as `tools/` only after asking. It commits and unstages nothing. The older `uninstall --yes` keeps its meaning of v0.1.0. Run the command with the engine of the manager folder, not with the copy it deletes: `node <engine-dir>/scripts/ai/ai-agent.mjs --root <host> uninstall --managed`. Short prompt and steps: [../prompts/REMOVE.en.md](../prompts/REMOVE.en.md).

## Related

- [installation.md](installation.md), [updating.md](updating.md), [security.md](security.md).
- The instructions for an AI agent: [../prompts/INSTALL.en.md](../prompts/INSTALL.en.md), [../prompts/UPDATE.en.md](../prompts/UPDATE.en.md), [../prompts/REMOVE.en.md](../prompts/REMOVE.en.md).
