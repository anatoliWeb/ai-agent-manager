# Updating

There is no automatic update. You choose the version and run the command.

## Update to a new release

```powershell
git -C ../ai-agent-manager fetch --tags
git -C ../ai-agent-manager checkout v0.2.0
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0 --dry-run
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs doctor
```

(`v0.2.0` is an example tag.) Read [../CHANGELOG.md](../CHANGELOG.md) first. Compare `standardVersion` in `defaults.json`; a new major value of the configuration format can change registries or profiles.

## Pinning

`--version <x.y.z>` refuses a clone whose manifest version differs. Use it every time. The lock file `.opencode/ai-agent-manager.lock.json` records the installed version, commit, ref, remote and the sha256 of every installed file. `ai-agent version` shows it and counts managed files that were modified locally.

## Conflicts

- Engine files changed by the project are not overwritten. They are listed as conflicts and the command exits with 1.
- Resolve a conflict by moving your change into this repository, or by `--force`, which overwrites after a backup.
- Seed files (`.opencode/config/`, `.opencode/profiles/`, `.opencode/agents/`) are copied only when missing. A customized copy is kept; an unmodified copy is updated. To take a new seed, compare with `git diff --no-index` and merge by hand.
- Project-owned files and `.opencode/local.json` are never touched.

## Backup and rollback

Before any change a backup goes to `.opencode/runtime/backups/<UTC stamp>/`. The newest 5 are kept.

```powershell
node scripts/ai/ai-agent.mjs install --rollback
node scripts/ai/ai-agent.mjs install --rollback --backup <stamp>
```

A rollback restores updated and deleted files, removes files that the install created and restores the previous lock file. A second rollback of the same backup is refused. If you changed one of those files after the install, the rollback stops and lists them; `--force` goes on after saving their current content to a `rollback-<stamp>` folder inside the same backup.

Another way back: check out the old tag in the clone and reinstall with `--force`.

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
