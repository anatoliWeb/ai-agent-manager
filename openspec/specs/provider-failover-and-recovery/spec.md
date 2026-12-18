# provider-failover-and-recovery Specification

## Purpose

Keep development going when one allowed provider fails, without leaving the profile's limits, repeating finished work or hiding what actually happened.

## Requirements

### Requirement: Provider errors are classified, project errors are not

The classifier SHALL map OpenCode errors to `quota`, `rate_limit`, `auth`, `model_unavailable`, `network`, `timeout`, `server`, `context_overflow`, `aborted` or `unknown`. An error that is not attributable to a provider (`unknown`, `aborted`, a failed test, a tool error or a code error) SHALL NOT change provider health.

#### Scenario: Rate limit

- **WHEN** an error carries status 429
- **THEN** the class is `rate_limit` and the provider enters cooldown after the configured retries

#### Scenario: Authentication failure

- **WHEN** an error is a provider authentication error or status 401
- **THEN** the class is `auth`, the provider opens immediately and the status output tells the user to log in again

#### Scenario: One model is gone

- **WHEN** the error says the model does not exist or is not allowed
- **THEN** only that model is marked unavailable and a sibling alias of the same provider is tried first

### Requirement: Circuit breaker with bounded retries

A provider SHALL open after its class threshold of consecutive failures, stay open for the cooldown, then become half-open so that the next real request is the probe. The number of switches per task SHALL be limited by `AI_MAX_RETRIES`, and a provider that failed in a task SHALL NOT be selected again in that task.

#### Scenario: No ping-pong

- **WHEN** GPT fails, Claude then fails in the same task
- **THEN** the manager does not return to GPT and pauses with the saved state

#### Scenario: No synthetic probes

- **WHEN** a provider is open and its cooldown has not ended
- **THEN** the manager sends no request to it

### Requirement: Automatic fallback respects profile limits

On a provider failure in a profile with failover `switch`, new tasks of all roles SHALL move to the other allowed provider and the status SHALL show the configured and the effective profile separately. In a profile with failover `pause`, the manager SHALL stop and keep the state.

#### Scenario: Claude fails in hybrid

- **WHEN** Claude is open in `hybrid`
- **THEN** every role resolves to a GPT alias, `effectiveProfile` is `gpt-only`, `configuredProfile` stays `hybrid`, and the repository files are unchanged

#### Scenario: Both providers fail

- **WHEN** every allowed provider is open
- **THEN** the manager pauses, writes the session record and starts no paid fallback provider

### Requirement: Recovery on a safe boundary

When a cooldown ends, the provider SHALL become half-open, and the original assignment SHALL return at the next task boundary after a successful request. A running task SHALL NOT be interrupted.

#### Scenario: Provider recovers

- **WHEN** Claude's cooldown has ended and a request on it succeeds
- **THEN** Claude is closed, the effective profile returns to `hybrid`, and the log records the recovery

### Requirement: Supervised main agent and resume

`ai-agent run --headless` SHALL run OpenCode in a supervising process, read the JSON event stream, treat a `type:"error"` event as failure regardless of the exit code, switch the model and resume the same session. It SHALL NOT claim an automatic switch of an interactive session unless the integration test proves it.

#### Scenario: Main agent model fails

- **WHEN** the main agent's model returns a provider error during a headless run
- **THEN** the supervisor classifies it, updates health, regenerates the configuration and continues the session with the next allowed model

#### Scenario: Subagent model fails

- **WHEN** a subagent's model fails and the main agent's model works
- **THEN** the failure is recorded against the subagent's model and provider, and the next launch applies the changed assignment

#### Scenario: Resume after restart

- **WHEN** `ai-agent resume` runs after an interrupted cycle
- **THEN** it reads the session record, continues the same OpenCode session with a prompt that lists the completed markers and the `git status` file names so the agent inspects the working tree first, and does not repeat a recorded side effect (commit, migration, external request)

### Requirement: No leak and no unauthorized provider

Logs and state SHALL NOT contain prompts, API keys, tokens, headers or response bodies. The manager SHALL NOT enable a provider outside the profile's allowed set and SHALL NOT enable a third-party paid provider without an explicit user setting.

#### Scenario: Log redaction

- **WHEN** an error text contains a token-like value
- **THEN** the value is replaced by a marker before it is written
