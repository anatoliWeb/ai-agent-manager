# Release v0.2.4

## Why

Most roles of the seed profiles ran on a model stronger than their work needs, which empties the provider limits quickly. The main purpose of the manager is to use models efficiently, so the default must be a balanced economical profile and a stronger model must be a stated choice. Separately, the web panel shows data only after a reload or a manual refresh.

## What Changes

- Three levels of models (economy, standard, strong) with the real OpenCode ids checked on 2026-12-19: Luna and Mini (`gpt-5.6-luna`, `gpt-5.4-mini`) and Haiku (`claude-haiku-5-5`) for everyday work, Terra (`gpt-6.1-terra`) and Sonnet (`claude-sonnet-5-5`) for coordination, planning and implementation, Astra (`gpt-6.3-astra`) and Opus (`claude-opus-5-5`) only for architecture, security audit and independent review.
- The profiles `hybrid` (balanced economical default), `economy`, `quality`, `gpt-only` and `claude-only` are reassigned for all 14 roles; escalation to a stronger model exists only on request.
- A fallback never moves to a stronger model; a sibling alias of the same provider and level is tried first.
- The coordinator recommends escalation, the user confirms.
- The registry check validates the escalation maps and the roles separately (a wrong alias in `roles` was hidden by a same-named escalation entry).
- The manager repository is developed with its own engine (profile `economy`), without a submodule.
- Live updates of the web panel through Server-Sent Events on the existing local server, with heartbeat, reconnect, resync, a polling fallback, a connection indicator and the time of the last update. The HTTP API stays unchanged, so v0.2.3 clients and scripts keep working.

## Impact

Seed files `.opencode/config/models.json`, `.opencode/profiles/*.json`, the role file `.opencode/agents/orchestrator.md`, `scripts/ai/lib/router.mjs`, `scripts/ai/lib/registry.mjs`, the web server and the panel pages, documentation, `AGENTS.md`. Hosts keep customised seed files and their own assignments; unmodified seed files are updated. No new dependency, no WebSocket, no second server.

## Out of Scope

New commands or subsystems, a percentage of saving without statistics (there are no decided tasks to compare yet), cost accounting.
