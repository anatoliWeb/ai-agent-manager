## ADDED Requirements

### Requirement: Verified compatibility statement

The documentation SHALL state, per OpenCode generation and surface (CLI 1.x, Desktop, CLI 2.x, interactive TUI), which manager features were run and which were not. The manager SHALL NOT claim interactive or automatic fallback support that was not confirmed, SHALL NOT upgrade or downgrade OpenCode, and SHALL refuse unsupported generations with an exact message.

#### Scenario: Unsupported generation

- **WHEN** the installed OpenCode generation has no adapter
- **THEN** `doctor` and `apply` say so and name the supported range
