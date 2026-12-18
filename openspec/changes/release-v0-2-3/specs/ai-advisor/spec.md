## ADDED Requirements

### Requirement: Advisor uses the user's real OpenCode providers

The advisor SHALL run with the user's real OpenCode global configuration, plugins and authorization, so that every provider and model the user can already use is available, subject to the active profile and the existing safety checks. The manager SHALL NOT copy secrets or tokens.

#### Scenario: Provider defined only globally

- **WHEN** a model belongs to a provider that exists only in the global OpenCode configuration and the profile allows it
- **THEN** the advisor can use it

### Requirement: Tool-less advisor despite a permissive global configuration

The advisor SHALL stay without tools in an empty working directory even when the global configuration allows tools or defines MCP servers, by overriding agent, permission and tool settings with the highest-precedence channel.

#### Scenario: Planted permissive configuration

- **WHEN** a global configuration allows `bash` for every agent
- **THEN** the advisor request to the provider still carries no tools
