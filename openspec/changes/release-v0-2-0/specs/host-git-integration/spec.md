## ADDED Requirements

### Requirement: Pinned host integration

A host project in `pinned` mode SHALL track the lock file (version, commit, remote, checksums), the bootstrap script, and its own agents, settings, profiles, `AGENTS.md` and OpenSpec, and SHALL NOT track the restorable engine files, generated configuration, runtime files, statistics, caches, logs, local overrides or secrets. The managed `.gitignore` block SHALL list exactly those ignored paths and SHALL NOT ignore the whole `.opencode` folder.

#### Scenario: New host

- **WHEN** `install --from` runs in a host without a lock file
- **THEN** the lock records `gitMode: pinned`, the block lists the restorable engine paths, and `package.json` gets the script `ai:prepare`

#### Scenario: Host with a v0.1.0 lock

- **WHEN** `install --from` updates a host whose lock has no `gitMode`
- **THEN** the mode stays `vendored`, the ignore block is unchanged and no file is untracked

### Requirement: Verified bootstrap

The bootstrap script SHALL restore the pinned version on a clean checkout without a local manager folder. It SHALL verify the commit, the tag, the manifest version and the sha256 of every managed file before anything is written, SHALL never download an unpinned latest version, SHALL never run an unverified script and SHALL never install a Git hook.

#### Scenario: Clean checkout

- **WHEN** the host is cloned on a new machine and `node .opencode/ai-agent-bootstrap.mjs` runs
- **THEN** the pinned version is fetched, verified and installed, local configuration is generated, and a second run changes nothing

#### Scenario: Mismatch

- **WHEN** the commit or a checksum differs from the lock
- **THEN** the bootstrap stops with exit code 1 before it writes a file

### Requirement: Safe stop of tracking

`ai-agent git untrack` SHALL be a dry run unless `--yes` is given. With `--yes` it SHALL check that the bootstrap exists, that the lock is complete, that no restorable file differs from the lock and that the pinned source can be verified, SHALL back up the list and the files, SHALL run `git rm --cached` for restorable and generated files only, SHALL keep every file on disk and SHALL NOT commit.

#### Scenario: Locally modified engine file

- **WHEN** a restorable file differs from the lock
- **THEN** the command refuses and changes nothing

#### Scenario: Project-owned files

- **WHEN** untracking succeeds
- **THEN** agents, settings, profiles, `AGENTS.md` and OpenSpec files stay tracked and unchanged
