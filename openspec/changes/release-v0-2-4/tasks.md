## 1. Model levels

- [x] 1.1 List the real OpenCode models and check Luna, Haiku, Mini, Sonnet, Terra, Opus and Astra (no invented ids). Evidence: `opencode models`, `ai-agent models --check` (all 7 aliases listed).
- [x] 1.2 Reassign the 14 roles in the five profiles by level; hybrid is the balanced economical default. Evidence: `tests/ai/profiles-tiers.test.mjs`.
- [x] 1.3 Fallback never goes up; sibling alias first. Evidence: `profiles-tiers.test.mjs`, `router.test.mjs`.
- [x] 1.4 Escalation on request for complex tasks; the coordinator recommends. Evidence: `orchestrator.md`, escalation tests.
- [x] 1.5 Registry validates `roles` and `escalation` separately. Evidence: `profiles-tiers.test.mjs`.
- [x] 1.6 No percentage of saving without statistics. Evidence: `ai-agent analytics recommend` answers "Not enough data".

## 2. Development of the manager itself

- [x] 2.1 Profile `economy` applied locally, rules in `AGENTS.md`, generated root file ignored.

## 3. Live updates of the web panel

- [x] 3.1 Protected SSE endpoint (token header, Host and cross-site checks, no credential in the URL).
- [x] 3.2 Topics, change counters, coalescing, heartbeat, resume and resync; connection cap and cleanup.
- [x] 3.3 Client: reconnect with backoff, polling fallback, connection indicator, last update time, English and Ukrainian.
- [x] 3.4 Pages refresh in place without losing filters, scroll position or typed values; throttled charts.
- [x] 3.5 No AI request and no `opencode models` per event; HTTP API unchanged.
- [x] 3.6 Tests and a check in a real browser.

## 4. Release

- [ ] 4.1 Tests, lint, format, OpenSpec, clean-clone audit.
- [ ] 4.2 Tag v0.2.4, push without force, GitHub Release v0.2.4 (Latest).
- [ ] 4.3 First host updated through the submodule, local commit, no push.
