## ADDED Requirements

### Requirement: Optional local web panel

The manager SHALL offer an optional web panel that is part of this repository, needs no npm dependency and is off unless `web.enabled` is true (`AI_WEB_ENABLED=1` or a user override). `ai-agent web start|stop|status|open` SHALL control it.

#### Scenario: Panel disabled

- **WHEN** `web.enabled` is false and the user runs `ai-agent web start`
- **THEN** nothing is started, the command prints how to enable it and exits with code 2

#### Scenario: Locked off by the environment

- **WHEN** `AI_WEB_ENABLED=0` is set and the user tries `ai-agent config set web.enabled true`
- **THEN** the command fails with exit code 2 and names the environment variable

### Requirement: Automatic free port

The panel SHALL try `web.port` first and, when `web.autoPort` is true, the next free ports after an `EADDRINUSE` or `EACCES` error, at most 20 further ports. It SHALL NOT change the configured value, SHALL NOT stop a foreign process and SHALL store the actual port only in the ignored runtime file `.opencode/runtime/web.json`.

#### Scenario: Preferred port is busy

- **WHEN** another process listens on the configured port
- **THEN** the panel starts on the next free port, the foreign listener keeps running, `web status` shows the actual address and the configured value is unchanged

#### Scenario: Automatic port off

- **WHEN** the configured port is busy and `web.autoPort` is false
- **THEN** the start fails with a readable message and exit code 1, without a crash

#### Scenario: Two projects

- **WHEN** two projects start their panels at the same time
- **THEN** each panel has its own instance id, runtime file and port

### Requirement: Single instance and verified start

`web start` SHALL reuse a running panel of the same project, and after a new start SHALL check the health endpoint of its own server before it reports the address. `web stop` SHALL end only its own server through an authenticated request and SHALL never kill a process by pid.

#### Scenario: Second start

- **WHEN** the panel runs and the user runs `web start` again
- **THEN** the same address is printed and no second server starts

#### Scenario: Stale runtime file

- **WHEN** `web.json` names a dead process
- **THEN** the file is removed and a new panel starts

### Requirement: Local-only access and request protection

The panel SHALL bind only to a loopback address, SHALL reject requests with a foreign `Host` header, SHALL require a per-run token, a matching `Origin` and a JSON content type for every change, SHALL limit the body to 64 KiB, SHALL accept no file path, URL or command from a request, SHALL NOT send telemetry and SHALL NOT expose secrets, environment values or file contents.

#### Scenario: Non-loopback host

- **WHEN** `web.host` is `0.0.0.0`
- **THEN** the panel refuses to start

#### Scenario: Cross-origin change

- **WHEN** a request with a foreign `Origin` or without the token tries to change a setting
- **THEN** it is rejected with 403 and nothing changes

#### Scenario: Destructive action

- **WHEN** a client asks to clear statistics or runtime state without `confirm`
- **THEN** the request is rejected and nothing is deleted

### Requirement: Honest pages

The panel SHALL provide the pages Dashboard, Agents, Profiles, Statistics, Sessions and Queue, and Settings, in English and Ukrainian with the choice remembered in the browser. A value that is not available SHALL be shown as not available and the panel SHALL contain no demo data.

#### Scenario: OpenCode not reachable

- **WHEN** the list of providers or models cannot be read
- **THEN** the dashboard shows that the list is not available with the reason

#### Scenario: Setting wins by environment

- **WHEN** an environment variable determines a value that the user edits in the panel
- **THEN** the page shows the source and the lock instead of silently ignoring the edit
