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
