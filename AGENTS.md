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
