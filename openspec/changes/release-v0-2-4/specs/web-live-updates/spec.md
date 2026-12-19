## ADDED Requirements

### Requirement: Live updates through Server-Sent Events

The web panel SHALL offer a Server-Sent Events stream on its existing local server that tells open pages which data changed (agents, slots and queue, statistics, errors and fallback, settings, proposals), so that a page refreshes only the affected data without a reload. The stream SHALL carry no secret, no token and no file content, SHALL need the same token header, Host and cross-site checks as every other panel request, and SHALL NOT accept a credential in the URL.

#### Scenario: Unauthorized stream

- **WHEN** a request for the stream has no token, a wrong token, a foreign Host or only a token in the query string
- **THEN** it is refused with status 403 and no stream is opened

#### Scenario: Data change

- **WHEN** a statistics record is written while a page is open
- **THEN** the stream sends one invalidation of the `stats` topic, and only the page parts that show statistics are refreshed

### Requirement: Reconnect, heartbeat and fallback

The stream SHALL send a heartbeat, the client SHALL reconnect with backoff, resynchronize from the last event id or a full refresh after a lost connection, and fall back to light polling of a cheap change-counter endpoint while the stream is not available. The existing HTTP API for every control operation SHALL stay unchanged.

#### Scenario: Server restart

- **WHEN** the panel server is restarted while a page is open
- **THEN** the page shows that it is reconnecting, polls meanwhile, and after the stream returns it refreshes the data that changed

### Requirement: No extra work per event

An event SHALL NOT start a request to an AI model and SHALL NOT start `opencode models`. Invalidations of one topic SHALL be coalesced, and charts SHALL be redrawn at most once per few seconds. Closing a page or the server SHALL release the connection, the watchers and the timers.

#### Scenario: Burst of changes

- **WHEN** many statistics records are written within one second
- **THEN** the page receives a bounded number of invalidations and no OpenCode process is started

### Requirement: Page state is kept

A live refresh SHALL NOT reset filters, the scroll position or values that the user typed, and the page SHALL show the connection state and the time of the last data update in English and Ukrainian.

#### Scenario: Typing during a refresh

- **WHEN** the user edits a setting field and a settings invalidation arrives
- **THEN** the field keeps the typed value and the page says that the value changed elsewhere

### Requirement: Connection indicator

The header SHALL show a compact icon for the connection to the local panel server (online, connecting, polling, offline, unknown), not by colour alone, and the latency in milliseconds. A popover SHALL show the state, transport, latency, last heartbeat, last data update and version, and say that it covers the panel server only.

#### Scenario: Server restart

- **WHEN** the panel server is stopped and started again while a page is open
- **THEN** the icon goes through reconnecting to online without a page reload, and the latency is measured again

#### Scenario: Wake from sleep

- **WHEN** a timer tick arrives much later than expected or the page becomes visible again
- **THEN** the stale stream is replaced, the data is resynchronized and the latency is measured again

### Requirement: Latency is a round trip

The latency SHALL be the round-trip time of a light local request and SHALL NOT be derived from the interval between heartbeats. The indicator SHALL NOT open a second stream, add a timer, start an AI request or start an OpenCode process.

#### Scenario: Idle stream

- **WHEN** the page stays in the online state for a minute
- **THEN** at most a few light local requests are made and exactly one stream is open

### Requirement: Logo and favicon

The panel SHALL ship an original SVG logo (a central coordinator and four connected sub-agents, blue and green) as `favicon.svg`, a `favicon.ico` for compatibility and the logo in the header and in both README files, without an external library or a CDN, readable in the light and the dark theme.

#### Scenario: Favicon request

- **WHEN** a browser opens the panel
- **THEN** `/favicon.svg` and `/favicon.ico` are served without a token and without a 404 in the console
