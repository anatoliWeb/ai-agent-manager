# AI Advisor

Українська: [uk/advisor.md](uk/advisor.md)

The AI Advisor is an optional helper that turns the numbers of [analytics.md](analytics.md) into proposals for the model assignment of roles. It is off by default. It never runs in the background: it runs only when you type a command or click a button. Every change is a proposal that you preview, confirm, apply and can roll back. The advisor changes nothing by itself.

## Enable

The advisor needs two keys. Both must be on:

- `analytics.enabled` (`AI_ANALYTICS`), on by default;
- `advisor.enabled` (`AI_ADVISOR_ENABLED`), off by default.

One more setting is optional: `advisor.projectProviders` (`AI_ADVISOR_PROJECT_PROVIDERS`, off by default) lets the advisor use provider entries that only the host project defines (see below).

```powershell
node scripts/ai/ai-agent.mjs config set advisor.enabled true
```

If a key is off, the commands `analyze`, `recommend`, `propose`, `preview` and `apply` refuse with exit code 2 and say which key to switch on. Reading and undoing still work when the advisor is off: `list`, `show`, `reject` and `rollback` need neither key, so you can always inspect and roll back a proposal that was applied earlier.

The AI actions `analyze` and `recommend` also need statistics (`stats.enabled`): with statistics off they are refused with the code `stats-disabled`, because the model has nothing current to analyse. The deterministic `propose` and reading proposals keep working when statistics are off (they use the records that are already stored). `AI_ADVISOR_ENABLED` or `AI_ANALYTICS` with a false value locks the key off; `config set` and the panel cannot switch it on ([configuration.md](configuration.md#locks)). Switching the advisor off never touches the manager, fallback, profiles or the collection of statistics.

## Choose the model

The advisor uses OpenCode's own login and providers. The manager stores no key and calls no provider API. The model must satisfy all of these:

- OpenCode lists it (`opencode models`);
- its provider is allowed by the active profile, enabled and not blocked;
- the id has the form `provider/model`.

Choose it for one request with `--model <provider/model>`, or store it as the setting `advisor.model` (`AI_ADVISOR_MODEL`):

```powershell
node scripts/ai/ai-agent.mjs config set advisor.model <provider>/<model>
```

With no model chosen, an AI action stops with the message that no advisor model is chosen. If OpenCode does not list its models, no AI action runs.

## Actions

| Command                                     | What it does                                                                                                         |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `advisor analyze [--model <p/m>]`           | Asks the model for a text analysis of the aggregated numbers. Proposes no change. Calls the model.                   |
| `advisor recommend [--model <p/m>]`         | Asks the model for structured changes and stores them as a proposal. Calls the model.                                |
| `advisor propose`                           | Turns the deterministic recommendations of [analytics.md](analytics.md#recommendations) into a proposal. No AI call. |
| `advisor list`, `advisor show <id>`         | Lists the stored proposals, or shows one.                                                                            |
| `advisor preview <id>`                      | Shows the old and the new values and the expected effect. Changes nothing.                                           |
| `advisor apply <id> --yes [--allow-active]` | Applies a proposal.                                                                                                  |
| `advisor reject <id>`                       | Marks a pending proposal as rejected.                                                                                |
| `advisor rollback <id> --yes`               | Restores the values from before the proposal was applied.                                                            |

The comparison of two models is the deterministic simulator: `ai-agent analytics simulate` and the "Compare two models" block of the panel. It calls no AI.

## What is sent to the model

The model receives an allowlisted payload and nothing else:

- the aggregate rows of analytics, grouped by model and by agent: counts of tasks and results, success rate, tokens, time, retries, provider errors, fallbacks, test counts and review counts;
- the name of the active profile and its allowed providers;
- the role to alias assignments and whether each one is a profile value or a manual assignment;
- the allowed models: alias, provider, model id, tier and whether it is available now;
- the deterministic recommendations (roles, aliases, confidence, sample sizes and expected effects).

It never receives code, file contents, prompts or responses of sessions, your notes, task ids that look like paths, environment values or secrets. A test checks the payload against a list of forbidden content. A name that does not look safe is replaced by a placeholder and counted as withheld.

How the model is run: a non-interactive OpenCode call (`opencode run --format json -m <model> --title advisor-<id> --agent ai-advisor-<id>`) in an empty temporary directory, so that it can read nothing of the project. The call uses your real OpenCode setup, so every provider and model that you can already use is available:

- Your global OpenCode configuration, plugins and login load as usual. The manager does not redirect `XDG_CONFIG_HOME` or `OPENCODE_CONFIG_DIR` and copies no key or token. A model of a provider that exists only in your global configuration works when the active profile allows that provider.
- The model you choose must be listed by `opencode models` run in the same environment and the same empty folder as the call itself.
- Providers that only the host project defines are **not** passed unless you switch on `advisor.projectProviders`. When it is on, the manager reads `opencode.json`, `opencode.jsonc`, `.opencode/opencode.json` and `.opencode/opencode.jsonc` of the project and passes an entry only when all of these hold:
  - it has no literal credential: a field named like auth, authorization, pass, password, passphrase, pwd, sig, sas, jwt, session, pat, signature, cookie, bearer, secret, token, key, credential or private (also inside a section of that name) holds only `{env:NAME}` or `{file:PATH}` references; a user name in any URL (`https://token@host`), a secret query parameter (`key`, `api-key`, `apikey`, `subscription-key`, `token`, `sig`, `code`), a property name that looks like a secret, a UUID or a long token-like value outside plain-text fields (`name`, `id`, `model`, `baseURL`, `url`, `description`, `family`), and a number under a sensitive name count as credentials;
  - every `{env:NAME}` names a valid variable that is not one of the generic secrets `GITHUB_*`, `GH_*`, `GITLAB_*`, `BITBUCKET_*`, `NPM_*`, `YARN_*`, `PNPM_*`, `AWS_*`, `AZURE_*`, `GCP_*`, `GOOGLE_APPLICATION_*`, `DOCKER_*`, `SSH_*`, `SLACK_*`, `STRIPE_*`, `TWILIO_*`, `SENTRY_*`;
  - every `{file:PATH}` is a relative path that stays inside the project (no absolute path, no `~`, no `..`); it is made absolute for the call;
  - it has no `npm` or `api` field, so a project cannot make OpenCode load a package or another interface;
  - its `baseURL`, if any, belongs to a provider that OpenCode does not already know (the list comes from `opencode debug config` and `opencode models` of your own setup; an entry that gives a known provider another address is skipped, because your stored login would follow it) and is https, or plain http to a local or private address.
    Skipped entries are named with their field and the reason, never the value. Because `npm` is refused, such an entry is meant to add a key reference or models to a provider that your own configuration already defines.
- Safety rests on the highest-precedence channel, not on hiding your configuration. The manager sets the inline configuration `OPENCODE_CONFIG_CONTENT` with a dedicated agent that has no tools and denies every permission, `default_agent`, `permission: {"*": "deny"}` and `tools: {"*": false}`, and it switches off by name every MCP server found in the OpenCode configuration (the names come from `opencode debug config` of the same environment; nothing else from that output is kept).
- The agent name is unique for each run (`ai-advisor-<8 hex digits>`). A global agent of the same name would be merged with the inline one and keep some tools: measured with OpenCode 1.18.3, a global agent `ai-advisor` that allows tools still left `edit`, `webfetch` and `write` offered to a plain inline definition, and none to a unique name.
- Before the call these variables are removed: `OPENCODE_CONFIG`, `OPENCODE_CONFIG_CONTENT`, `OPENCODE_CONFIG_DIR`, `OPENCODE_PERMISSION`, `OPENCODE_TUI_CONFIG`, `OPENCODE_TEST_MANAGED_CONFIG_DIR`, `OPENCODE_TEST_HOME`, `NODE_OPTIONS`, `NODE_PATH`, `BUN_OPTIONS`; every `AI_*` variable of the manager (but `AI_SDK_*` and `AI_GATEWAY_API_KEY` stay); every variable that starts with `GITHUB_`, `GH_`, `GITLAB_`, `BITBUCKET_`, `NPM_`, `YARN_`, `PNPM_`, `AWS_`, `AZURE_`, `GCP_`, `GOOGLE_APPLICATION_`, `DOCKER_`, `SSH_`, `SLACK_`, `STRIPE_`, `TWILIO_`, `SENTRY_`; and every variable whose name ends in `_TOKEN`, `_SECRET`, `_PASSWORD` or `_PASSWD`. Names are compared without regard to case, as Windows does. A variable that an allowed project provider entry refers to with `{env:NAME}` is kept. Everything else stays, so OpenCode finds its own variables (`OPENCODE_*`, `XDG_*`, `HOME`, proxy settings) and the key of your provider (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY` and similar names that end in `_API_KEY`). OpenCode 1.18.3 does not name the variables of a provider in its model data, so the manager cannot tell more precisely. Auto-update, sharing, the import of Claude Code files and external skills are switched off.
- Before the request the manager runs `opencode debug agent <name>` with the same environment, folder and inline configuration, and requires that the effective permission rules deny every tool name it probes (the last matching rule wins) and that every entry of the agent's tool list is off. Otherwise the run stops with the code `advisor-unsafe` and nothing is sent. The same check catches a launcher that does not pass `OPENCODE_CONFIG_CONTENT` on: the manager adds the names to `WSLENV` for the WSL launcher and for a `.cmd` or `.bat` wrapper, and if the variable still does not arrive, OpenCode does not know the agent and the run is refused.
- The JSON event stream of the run is checked as well: a tool event, a tool part or a permission request fails the call, the answer is discarded and no usage is recorded.
- If `opencode debug config` cannot be read or parsed, the run is refused (`environment-unavailable`; retry) instead of going on with MCP servers that are still on. The same holds for the list of models. The inline configuration is limited to about 24 KB (the Windows environment block); a larger one is refused with `config-too-large`.
- After the run the OpenCode session it created is deleted (`opencode session delete <id>`, same environment), so the prompt and the answer do not stay in your OpenCode data. If that fails, the command prints the session id and the command to delete it by hand.
- Verified against OpenCode 1.18.3 (WSL) and a local mock provider: with a global configuration that allows `bash`, `edit`, `webfetch` and `write`, a global MCP server, a global agent and an agent file both named `ai-advisor`, a global plugin tool, a permissive configuration file in a parent folder and planted `OPENCODE_PERMISSION`, `OPENCODE_CONFIG` and `OPENCODE_CONFIG_DIR`, the only provider request carried `tools: []` and the global MCP server was not contacted.

What this does not cover:

- Your global instructions (`AGENTS.md` in the global OpenCode folder) still reach the model, as in every OpenCode run. Keep secrets out of that file.
- Your plugins run inside the call with your authority. A plugin that rewrites the configuration after it is loaded can undo these controls; none did in the tests, and the manager cannot prevent it.
- A provider that reads its key from a variable named `*_TOKEN`, `*_SECRET`, `*_PASSWORD`, `AWS_*`, `AZURE_*` or `GOOGLE_APPLICATION_*` does not get that variable; use the OpenCode login store for it.
- A machine-wide managed configuration (`/etc/opencode`, `%ProgramData%\opencode`) has the highest precedence and is not changed.
- OpenCode writes the session `advisor-<id>` while the call runs; it is deleted afterwards (see above), but a crash of the machine in between can leave it.
- The OpenCode 2.x desktop CLI was not tested with the advisor.

The call stops after 120 seconds, and Ctrl+C cancels it (under WSL the process inside WSL is stopped too). The output is limited to 1 MiB. The prompt asks for JSON only. The temporary directory is deleted afterwards.

## Proposals

A proposal is stored in `.opencode/runtime/advisor/proposals/<id>.json`, which Git ignores. It has a source (`deterministic` or `ai`), the model when the source is `ai`, a summary, a status (`pending`, `applied`, `rejected` or `rolled-back`) and a list of changes.

The only change type in this release is `assign-role`: the same effect as `ai-agent assign <role> <alias>`. Anything else in an AI answer is dropped and listed as rejected with the reason. A change is also dropped when the role is unknown, the alias is unknown, the model is not listed by OpenCode, or the active profile does not allow the alias.

## Preview, apply and roll back

```powershell
node scripts/ai/ai-agent.mjs advisor propose
node scripts/ai/ai-agent.mjs advisor list
node scripts/ai/ai-agent.mjs advisor preview <id>
node scripts/ai/ai-agent.mjs advisor apply <id> --yes
node scripts/ai/ai-agent.mjs advisor rollback <id> --yes
```

`apply` goes through these checks in order:

1. the proposal is pending, and its change types and fields are supported; the variable `AI_ROLE_OVERRIDES` must not be set in the environment, because it would override the role assignments that `apply` writes (the code is `env-override`; unset the variable first);
2. the alias exists and its model is available (listed by OpenCode);
3. the active profile allows it (the same validation as `assign`);
4. it shows the old and new values and the expected result;
5. it needs explicit confirmation: `--yes` (the panel asks in a dialog). Without it the command prints the preview and exits with code 2;
6. it refuses while agents or a supervised run are active, unless you add `--allow-active`. The change then affects new launches only; running sessions keep their model;
7. it backs up `.opencode/local.json` under `.opencode/runtime/backups/advisor-<stamp>/` (the newest 5 are kept);
8. it applies the change through the same code as `assign` (the local file and a regenerated overlay);
9. it validates the registry. On any failure (a failed write, a failed assignment, a failed validation, an unexpected error) it restores the backup and reports `validation-failed` or `apply-failed`. If even the backup cannot be written, nothing is changed.

The restore puts back only the role keys that the proposal changed (`roleOverrides` of those roles in `.opencode/local.json`); other settings in the file, including changes you made in the meantime, are kept. A failed `rollback` is restored the same way.

`rollback` restores the saved values and regenerates the overlay. A proposal can be rolled back once. It is refused when a role was assigned again after the proposal was applied, so that your later choice is not overwritten.

## Token accounting

The tokens that the advisor uses are stored as statistics records of the kind `advisor` (provider, model, tokens, duration) when `stats.enabled` is true. They are excluded from the task analytics and shown on a line of their own ("advisor usage (not part of the rows above)"). Tokens that OpenCode did not report are shown as unavailable. When statistics are off, nothing is recorded and the command says so. No cost is computed.

## Web panel

The AI Advisor page shows the recommendations, the simulator, the AI actions (Analyze and Recommend, with a confirmation that names the model), the proposals with preview, apply, reject and rollback, and the advisor token use. When the advisor is off the page says so and shows how to switch it on. Nothing runs until you click ([web-panel.md](web-panel.md)).

## Privacy and boundaries

- The advisor sends data only on your action, only to the model you chose, and only the payload described above.
- One manager instance serves one project. There is no central panel for several projects.
- No automatic optimization: every change is a proposal that you confirm.
- There is no cost or subscription accounting.
