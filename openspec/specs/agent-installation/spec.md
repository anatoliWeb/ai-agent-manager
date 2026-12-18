# agent-installation Specification

## Purpose

Connect the manager to another project from a local clone, pinned to a version, repeatable, updatable and reversible, with plain files and checksums only.

## Requirements

### Requirement: Install from a local clone

`ai-agent install --from <dir>` SHALL copy the managed files of the manager (engine and plugin; tests only with `--with-tests`) and the seed files (registries, profiles, roles) from the clone into the project selected by `--root`, and SHALL record the version, commit, tag, remote and the sha256 of every installed file in `.opencode/ai-agent-manager.lock.json` without absolute paths or timestamps.

#### Scenario: Fresh install

- **WHEN** the command runs against a project that has no manager files
- **THEN** the managed and seed files are created, the lock file lists them with their hashes, and the normal setup (ignore block, `ai-agent` script, generated configuration) runs once

#### Scenario: Pinned version

- **WHEN** `--version 0.1.0` is given and the clone has another version
- **THEN** the command fails with exit code 2 and writes nothing

### Requirement: Repeatable and non-destructive

Running the command again SHALL change nothing, and the project's own changes SHALL never be overwritten silently.

#### Scenario: Second run

- **WHEN** the command runs twice with the same source
- **THEN** the second run reports only unchanged files and the lock file stays byte-identical

#### Scenario: Locally modified managed file

- **WHEN** a managed file differs from the version recorded in the lock file
- **THEN** it is reported as a conflict and skipped with exit code 1 unless `--force` is given, in which case it is overwritten after a backup

#### Scenario: Project-owned files

- **WHEN** the project has its own agents, profiles or `.opencode/local.json`
- **THEN** they are never changed, and a customized seed file is kept while an unmodified one is updated

### Requirement: Backup, rollback and plan

Before any change the command SHALL back up every file it would change or delete, SHALL keep the five newest backups, and SHALL offer `--dry-run` and `--rollback`.

#### Scenario: Rollback

- **WHEN** `ai-agent install --rollback` runs after an update
- **THEN** updated and deleted files are restored, created files are removed, the previous lock file is restored, and a second rollback of the same backup is refused

#### Scenario: Rollback after later edits

- **WHEN** a file that the rollback would restore or delete was changed after the install
- **THEN** the rollback stops with exit code 2 and lists the files; with `--force` it first saves their current content next to the backup

#### Scenario: Untrusted paths

- **WHEN** the manifest, the lock file or a backup journal names a path outside the manager folders
- **THEN** the command fails with exit code 2 and changes nothing

#### Scenario: Dry run

- **WHEN** `--dry-run` is given
- **THEN** the plan is printed and no file or backup is written

### Requirement: One active copy

The command SHALL refuse to install when another file in `.opencode/plugins/` would run a second copy of the manager plugin, and SHALL refuse to adopt an unmanaged older engine copy without `--force`.

#### Scenario: Two plugin copies

- **WHEN** a second plugin file that imports the manager engine exists
- **THEN** the command fails with exit code 2 and lists the files; `--force` does not bypass this check

### Requirement: Installed version is visible

`ai-agent version` SHALL print the installed version, the source recorded in the lock file and the number of managed files that differ from the lock file.

#### Scenario: No lock file

- **WHEN** the project was not installed from a clone
- **THEN** the version of the manifest is printed together with `not installed from a clone`
