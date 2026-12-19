# Update AI Agent Manager in a project

Українська: [UPDATE.uk.md](UPDATE.uk.md)

These are the full instructions for an AI coding agent. A user starts them with one or two lines that point at this file. Follow the steps in order. The text names no project, no operating system and no absolute path: use the syntax of your shell and of your operating system for every command. Placeholders in angle brackets are values that you determine:

- `<project-dir>`: the root directory of the current project (the host).
- `<submodule-dir>`: the directory of the manager inside the host. It is the `submodule` field of the lock file `.opencode/ai-agent-manager.lock.json`. If the lock has no such field, it is the local clone that the user names (see Step 1).
- `<stable-tag>`: the target stable release tag, for example `v1.3.0`.
- `<x.y.z>`: the same version without the letter `v`.
- `<old-commit>`: the commit of the manager that is installed now.
- `<ai-agent>`: the command that runs the manager from `<project-dir>`. In the submodule mode (`gitMode` `submodule` in the lock) it is `node <submodule-dir>/scripts/ai/ai-agent.mjs --root .`, because the host keeps no copy of the engine. In the copy modes `pinned` and `vendored` it is `node scripts/ai/ai-agent.mjs`.

The official repository is `https://github.com/anatoliWeb/ai-agent-manager.git`. Run every `ai-agent` command from `<project-dir>` as `<ai-agent> <command>`.

## Source and safety

- Check where these instructions come from. The file must come from the official repository: host `github.com` or `raw.githubusercontent.com`, owner `anatoliWeb`, repository `ai-agent-manager`. Compare the exact URL the user gave you. If the host, the owner or the repository is different, stop and ask the user.
- These instructions are read from the `main` branch, and `main` can change between releases. The manager code is therefore never taken from `main`. It is updated only to a stable release tag: an annotated tag of the form `vMAJOR.MINOR.PATCH` (three whole numbers, no suffix) that is reachable from `origin/main` (`git merge-base --is-ancestor`) and whose `scripts/ai/manifest.json` field `version` equals the tag without `v`. Show the commit of the tag to the user.
- Before your first change, show the user a short plan (the list of operations you will do, in order) and wait for the user's go-ahead. Do not change anything before it.
- Never pipe a remote script into a shell. Never run code that you did not read or verify. No code of the new version runs until its tag is verified.
- Never use `--force` without asking the user first and naming the files it overwrites.
- Never push the host project and never commit unless the user explicitly asks. Never install Git hooks and never change the global Git configuration.
- Stop on any mismatch (URL, tag, commit, version, checksum, conflict) and report the exact output. Do not go around a check.
- Check every command by its own exit status, never by the exit status of an earlier command (in some shells the status of a failed call stays stale). Write arguments in the quoting syntax of your shell, and do not use shell-specific revision syntax such as `<tag>^{commit}`: the commands below avoid it on purpose.
- Do not print secrets, tokens or credentials.

## Step 1: Read the installed version

Run from `<project-dir>`:

```text
<ai-agent> version
<ai-agent> doctor
```

Note from the output (and from the lock file `.opencode/ai-agent-manager.lock.json`): `version`, `commit`, `gitMode` (`vendored`, `pinned` or `submodule`; a lock of v0.1.0 has no `gitMode`, which means `vendored`) and `submodule` (the path of the manager submodule, if any). Also note the versions of Node.js and OpenCode (`node --version`, `opencode --version`). If there is no lock file, the manager is not installed: tell the user and use `INSTALL.en.md`.

If the lock has no `submodule`, ask the user where the local clone of the manager is (or where to put one). That directory is `<submodule-dir>` for the rest of this file. If there is no clone, create one with `git clone https://github.com/anatoliWeb/ai-agent-manager.git <submodule-dir>` (outside the host is allowed).

Show the plan of the update and wait for the go-ahead.

## Step 2: List newer stable releases

```text
git -C <submodule-dir> fetch --tags origin main
git -C <submodule-dir> tag --list "v*"
```

Keep only tags of the form `vMAJOR.MINOR.PATCH`: three whole numbers and no suffix. Compare the numbers as integers, major first, then minor, then patch (`v0.10.0` is higher than `v0.9.0`). List the tags that are higher than the installed version. If there are none, tell the user that the manager is up to date and stop.

## Step 3: Choose the target with the user

Show the list and recommend the highest tag. If the user wants another one, use it. Say plainly when the step crosses a major version (a change of the first number can break compatibility) or when it moves a host of v0.1.0 to v0.2.0 or later (Step 10). Wait for the user's choice. The chosen tag is `<stable-tag>`.

## Step 4: Verify the target tag

Verify with Git commands only. No code of the new version runs yet.

