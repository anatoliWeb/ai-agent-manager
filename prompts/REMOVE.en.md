# Remove AI Agent Manager from a project

Українська: [REMOVE.uk.md](REMOVE.uk.md)

These are the full instructions for an AI coding agent. A user starts them with one or two lines that point at this file. Follow the steps in order. The text names no project, no operating system and no absolute path: use the syntax of your shell and of your operating system for every command. Placeholders in angle brackets are values that you determine:

- `<project-dir>`: the root directory of the current project (the host).
- `<submodule-dir>`: the directory of the manager inside the host. It is the `submodule` field of the lock file `.opencode/ai-agent-manager.lock.json`, if the lock has one.
- `<engine-dir>`: the folder whose engine runs the removal (see Step 3).
- `<export-file>`: a new file outside `.opencode/runtime` for the exported statistics, chosen by the user.
- `<ai-agent>`: the command that runs the manager from `<project-dir>`. In the submodule mode (`gitMode` `submodule` in the lock) it is `node <submodule-dir>/scripts/ai/ai-agent.mjs --root .`, because the host keeps no copy of the engine. In the copy modes `pinned` and `vendored` it is `node scripts/ai/ai-agent.mjs`.

The official repository is `https://github.com/anatoliWeb/ai-agent-manager.git`. Run every `ai-agent` command from `<project-dir>` as `<ai-agent> <command>`, unless a step says otherwise.

## Source and safety

- Check where these instructions come from. The file must come from the official repository: host `github.com` or `raw.githubusercontent.com`, owner `anatoliWeb`, repository `ai-agent-manager`. Compare the exact URL the user gave you. If the host, the owner or the repository is different, stop and ask the user.
- These instructions are read from the `main` branch, and `main` can change between releases. This file removes things, so it relies on the code that is already installed in the project and pinned by its lock file. If you need manager code that is not installed (Step 3), it comes only from a stable release tag: an annotated tag of the form `vMAJOR.MINOR.PATCH` that is reachable from `origin/main` (`git merge-base --is-ancestor`) and whose `scripts/ai/manifest.json` field `version` equals the tag without `v`. Show the commit of that tag to the user.
- Before your first change, show the user a short plan (the list of operations you will do, in order) and wait for the user's go-ahead. Do not change anything before it.
- Never pipe a remote script into a shell. Never run code that you did not read or verify.
- Never use `--force` without asking the user first and naming the files it overwrites.
- Never push the host project and never commit unless the user explicitly asks. Never install Git hooks and never change the global Git configuration.
- Stop on any mismatch and report the exact output. Do not go around a check. Delete nothing that this file does not name.
- Check every command by its own exit status, never by the exit status of an earlier command (in some shells the status of a failed call stays stale). Write arguments in the quoting syntax of your shell, and do not use shell-specific revision syntax such as `<tag>^{commit}`.
- Do not print secrets, tokens or credentials.

## Step 1: Read what is installed

Run from `<project-dir>`:

```text
<ai-agent> version
<ai-agent> git status
<ai-agent> slots
```

Note from the output (and from the lock file `.opencode/ai-agent-manager.lock.json`): `version`, `gitMode` (`vendored`, `pinned` or `submodule`) and `submodule`. If there is no lock file and no managed block in `.gitignore`, the manager is not installed: tell the user and stop. If the installed version is 0.1.0, the command `uninstall --managed` does not exist in it: tell the user to update first with `UPDATE.en.md`, or to run the removal with a verified newer engine (Step 3).

Also check `git status --short` and tell the user about uncommitted changes. If agents are active (`slots`) or a panel is running (`<ai-agent> web status`), tell the user: the removal deletes the runtime state. Stop the panel with `<ai-agent> web stop` only after the user agrees, and let active agents finish.

## Step 2: Explain the plan and ask what to keep

Tell the user what the removal does and does not do:

- It removes the manager files of the lock file whose content still equals the lock, the lock file, the bootstrap, the generated OpenCode configuration (only files with the generated marker), the scripts `ai-agent` and `ai:prepare` in `package.json` when they still have the manager's value, the managed block of `.gitignore`, the managed block of `.gitattributes`, and `.opencode/runtime`.
- Files that you or the user put into `.opencode/runtime/` yourselves are kept and listed (the plan says `keep: .opencode/runtime/ (files the manager did not create: ...)`); the manager's own state files, the statistics and the folder `backups` are removed. Any backup that must survive (for example a copy of `local.json`) has to be kept elsewhere, outside `.opencode/runtime/`.
- In the submodule mode there are no managed engine files: it removes the plugin launcher `.opencode/plugins/ai-agent-manager.js` (when it still equals the lock), the bootstrap, the lock file and the items above, and it prints the Git steps for the submodule.
- It keeps managed files that were changed locally, the project's own agents, registries and profiles, `.opencode/local.json`, `AGENTS.md`, OpenSpec and every other project file, and any foreign `opencode.jsonc`.
- It does not remove the submodule: that is a separate step with its own confirmation (Step 5).

