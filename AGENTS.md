# Rules for agents working on this repository

This repository is the public source of ai-agent-manager. These rules are for people and agents who change it.

## Architecture

- The engine (`scripts/ai/**`, `.opencode/plugins/**`) must stay project- and vendor-independent. It must not contain project paths, project names, or model and vendor names. `tests/ai/portability.test.mjs` checks this.
- Providers are data in `.opencode/config/providers.json`. GPT and Claude are seed entries, not assumptions in code.
- Role files in `.opencode/agents/` must not name a model or a provider. Change models only in `.opencode/config/models.json`, then run `node scripts/ai/ai-agent.mjs validate`.
- The OpenCode-specific code lives in `scripts/ai/lib/adapter/`. A new OpenCode generation gets a new adapter.
- The engine has no runtime dependencies. Do not add one without a task.
- Do not add cost or subscription accounting. Statistics never record cost, prompts, responses, headers or file contents.
- Do not widen role permissions from a profile.

## Scope

- The web panel is the optional component described in `openspec/changes/release-v0-2-0`; it stays dependency-free and loopback-only. No adaptive routing in this repository until an OpenSpec task exists for it.
- Keep a global limit for several coordinators, new adapters and new commands as separate tasks.

## Developing this repository with the manager

This repository runs its own engine (`scripts/ai`) and its own plugin (`.opencode/plugins/ai-agent-manager.js`). It is never connected to itself as a Git submodule, a copy or a lock file. The agents are the role files in `.opencode/agents/`; the models come from the active profile.

- One-time setup on a computer (the files are ignored by Git): `npm run ai-agent -- use economy`, then `npm run ai-agent -- doctor`. This writes `.opencode/local.json` (profile `economy`) and the generated `.opencode/opencode.jsonc` that gives every role its model. Check what runs with `npm run ai-agent -- status`.
- Start a session with `npm run ai-agent -- run` (Lite mode, OpenCode 1.x; the primary agent is `orchestrator`). Add `--supervised` only when automatic fallback and resume are needed. OpenCode Desktop and CLI 2.x do not load the plugin: they get the role models from the generated file, but not the agent limit, file leases, statistics and fallback. In Desktop pick the agent `orchestrator` yourself and do not leave the default `build` agent on a strong model.
- A change of profile or model applies to the next session. Do not restart a session that is running a task for that reason.
- Default level: `economy` (Luna, Haiku, Mini; the coordinator and the reviewer on Terra, the architect and the security role on Sonnet). Use Sonnet, Terra, Opus or Astra only for a stated reason: a cross-module design, a security-sensitive change, an independent review, a root cause that a cheaper model did not find. Opus and Astra are for critical architecture decisions, hard audits and independent acceptance.
- Escalate by role and only on request: `npm run ai-agent -- run --escalate <role>`. The coordinator recommends it with the reason in one or two sentences and the user confirms; nobody moves a role up silently, and a fallback never moves up. If the stronger model did not help, go back.
- Parallel agents: at most 5 including the coordinator (`AI_MAX_AGENTS`, default 5), and only as many as the work needs. Give each agent its own files. Delegate mechanical work (documents, Git, tests, configuration) to the economy roles.
- Statistics are on. Record the result of each OpenSpec task with `npm run ai-agent -- task begin|accept|reject|fail`; a finished answer is not an acceptance. Change a level only on `npm run ai-agent -- analytics recommend` with enough decided tasks; without data write no percentage of saving.

## Secrets and local files

- Never commit secrets, tokens, personal data, e-mail addresses, absolute user paths or private URLs. Use placeholders such as `<project>`, `/path/to/project` and `example.invalid`.
- Never commit `.opencode/runtime/`, `.opencode/local.json` or the generated `.opencode/opencode.jsonc`.

## Before a commit

```powershell
npm test
npx eslint .
npx prettier --check .
openspec validate --all --strict
```

- Run `npm run test:integration` with `AI_INTEGRATION=1` when you change the supervisor, the plugin or the adapter.
- Do not close a task without evidence: a test, a command output or a commit.
- Documentation: English in `README.md` and `docs/*.md`; Ukrainian in `docs/uk/`. Save Markdown as UTF-8 without a byte order mark.
- The Ukrainian README is `README.uk.md`. Both README files start with a language switch line.
- Do not push or rewrite history without the owner's permission.
