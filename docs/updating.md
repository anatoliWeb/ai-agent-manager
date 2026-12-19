# Updating

Українська: [uk/updating.md](uk/updating.md)

There is no automatic update. You choose the version and run the command, or you give an AI coding agent the short prompt:

```text
Update AI Agent Manager in this project. Follow the instructions at https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/UPDATE.en.md
```

The instructions [../prompts/UPDATE.en.md](../prompts/UPDATE.en.md) (Ukrainian: [../prompts/UPDATE.uk.md](../prompts/UPDATE.uk.md)) make the agent: read the installed version (`ai-agent version` and the lock file), list the stable tags that are newer, let you choose the target, verify the tag (annotated, reachable from `origin/main`, manifest version equals the tag) and show its commit, read the changelog between the versions (Migration notes first) and the `compat` field of the target manifest, run `doctor` before, check the tag out in the submodule and make a dry run, back up, keep the local settings and own files, install, follow the migration notes, run `doctor`, `validate` and a working check, and describe the rollback. It commits and pushes nothing without your permission.

## Update to a new release

With the manager as a submodule (the field `submodule` in the lock file):

```powershell
git -C tools/ai-agent-manager fetch --tags origin main
git -C tools/ai-agent-manager cat-file -t v0.2.1
git -C tools/ai-agent-manager rev-list -n 1 v0.2.1
git -C tools/ai-agent-manager merge-base --is-ancestor <commit-from-the-previous-command> origin/main
git -C tools/ai-agent-manager show v0.2.1:CHANGELOG.md
git -C tools/ai-agent-manager show v0.2.1:scripts/ai/manifest.json
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . doctor
git -C tools/ai-agent-manager checkout --detach v0.2.1
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version 0.2.1 --dry-run
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version 0.2.1
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . validate
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . doctor
```

(`v0.2.1` is an example tag. In the `submodule` mode the host has no `scripts/ai`, so every command runs from the submodule with `--root .`; in the copy modes `node scripts/ai/ai-agent.mjs <command>` works.) In that mode the real install rewrites only the lock file, seed updates and the setup, and the installer refuses a submodule with uncommitted changes or a `HEAD` that is not the tag `v<new>`. The `compat` field of `scripts/ai/manifest.json` names the Node.js and OpenCode versions that the release supports (for example `{ "node": ">=20", "opencode": "1.x" }`); `ai-agent version` shows it. The checkout must come before the dry run, because the installer reads the new version from the source folder; `git -C <submodule-dir> checkout <old-commit>` undoes it. Commit the changed submodule pointer together with the lock file.

With another local clone:

```powershell
git -C ../ai-agent-manager fetch --tags
git -C ../ai-agent-manager checkout v0.2.1
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.1 --dry-run
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.1
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs doctor
```

Read [../CHANGELOG.md](../CHANGELOG.md) first. Compare `standardVersion` in `defaults.json`; a new major value of the configuration format can change registries or profiles. A host that uses a plain clone or the vendored copies of v0.1.0 is updated the same way with `install --from <clone>`.

What changes in the host:

- In `vendored` mode the engine files are rewritten and the host commits them with the lock file.
- In `pinned` mode `install --from` rewrites the lock file (new commit, version, hashes) and, if needed, the bootstrap. Nothing else becomes tracked. Review and commit the lock file and the bootstrap.

## Pinning

`--version <x.y.z>` refuses a clone whose manifest version differs. Use it every time. The lock file `.opencode/ai-agent-manager.lock.json` records the installed version, commit, ref, remote, `gitMode` and the sha256 of every installed file. `ai-agent version` shows it and counts managed files that were modified locally.

## Migration from v0.1.0

### What changes

- A host of v0.1.0 has a lock file without `gitMode`. After the update it stays in `vendored` mode: the engine files remain tracked by Git, as before. Nothing is untracked without your command.
- `install --from` adds the bootstrap `.opencode/ai-agent-bootstrap.mjs` and the script `ai:prepare` in `package.json`.
- The managed `.gitignore` block is regenerated from the mode.
- New settings, commands and files: [../CHANGELOG.md](../CHANGELOG.md).

### Switch to pinned mode

1. Update to v0.2.0 as above and commit the result.
2. Check the state: `node scripts/ai/ai-agent.mjs git status` lists the files by class with their Git state.
3. Make sure no engine file is changed locally: `ai-agent version` counts locally modified managed files, and `git untrack` refuses when a restorable file differs from the lock file.
4. Run the dry run: `node scripts/ai/ai-agent.mjs git untrack`.
5. Run `node scripts/ai/ai-agent.mjs git untrack --yes --from <manager-clone>` (the clone at the pinned version; the cache or a clone of the `remote` also work). The command saves a backup, runs `git rm --cached` on the restorable and generated files, sets `pinned` and rewrites the ignore block. It does not commit.
6. Check that the bootstrap works: `node .opencode/ai-agent-bootstrap.mjs --check`.
7. Review `git status` and commit the removal from the index together with the lock file.

Details of the classes and of the bootstrap: [git-integration.md](git-integration.md).

### Settings priority

| Layer, from the highest | v0.1.0                | v0.2.0                                                                |
| ----------------------- | --------------------- | --------------------------------------------------------------------- |
| User overrides          | not present           | `overrides` block of `.opencode/local.json`, only for the listed keys |
| Environment             | `AI_*`, the highest   | `AI_*`; a false `AI_STATS` or `AI_WEB_ENABLED` locks the key off      |
| `.opencode/local.json`  | above `defaults.json` | unchanged, without the `overrides` block                              |
| `defaults.json`         | lowest file           | unchanged; `stats.enabled` in it is ignored                           |
| Built-in values         | not a separate layer  | lowest; `stats.enabled` is `true`                                     |