Ask the user what to keep:

- The statistics: offer `--export-stats <export-file>` (the statistics are written as JSON before the runtime folder is removed; the file must be outside `.opencode/runtime` and must not exist), or `--keep-runtime` (the whole runtime folder stays).
- The project's own agents, config and profiles: they stay in any case. Ask whether the user wants to delete them by hand.
- `.opencode/local.json`: it stays in any case. Ask whether the user wants to delete it.

## Step 3: Show the removal plan

The removal runs from an engine that is not deleted by the removal itself. Use the manager source folder: `<engine-dir>` is `<submodule-dir>` when the host has a submodule, or the local clone of the manager that the lock file points to. Check that the folder is at the locked commit (`git -C <engine-dir> rev-parse HEAD` equals the `commit` of the lock file). If there is no such folder, `<engine-dir>` is `.` and the command is `<ai-agent> ...`.

Run the plan; it changes nothing and exits with code 2:

```text
node <engine-dir>/scripts/ai/ai-agent.mjs --root <project-dir> uninstall --managed [--keep-runtime] [--export-stats <export-file>]
```

Show the plan to the user. It lists the lines `remove:` (in the submodule mode: the launcher, the bootstrap and the lock file, but no `managed file(s)` line), `keep (changed locally):`, `keep:` and `never touched:`, and `export:` when you passed `--export-stats`. If the plan names a file that you did not expect, stop and ask.

## Step 4: Confirm and remove the managed files

Ask the user to confirm the plan. Then run the same command with `--yes`:

```text
node <engine-dir>/scripts/ai/ai-agent.mjs --root <project-dir> uninstall --managed --yes [--keep-runtime] [--export-stats <export-file>]
```

Report the output. The command removes files and exports the statistics first when asked. It never commits and never unstages anything: the last line says so. If the output says `.opencode/local.json` is no longer ignored by Git, remember it for Step 7.

## Step 5: Remove the submodule

Skip this step when the host has no submodule. Otherwise ask for a separate confirmation. Explain that these commands change the Git index and `.gitmodules` of the host, and that you will not commit:

```text
git -C <project-dir> submodule deinit -f <submodule-dir>
git -C <project-dir> rm -f <submodule-dir>
```

Then delete the module data folder `.git/modules/<submodule-dir>` (use the command of your shell; Git does not do it). After that:

1. Check `.gitmodules`. `git rm` removes the section of the submodule from it. If the file is now empty (or has no `[submodule` section left), remove it with `git -C <project-dir> rm -f .gitmodules`. Do not touch other sections.
2. Look at the parent folder of `<submodule-dir>` (for the default path, `tools/`). If it is now empty, tell the user and ask before deleting it. Never delete a parent folder that still holds other files.

Report `git status --short`.

If the manager is a plain clone and not a submodule, do not delete it unasked: it is the user's directory. Tell the user that it is no longer needed and let the user delete it.

## Step 6: Restore the normal OpenCode configuration

The generated files `.opencode/opencode.jsonc` and the root `opencode.jsonc` that carry the line `// ai-agent-manager:generated` are removed in Step 4. With them gone, the provider limit (`enabled_providers`) that the manager wrote is gone, and OpenCode runs with its normal configuration again. A root `opencode.jsonc` without that line is foreign and was not touched. The plugin `.opencode/plugins/ai-agent-manager.js` is removed too. Tell the user to restart OpenCode.

## Step 7: Clean up the host's own settings

Offer these changes and make them only with the user's agreement, naming the files:

- Remove the exclusions that were added at install time to the host's own linter, formatter and test settings (the submodule folder, `scripts/ai`, `.opencode/plugins/ai-agent-manager.js`, `tests/ai`).
- Remove the line about the manager rules that was added to `AGENTS.md`, if the user agreed to it at install time.
- `.opencode/local.json`: because the managed `.gitignore` block is gone, add it to the host's own `.gitignore` or delete it, as the user decides.
- Delete the project's own agents, registries or profiles only if the user asks for it explicitly.

## Step 8: Verify

```text
git status --short
```

Check that no manager files are left except those that were kept on purpose: the lock file `.opencode/ai-agent-manager.lock.json` and `.opencode/ai-agent-bootstrap.mjs` are gone, `scripts/ai` is gone except changed files that were kept and named, and the managed blocks of `.gitignore` and `.gitattributes` are gone (a `.gitattributes` that held only the block is deleted). List what is left from the plan (`keep` lines). Then, if OpenCode is installed, check that it starts with its normal configuration (for example `opencode debug config`) and report the result. If something does not match, report the exact output and do not repair it by deleting more.

## Step 9: Final report

Summarize: what was removed, what was kept and why, where the exported statistics are (`<export-file>`), the state of the submodule, the list of changed files (`git status --short`), and what the user can still do by hand. Remind the user that the changes are not committed. Do not commit and do not push. Then go back to the development task the user gave you.