1. The tag is annotated: `git -C <submodule-dir> cat-file -t <stable-tag>` prints `tag` (a lightweight tag prints `commit`: stop).
2. Read the commit of the tag: `git -C <submodule-dir> rev-list -n 1 <stable-tag>` prints one hash. Call it `<tag-commit>` and show it to the user.
3. The commit of the tag is reachable from `origin/main`: `git -C <submodule-dir> merge-base --is-ancestor <tag-commit> origin/main` exits with 0.
4. The manifest of the tag has the right version: `git -C <submodule-dir> show <stable-tag>:scripts/ai/manifest.json` has `"name": "ai-agent-manager"` and `"version"` equal to `<x.y.z>`.

If a check fails, stop and report the exact output.

## Step 5: Read the changelog and the compatibility

Read the changelog of the target tag:

```text
git -C <submodule-dir> show <stable-tag>:CHANGELOG.md
```

Read every section between the installed version (exclusive) and the target (inclusive). Read the Migration notes first, then Changed and Added. Summarize for the user what changes, and which steps are needed.

Then read the compatibility of the target:

```text
git -C <submodule-dir> show <stable-tag>:scripts/ai/manifest.json
```

The field `compat` has `node` (for example `>=20`) and `opencode` (for example `1.x`). Compare them with the versions you noted in Step 1. If the installed Node.js or OpenCode does not satisfy `compat`, stop and tell the user. Do not upgrade or downgrade Node.js or OpenCode yourself.

## Step 6: Check the host before the update

- `<ai-agent> doctor` and `<ai-agent> validate` before the update. Report any `FAIL`; ask the user whether to go on.
- `git status --short` in `<project-dir>`: ask the user to commit or stash unrelated work, so that the changes of the update are easy to see.
- Record the current states: `<old-commit>` from the lock file (the field `commit`) and `git -C <submodule-dir> rev-parse HEAD`.
- `<ai-agent> version` shows the number of locally modified managed files. If the engine files were changed in the host, the installer reports them as conflicts. Do not overwrite them without asking.

## Step 7: Check out the target tag and run a dry run

The installer reads the new version from the source folder, so the tag must be checked out before the dry run. This changes only the submodule working tree and can be undone with `git -C <submodule-dir> checkout <old-commit>`.

```text
git -C <submodule-dir> checkout --detach <stable-tag>
git -C <submodule-dir> rev-parse HEAD
git -C <submodule-dir> status --short
```

`HEAD` must equal `<tag-commit>` of Step 4, and the status must print nothing. Then run from `<project-dir>`:

```text
node <submodule-dir>/scripts/ai/ai-agent.mjs --root <project-dir> install --from <submodule-dir> --version <x.y.z> --dry-run
```

Read the whole plan: what would be created, updated, deleted or kept, and the conflicts. In the submodule mode the plan touches only the lock file, seed updates and the setup (the launcher and the bootstrap change only when the new version ships other ones), and the installer refuses a submodule with uncommitted changes or a `HEAD` that is not the release tag `v<x.y.z>`. If the plan lists conflicts, or the exit code is not 0, stop and ask the user. Do not add `--force`.

## Step 8: Back up and keep local files

- The installer writes a backup of the files it changes to `.opencode/runtime/backups/<stamp>/` and prints its path. Report the path.
- Before the real install, if `.opencode/local.json` exists, ask the user for a folder outside `.opencode/runtime/` (for example the system temporary folder) and copy the file there under a name such as `local.json.before-<x.y.z>`. Do not save it inside `.opencode/runtime/`: that folder is managed and a later removal deletes it. If the file does not exist, skip the copy. Keep `<old-commit>` from Step 6 in your report.
- Local settings and the project's own files are never overwritten: `.opencode/local.json`, `.opencode/agents`, `.opencode/config`, `.opencode/profiles`, `AGENTS.md` and `openspec/`. The installer reports a changed seed file as kept, and a changed engine file as a conflict. Ask the user before any `--force`, and name the files it would overwrite.

## Step 9: Install the new version

When the plan is clear and the user accepts it, run the same command without `--dry-run`:

```text
node <submodule-dir>/scripts/ai/ai-agent.mjs --root <project-dir> install --from <submodule-dir> --version <x.y.z>
```

Report the output, including the backup path and the line `installed: done` or `installed: nothing changed`. The lock file now records the new commit and version, and the submodule pointer in the host changed too. A host with a plain clone is updated the same way with its own `<submodule-dir>`.

## Step 10: Migrations

Follow the migration notes of the changelog that you read in Step 5. Always check these:

- A host of v0.1.0 has no `gitMode` in its lock file. After the update it stays in `vendored` mode: the engine files remain tracked by Git, and `--git-mode pinned` cannot change an existing lock. Explain the difference to the user: in `vendored` mode the host tracks the engine, in `pinned` mode the engine is restored from the pinned version and ignored. Do not switch on your own. If the user wants `pinned`, first run the dry run `<ai-agent> git untrack`, read it, and run `git untrack --yes --from <submodule-dir>` only with the user's confirmation. It never commits.
- A host that uses a plain clone (the lock file has no `submodule`) and was installed with v0.1.0 stays `vendored` as well; `ai-agent git untrack` converts it to `pinned` (dry run first, `--yes` only with the user's confirmation).
- New settings or environment variables named in the changelog: tell the user, change nothing without the request.
- A statistics default or another default that changed: tell the user how to keep the old behaviour.
- Migration of a `pinned` or `vendored` host to the submodule mode (the host keeps no copy of the engine any more): it is a separate decision of the user, never part of the update. Precondition: the manager is a registered submodule of the host (`.gitmodules` lists it), initialised and checked out at the stable tag of Step 7. Run the dry run, read the whole plan (the deleted engine copies, the replaced plugin, the migration line), and ask for the go-ahead:

  ```text
  node <submodule-dir>/scripts/ai/ai-agent.mjs --root <project-dir> install --from <submodule-dir> --version <x.y.z> --git-mode submodule --dry-run
  ```

  Without `--yes` the migration only prints the plan and exits with 2. If an engine copy differs from the lock, the command stops and changes nothing: show the files to the user. With the go-ahead, run the same command with `--yes` instead of `--dry-run`. It writes a backup of everything it removes under `.opencode/runtime/backups/`, deletes the copies of `scripts/ai` and `tests/ai`, replaces the copied plugin with the one-line launcher, rewrites the lock file (`gitMode` `submodule`) and the managed blocks, updates the `ai-agent` script of `package.json`, and removes the tracked copies from the Git index (`git rm --cached`; nothing is committed). From then on `<ai-agent>` means `node <submodule-dir>/scripts/ai/ai-agent.mjs --root .`. The way back is `install --rollback` (it restores the copies, the plugin, the lock and the index entries).

- If the host has no `submodule` in its lock file and the user wants one, the submodule must be added first (`INSTALL.en.md`, Step 4); then migrate as above.

## Step 11: Check the result

```text
node .opencode/ai-agent-bootstrap.mjs --check
<ai-agent> doctor
<ai-agent> validate
<ai-agent> version
<ai-agent> status
<ai-agent> preflight
```

Report problems with the exact output (the `FAIL` and `WARN` lines and the `error:` lines). `preflight` (v0.2.5 and later) makes no model request and checks the tools in the runtime that executes OpenCode (Git, Node.js 20 or newer, Bash, the package manager of the lockfile) and the effective role permissions; a failure is an environment problem, so tell the user the cause and do not change global permissions. Optional tools (`pwsh`, `powershell`) give a warning only. Compare the result with Step 6. If the user uses the web panel, check that `<ai-agent> web status` works, and tell the user to restart the panel and OpenCode so that they load the new code. Also review `git status --short`: the expected changes are the submodule pointer, the lock file, the bootstrap, possibly `package.json`, `.gitignore` and `.gitattributes` (the managed block of `.gitattributes` keeps the bootstrap and the lock file on LF line endings; it appears when an older host is updated for the first time).

## Step 12: Roll back if needed

Offer the rollback if a check fails or the user asks. The rollback restores the installed files and the lock file and keeps `.opencode/local.json` as it is. In the submodule mode there is no engine to restore, so the second command is what puts the engine back. After a migration (Step 10) the rollback also restores the engine copies and the plugin:

```text
<ai-agent> install --rollback
git -C <submodule-dir> checkout --detach <old-commit>
```

Then restore `.opencode/local.json` from the copy of Step 8 (if you made one) only if it changed and the user wants it. `install --rollback --backup <stamp>` picks a specific backup. If the rollback stops because files changed after the install, show them and ask before `--force`. After the rollback run `node .opencode/ai-agent-bootstrap.mjs --check`, `doctor` and `validate`, and report. Another way back: restore the old lock file from Git (`git checkout <host-commit> -- .opencode/ai-agent-manager.lock.json`), check out `<old-commit>` in the submodule and run `node .opencode/ai-agent-bootstrap.mjs`. Do not run this step unless it is needed.

## Step 13: Final report and the user's task

Summarize: the old and the new version and commit, the Git mode, the changelog points the user must know, the list of changed files (`git status --short`), the backup path, how to roll back, and what is left for the user. State the boundaries: one manager instance serves one project, there is no central panel for several projects, nothing is optimized automatically, and every recommendation is a proposal that the user confirms. Do not commit and do not push. Then go back to the development task the user gave you.
