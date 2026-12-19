# Runtime and permission preflight

## Why

An OpenCode supervised run can spend tokens after the coordinator or a child agent receives repeated permission rejections or tries to use unavailable runtime tools. The supervisor currently rejects permission requests but may continue the model session, allowing repeated blocked calls. A WSL OpenCode runtime can also lack Git or Node even when those tools exist on the host.

## What Changes

- Stop a supervised session on the first permission request, reject it once, abort the session family and report a permission/runtime failure without provider fallback or provider-health penalties.
- Add a deterministic preflight for the actual OpenCode runtime and effective role permissions before any model prompt is sent.
- Keep role permissions default-deny/ask and add only explicit, non-destructive read/build/test command patterns for implementation roles. Preserve explicit denials for destructive Git and shell operations.
- Document WSL runtime prerequisites and the exact host-side correction when tools such as Git or Node are missing.

## Impact

Supervisor, role seed permissions, CLI preflight, tests and English/Ukrainian documentation. No new dependency, model request or provider-specific logic.

## Out of Scope

Changing host-project files, installing operating-system packages, disabling OpenCode permissions globally, or running a production task.
