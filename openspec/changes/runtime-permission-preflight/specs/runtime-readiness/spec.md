## ADDED Requirements

### Requirement: Preflight blocks unready execution

Before sending a model prompt in supervised mode, the manager SHALL verify that the OpenCode runtime is in the project workspace, has required developer tools and that the effective coordinator and implementation-role permissions allow the requested safe operations. Missing required tools or unresolved permission rules SHALL fail before model work starts.

#### Scenario: Wrong working directory

- **WHEN** the shell runtime reports a directory other than the project root
- **THEN** preflight reports the expected and actual directory and sends no model prompt

#### Scenario: Missing Git in WSL

- **WHEN** OpenCode runs in WSL and Git is not available in that runtime's PATH
- **THEN** preflight reports a runtime-tool failure and sends no model prompt

#### Scenario: Permission asks

- **WHEN** an implementation role's effective permissions ask for a required safe build or test command
- **THEN** preflight reports the role and command category and sends no model prompt

### Requirement: Stop on permission rejection

When any session in a supervised session family requests an unresolved permission, the manager SHALL reject it at most once, abort the session family, report a non-provider failure, and SHALL NOT retry or switch providers for that failure.

#### Scenario: Repeated blocked tool calls

- **WHEN** the model emits multiple permission requests after the first request is rejected
- **THEN** the manager makes no further rejection requests or model attempts, aborts the family and releases all slots and leases

### Requirement: Least privilege for implementation roles

Implementation roles SHALL keep a non-allow default for shell commands. They MAY allow explicit read-only Git inspection and bounded project build/test commands. Destructive operations, force pushes, history rewrites and operations requiring approval SHALL remain denied or ask.

#### Scenario: Dangerous command

- **WHEN** an implementation role attempts a destructive shell command
- **THEN** the effective permission remains deny
