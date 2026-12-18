# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/), and versions follow [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-18

First standalone release. The code was extracted from a private project and has no dependency on it.

### Added

- Command line `node scripts/ai/ai-agent.mjs` (`npm run ai-agent --`) with the commands `status`, `profiles`, `agents`, `models`, `providers`, `doctor`, `validate`, `use`, `provider enable|disable`, `assign`, `apply`, `install`, `uninstall`, `run`, `resume`, `mark`, `marked`, `slots`, `stats` and `version`.
- Provider-independent registries: roles (`agents.json`), model aliases (`models.json`), providers (`providers.json`) and shared settings (`defaults.json`). GPT and Claude are the seed entries.
- Role files in `.opencode/agents/` with permissions and no model names.
- Profiles `hybrid`, `gpt-only`, `claude-only`, `economy` and `quality`, with a failover rule per profile.
- Modes `lite` (default) and `supervised`. The supervised mode runs its own loopback-only `opencode serve`, switches to the other allowed provider in the same session, and supports `resume`.
- Circuit breaker, provider cooldown and error classification for provider failures.
- Agent limit (`AI_MAX_AGENTS`, default 5) with a FIFO queue, and per-file leases for `edit`, `write` and `apply_patch`.
- Optional usage statistics, enabled only by `AI_STATS=1`, with retention and size limits. Cost, prompts, responses, headers and file contents are never recorded.
- OpenCode plugin `.opencode/plugins/ai-agent-manager.js`.
- Adapter for OpenCode V1 (tested with 1.18.3), isolated in `scripts/ai/lib/adapter/`.
- `install --from <clone> --version <x.y.z>` installs the engine into another project, with a lock file, backups, `--dry-run`, `--force`, `--with-tests`, `--no-setup` and `install --rollback`.
- Documentation in English (`README.md`, `docs/`) and Ukrainian (`docs/uk/`), and `.env.example`.

### Notes

- `standardVersion` `1.1.0` in `.opencode/config/defaults.json` is the version of the configuration format. It is separate from the release version.
- Not verified: native Linux and macOS, the interactive TUI, real paid provider requests.
- Known limitations are listed in [README.md](README.md#limitations).

[0.1.0]: https://github.com/anatoliWeb/ai-agent-manager/releases/tag/v0.1.0