Notes:

- A `local.json` of v0.1.0 has no `overrides` block, so every key keeps its meaning.
- An override wins over an environment variable for the keys of the table in [configuration.md](configuration.md#settings-layers), except where a lock applies. `config list` shows the source of each value.
- `use`, `provider` and `assign` keep writing the top level of `local.json`.
- The seed `defaults.json` of v0.1.0 had `stats.enabled: false` as a placeholder. In v0.2.0 the key is ignored there; an existing file can keep it without effect.

### Statistics are now on by default

In v0.1.0 statistics were collected only with `AI_STATS=1`. In v0.2.0 they are collected unless switched off. To keep them off:

- for one shell or CI job: `AI_STATS=0`;
- for this computer: `node scripts/ai/ai-agent.mjs config set stats.enabled false`.

Existing records stay until the retention period ends or `stats clear --yes`. What is recorded and what is never recorded: [statistics.md](statistics.md).

## Model levels of v0.2.4

v0.2.4 rebalances the seed model levels: `.opencode/config/models.json` (`gpt-economy` is now `gpt-5.6-luna`, and the new alias `gpt-mini` is `gpt-5.4-mini`), the five profiles in `.opencode/profiles/` and the role file `orchestrator.md` (the section "Model level and escalation"). The new assignments are in [models-and-profiles.md](models-and-profiles.md#matrix-role-x-profile). These are seed files, so:

- A seed file that you did not change is updated by `install --from`, and the roles of your host change their models with it. Read the table before you update if you rely on a model of a role.
- A seed file that you changed is kept as it is. You then keep your own levels, but you do not get the new aliases (for example `gpt-mini`, which the new profiles name) until you merge them; a profile that names an alias that your `models.json` lacks fails `ai-agent validate`. Compare with `git diff --no-index` against the files of this release and merge by hand.
- To keep your own assignment whatever the seeds do, copy the profile to a new name (for example `.opencode/profiles/my-hybrid.json` with the field `id` equal to the file name) and run `ai-agent use my-hybrid`; the update never touches a file with a name of its own. A single role is kept with `ai-agent assign <role> <alias>` (stored in `.opencode/local.json`, which an update never changes).
- `AI_MAX_AGENTS` is not changed (5 by default).

## Conflicts

- Engine files changed by the project are not overwritten. They are listed as conflicts and the command exits with 1.
- Resolve a conflict by moving your change into this repository, or by `--force`, which overwrites after a backup.
- Seed files (`.opencode/config/`, `.opencode/profiles/`, `.opencode/agents/`) are copied only when missing. A customized copy is kept; an unmodified copy is updated. To take a new seed, compare with `git diff --no-index` and merge by hand.
- Project-owned files and `.opencode/local.json` are never touched.
- Role files are seeds. A host that changed a role file keeps its own copy and does not receive new rules automatically; an existing host should not assume that its copies match this release. The rules that changed in v0.2.3 are the `*--no-index*`, `*--ext-diff*` and `*--textconv*` denies in every role, the `**/.opencode/**` and `**/scripts/ai/**` confirmations in the six editing roles, and the outcome section and the `npm run ai-agent -- task *` rule in `orchestrator.md` ([security.md](security.md#permissions)). Compare with `git diff --no-index` against the files of this release and merge them by hand.

## Backup and rollback

Before any change a backup goes to `.opencode/runtime/backups/<UTC stamp>/`. The newest 5 are kept.

```powershell
node scripts/ai/ai-agent.mjs install --rollback
node scripts/ai/ai-agent.mjs install --rollback --backup <stamp>
```

A rollback restores updated and deleted files, removes files that the install created and restores the previous lock file. A second rollback of the same backup is refused. If you changed one of those files after the install, the rollback stops and lists them; `--force` goes on after saving their current content to a `rollback-<stamp>` folder inside the same backup.

Other ways back:

- Check out the old tag in the clone and reinstall with `--force`.
- A migration to the submodule mode is undone by the same `install --rollback`: it restores the engine copies, the plugin, the lock file and the index entries.
- With a submodule, `node scripts/ai/ai-agent.mjs install --rollback` (in the `submodule` mode: `node <submodule-dir>/scripts/ai/ai-agent.mjs --root . install --rollback`) followed by `git -C <submodule-dir> checkout --detach <old-commit>` (note `<old-commit>` before the update: it is the `commit` field of the old lock file).
- In `pinned` mode restore the previous lock file from Git (`git checkout <commit> -- .opencode/ai-agent-manager.lock.json`) and run `node .opencode/ai-agent-bootstrap.mjs`.

## What `install --from` trusts

- The clone you give with `--from` is trusted code: you run its CLI. Use a clone checked out at a release tag.
- Only these folders are written: `scripts/ai`, `.opencode/plugins`, `.opencode/config`, `.opencode/profiles`, `.opencode/agents`, `tests/ai` (with `--with-tests`) and the lock file. A manifest, lock file or backup journal that names any other path is refused with exit 2.
- Symbolic links and local files such as `.env*` are never copied. When the clone is a Git repository only tracked files are copied.
- The lock file records the remote URL without credentials, and only for `http(s)`, `ssh` and `git@` remotes; a local path is never recorded.

## Adopt an older unmanaged copy

If the project already holds a hand-copied `scripts/ai` and `.opencode/plugins`:

1. Commit or stash your work so the tree is clean.
2. Run `install --from ... --version <x.y.z> --dry-run` and read the plan. Files that differ from the release are conflicts.
3. Move any real local change into this repository first. If the differences are only old versions, run `install` with `--force` (a backup is made).
4. Make sure `.opencode/plugins/` holds one plugin copy only; a second copy is refused (exit 2).
5. Run `validate` and `doctor`, then commit the lock file.
