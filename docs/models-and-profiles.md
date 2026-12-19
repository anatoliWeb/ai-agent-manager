# Models and profiles

Українська: [uk/models-and-profiles.md](uk/models-and-profiles.md)

> Purpose: explain the registry of model aliases, the five base profiles, the rules for replacing a model and for adding a profile.

Roles: [roles.md](uk/roles.md) (Ukrainian). Architecture of model selection: [architecture.md](architecture.md).

## Model aliases

Source: `.opencode/config/models.json`. Profiles and roles refer to aliases only. Order of tiers (`tierOrder`): `strong`, `standard`, `economy`.

| Alias             | Logical provider -> OpenCode id | Model               | Tier     | Variants                            | Default variant |
| ----------------- | ------------------------------- | ------------------- | -------- | ----------------------------------- | --------------- |
| `gpt-strong`      | `gpt` -> `openai`               | `gpt-6.3-astra`     | strong   | low, medium, high, xhigh, max       | high            |
| `gpt-standard`    | `gpt` -> `openai`               | `gpt-6.1-terra`     | standard | none, low, medium, high, xhigh, max | medium          |
| `gpt-economy`     | `gpt` -> `openai`               | `gpt-5.6-luna`      | economy  | none, low, medium, high, xhigh, max | low             |
| `gpt-mini`        | `gpt` -> `openai`               | `gpt-5.4-mini`      | economy  | none, low, medium, high, xhigh      | low             |
| `claude-strong`   | `claude` -> `anthropic`         | `claude-opus-5-5`   | strong   | low, medium, high, xhigh, max       | high            |
| `claude-standard` | `claude` -> `anthropic`         | `claude-sonnet-5-5` | standard | low, medium, high, xhigh, max       | medium          |
| `claude-economy`  | `claude` -> `anthropic`         | `claude-haiku-5-5`  | economy  | high, max                           | high            |

The full id for OpenCode is `<provider id>/<model>`, for example `openai/gpt-6.3-astra`. The field `defaultVariant` goes into `agent.<id>.variant` of the generated configuration. The ids were checked against `opencode models` on 2026-12-19; `ai-agent models --check` repeats that check on your machine.

`gpt-economy` and `gpt-mini` are two aliases of one provider and one tier. The first one in `models.json` (`gpt-economy`) is the target of a fallback from another tier or another provider; `gpt-mini` is used when a profile or an assignment names it, and as a sibling of `gpt-economy` (see [Fallback order](#fallback-order)).

## Model levels

The seed profiles use three levels (tiers). The level of a role is the cheapest one that fits its usual work:

| Level      | Models                                             | Roles that use it in the profile `hybrid`           |
| ---------- | -------------------------------------------------- | --------------------------------------------------- |
| `strong`   | `gpt-6.3-astra`, `claude-opus-5-5`                 | architecture, security audit and independent review |
| `standard` | `gpt-6.1-terra`, `claude-sonnet-5-5`               | coordination, planning and implementation           |
| `economy`  | `gpt-5.6-luna`, `gpt-5.4-mini`, `claude-haiku-5-5` | research, tests, configuration, documents and Git   |

The rule in one line: strong only for architecture, security audit and independent review; standard for coordination, planning and implementation; economy for research, tests, configuration, documents and Git. In `hybrid` that is: strong for `architect`, `security` and `reviewer`; standard for `orchestrator`, `planner`, `developer`, `frontend` and `backend`; economy for `researcher`, `qa`, `devops`, `documentation`, `openspec-manager` and `git-manager` (the last two stand for documents and Git). The other profiles move some roles up or down, see [the matrix](#matrix-role-x-profile).

Where the order comes from:

- Claude: OpenCode lists a price per million tokens for these models, and the order of the levels follows it: Haiku 5.5 0.1 input and 0.5 output, Sonnet 5.5 2 and 10, Opus 5.5 4 and 20 (as listed on 2026-12-19). It is the source of the Claude order and nothing else: the manager records no cost and claims no saving.
- GPT: OpenCode lists no price for these models (they are used through an OAuth login). The assignment of `gpt-5.6-luna` and `gpt-5.4-mini` to economy, `gpt-6.1-terra` to standard and `gpt-6.3-astra` to strong is a choice of the seed files, not a value derived from a listed price.

There are no usage statistics yet that compare the models of one role (the analytics print "Not enough data"), so the levels are a starting point and no figure of saving is given anywhere. When enough decided tasks exist, the recommendations of the analytics and of the AI Advisor ([analytics.md](analytics.md), [advisor.md](advisor.md)) refine the levels; they stay proposals that you confirm.

## Profiles

Source: `.opencode/profiles/<name>.json`. All profiles except `quality` have an `escalation` block (a stronger alias for some roles, used only on request, see [Escalation](#escalation-on-request)); `quality` has none, because its roles already use the strong level where it matters.

| Profile       | Allowed providers | failover | crossProvider | downgrade | Independent review |
| ------------- | ----------------- | -------- | ------------- | --------- | ------------------ |
| `hybrid`      | gpt, claude       | switch   | yes           | yes       | yes                |
| `gpt-only`    | gpt               | pause    | no            | yes       | no                 |
| `claude-only` | claude            | pause    | no            | yes       | no                 |
| `economy`     | gpt, claude       | switch   | yes           | yes       | yes                |
| `quality`     | gpt, claude       | switch   | yes           | yes       | yes                |

The default profile is `hybrid` (`defaults.json`). A custom profile is a new JSON file in `.opencode/profiles/`; no code change is needed.

### Which profile to choose

The manager does not assume that GPT or Claude exists: choose the profile by the providers that are really connected to OpenCode.

1. `ai-agent providers --check` shows the connected providers (`logged in` or `not logged in`); `ai-agent models --check` shows whether the registry models are present in `opencode models`.
2. `hybrid`, `economy` and `quality` need two allowed providers; `gpt-only` and `claude-only` need one. A profile for your own providers is built as described in "How to add a custom profile".
3. `economy` uses the economy level almost everywhere and the standard level for coordination, design, review and audit; `quality` uses the strong level for coordination, architecture, core implementation, security and review; `hybrid` follows the rule of [Model levels](#model-levels) and stays the default profile.
4. `ai-agent profiles` prints the profiles, `ai-agent use <profile>` applies the chosen one. The prompt [../prompts/INSTALL.en.md](../prompts/INSTALL.en.md) proposes a profile the same way and applies it only after the user confirms.

## Matrix role x profile

The table is built from the files `.opencode/profiles/*.json` (field `roles`).

The table shows the aliases of v0.2.4 (the seed values after the levels were rebalanced). It is built from the files `.opencode/profiles/*.json` (field `roles`).

| Role               | hybrid          | economy         | quality         | gpt-only     | claude-only     |
| ------------------ | --------------- | --------------- | --------------- | ------------ | --------------- |
| `orchestrator`     | gpt-standard    | gpt-standard    | gpt-strong      | gpt-standard | claude-standard |
| `architect`        | claude-strong   | claude-standard | claude-strong   | gpt-strong   | claude-strong   |
| `planner`          | gpt-standard    | gpt-economy     | gpt-standard    | gpt-standard | claude-standard |
| `developer`        | claude-standard | claude-economy  | claude-strong   | gpt-standard | claude-standard |
| `frontend`         | claude-standard | claude-economy  | claude-standard | gpt-standard | claude-standard |
| `backend`          | gpt-standard    | gpt-economy     | gpt-strong      | gpt-standard | claude-standard |
| `researcher`       | claude-economy  | claude-economy  | claude-standard | gpt-economy  | claude-economy  |
| `reviewer`         | gpt-strong      | gpt-standard    | gpt-strong      | gpt-strong   | claude-strong   |
| `security`         | claude-strong   | claude-standard | claude-strong   | gpt-strong   | claude-strong   |
| `qa`               | gpt-economy     | gpt-economy     | gpt-standard    | gpt-economy  | claude-economy  |
| `documentation`    | gpt-economy     | gpt-economy     | gpt-economy     | gpt-economy  | claude-economy  |
| `git-manager`      | gpt-mini        | gpt-mini        | gpt-mini        | gpt-mini     | claude-economy  |
| `openspec-manager` | gpt-economy     | gpt-economy     | gpt-standard    | gpt-economy  | claude-economy  |
| `devops`           | claude-economy  | claude-economy  | claude-standard | gpt-economy  | claude-economy  |

Number of roles per level (14 roles), before and after:

| Profile       | strong, before -> after | standard, before -> after | economy, before -> after |
| ------------- | ----------------------- | ------------------------- | ------------------------ |
| `hybrid`      | 5 -> 3                  | 7 -> 5                    | 2 -> 6                   |
| `economy`     | 0 -> 0                  | 4 -> 4                    | 10 -> 10                 |
| `quality`     | 12 -> 6                 | 2 -> 6                    | 0 -> 2                   |
| `gpt-only`    | 5 -> 3                  | 7 -> 5                    | 2 -> 6                   |
| `claude-only` | 5 -> 3                  | 7 -> 5                    | 2 -> 6                   |

In `economy` the numbers did not change, but the economy roles of the GPT provider moved from `gpt-5.4-mini` to `gpt-5.6-luna` (`gpt-economy`); only `git-manager` keeps `gpt-5.4-mini` (`gpt-mini`).

The profile `hybrid` before and after (the "before" column is the matrix of v0.2.3):

| Role               | Before                       | After                        |
| ------------------ | ---------------------------- | ---------------------------- |
| `orchestrator`     | gpt-strong                   | gpt-standard                 |
| `architect`        | claude-strong                | claude-strong                |
| `planner`          | gpt-strong                   | gpt-standard                 |
| `developer`        | claude-standard              | claude-standard              |
| `frontend`         | claude-standard              | claude-standard              |
| `backend`          | gpt-standard                 | gpt-standard                 |
| `researcher`       | claude-standard              | claude-economy               |
| `reviewer`         | gpt-strong                   | gpt-strong                   |
| `security`         | claude-strong                | claude-strong                |
| `qa`               | gpt-standard                 | gpt-economy                  |
| `documentation`    | gpt-economy (`gpt-5.4-mini`) | gpt-economy (`gpt-5.6-luna`) |
| `git-manager`      | gpt-economy (`gpt-5.4-mini`) | gpt-mini (`gpt-5.4-mini`)    |
| `openspec-manager` | gpt-standard                 | gpt-economy                  |
| `devops`           | claude-standard              | claude-economy               |

In the other profiles the changes follow the same rule: the roles of `quality` that did routine work (documents, Git, tests, configuration, specifications, research, interface code and planning) moved one level down, and in `gpt-only` and `claude-only` the `orchestrator` and the `planner` moved from strong to standard, while research, tests, specifications and configuration moved from standard to economy.

The test `tests/ai/router.test.mjs` ("hybrid reproduces the standard matrix" and the neighbouring tests) compares role resolution with these files, and `tests/ai/profiles-tiers.test.mjs` checks the levels of the five profiles: the strong level only where the rule allows it, `economy` lighter than `hybrid` and `hybrid` lighter than `quality`, no step up in a fallback chain, escalation only to a stronger level, independent review in the two-provider profiles.

## Fallback order

When a provider or a model is unavailable, a role moves along a chain of candidates (`candidateChain` in `scripts/ai/lib/router.mjs`). The chain is built in this order and cut to the `allowedProviders` of the profile:

1. A sibling alias of the same provider and the same level, in the order of `models.json` (only `gpt-economy` and `gpt-mini` are siblings in the seed file).
2. The other provider at the same level (when `crossProvider` is on).
3. The next level down at the same provider, then at the other provider (when `downgrade` is on).
4. Never a stronger level. The manager never moves a role to a stronger model by itself; a stronger model is used only after an explicit escalation.

The chains that the seed file gives (the `hybrid` profile; `gpt-only` has only the GPT entries, `claude-only` only the Claude ones):

| Starting alias    | Chain in `hybrid`                                                                     |
| ----------------- | ------------------------------------------------------------------------------------- |
| `gpt-strong`      | gpt-strong, claude-strong, gpt-standard, gpt-economy, claude-standard, claude-economy |
| `claude-strong`   | claude-strong, gpt-strong, claude-standard, claude-economy, gpt-standard, gpt-economy |
| `gpt-standard`    | gpt-standard, claude-standard, gpt-economy, claude-economy                            |
| `claude-standard` | claude-standard, gpt-standard, claude-economy, gpt-economy                            |
| `gpt-economy`     | gpt-economy, gpt-mini, claude-economy                                                 |
| `gpt-mini`        | gpt-mini, gpt-economy, claude-economy                                                 |
| `claude-economy`  | claude-economy, gpt-economy                                                           |

In a downgrade step the first alias of the lower level for the provider is taken, so a fall from standard or strong reaches `gpt-economy` and never `gpt-mini` (`gpt-mini` is reached only from the economy level, as a sibling). In `gpt-only` the chain of `gpt-economy` is gpt-economy, gpt-mini; the chain of `claude-economy` in `claude-only` has one entry, so a role at that level pauses when Haiku is unavailable. The chains were derived from `candidateChain`; `tests/ai/profiles-tiers.test.mjs` asserts those of `gpt-standard`, `claude-economy`, `gpt-mini` and `gpt-economy`.

## Escalation on request

The field `escalation` of a profile names a stronger alias for some roles. It applies only to the roles that you list in `--escalate`:

```powershell
node scripts/ai/ai-agent.mjs run --escalate architect,security
```

The same through the project script: `npm run ai-agent -- run --escalate <role>`. The coordinator (the `orchestrator` role) never switches a model itself and never moves a role up silently: when a task is complex (a cross-module design, a security-sensitive change, a review that failed twice, an unclear root cause) it only recommends a stronger model, names the role and gives the command, and you confirm. It does not recommend escalation for routine edits, documents or Git work.

The escalation of every seed profile (the role and the alias that `--escalate` uses):

| Profile       | Escalation                                                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `hybrid`      | `orchestrator`, `planner`, `backend` -> gpt-strong; `developer`, `frontend` -> claude-strong; `researcher`, `devops` -> claude-standard; `qa`, `openspec-manager` -> gpt-standard    |
| `economy`     | `orchestrator`, `reviewer` -> gpt-strong; `architect`, `security` -> claude-strong; `planner`, `backend`, `qa` -> gpt-standard; `developer`, `frontend`, `devops` -> claude-standard |
| `quality`     | none                                                                                                                                                                                 |
| `gpt-only`    | `orchestrator`, `planner`, `developer`, `frontend`, `backend` -> gpt-strong; `researcher`, `qa`, `openspec-manager`, `devops` -> gpt-standard                                        |
| `claude-only` | `orchestrator`, `planner`, `developer`, `frontend`, `backend` -> claude-strong; `researcher`, `qa`, `openspec-manager`, `devops` -> claude-standard                                  |

A role without an entry in `escalation` does not change; an escalation always points to a stronger level than the role has, and to a provider that the profile allows. The escalation is written to the overlay; it stays until a later `apply`, `use` or `run` without `--escalate` regenerates the overlay.

## Number of agents

`AI_MAX_AGENTS` stays at 5 (range 1-10); the limit counts all active agents of all OpenCode processes of the repository ([configuration.md](configuration.md)). The role file of the orchestrator tells it to use only as many agents as the work needs and to give small mechanical work to the economy roles. The limit is not lowered by the new levels.

## Your own choices survive an update

- A manual assignment (`ai-agent assign <role> <alias>`, the setting `roleOverrides` in `.opencode/local.json`) is written to `.opencode/local.json`, which an update never touches. It wins over the profile.
- A seed file that you changed (`.opencode/config/models.json`, a profile in `.opencode/profiles/`, a role file in `.opencode/agents/`) is kept on update; a seed file that you did not change is updated to the new seed. So the new levels reach you automatically only in the files that you left unmodified. To keep your own roles whatever the seeds do, copy the profile to a new name (see "How to add a custom profile") and run `ai-agent use <name>`. More: [updating.md](updating.md).

## Profile semantics

### failover: switch and pause

| Mode     | Behaviour when a provider fails                                                                                                                                                  |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `switch` | New tasks of all roles move to another allowed provider (a chain of candidates); the effective profile becomes `<provider>-only`. If both are unavailable, the state is `paused` |
| `pause`  | The chain holds one provider. If it is unavailable, the state is `paused` and no requests go to another provider                                                                 |

`validate` rejects `pause` together with several providers and `pause` with `crossProvider: true`. If only one model of a single-provider profile is unavailable, the role drops to a lower tier of the same provider.

### Independence of review

Review roles: `reviewer`, `security`. Executing roles: `developer`, `frontend`, `backend`, `devops`, `qa` (`roleDefaults` in `agents.json`). `ai-agent status` prints `independent review: <state>`:

| State         | Meaning                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------- |
| `ok`          | every executing role has a reviewer of another provider                                   |
| `partial`     | some executing roles have no reviewer of another provider; they are listed in `uncovered` |
| `degraded`    | only one provider is active: there is no independent review                               |
| `unavailable` | there is no suitable review role or executing role                                        |

The manager only reports the state. It does not reassign models to restore independence. For profiles with `independentReview: false` (`gpt-only`, `claude-only`) the line gets `; not required by this profile`.

## How to replace a model

Change one alias entry in `.opencode/config/models.json` (`model`, if needed `variants`, `defaultVariant`). Roles and profiles are not touched.

```powershell
node scripts/ai/ai-agent.mjs models --check
node scripts/ai/ai-agent.mjs apply
```

`models --check` compares the registry entries with the output of `opencode models`. Exit code 1 if a model is missing ("MISSING") or the list could not be obtained. `apply` regenerates the overlay. If `defaultVariant` is not in `variants`, `validate` gives an error.

## How to add a provider or an alias

Add an alias of an existing provider: a new entry in `models.json` with `provider` (`gpt` or `claude`), `model`, `tier` from the list `tierOrder`, `variants`, `defaultVariant`. If several aliases exist for a pair "provider + tier", a chain that starts at one of them tries the others of the pair first (as siblings, in file order), and a chain that comes from another tier or another provider takes the first one in file order ([Fallback order](#fallback-order)).

Add a logical provider: an entry in `.opencode/config/providers.json` (`opencode` id in OpenCode, `family`, `login`). Then aliases with this `provider` in `models.json` and the provider key in `allowedProviders` of the profiles that need it. A limit of the current implementation: the commands `provider enable|disable` and the settings `openaiEnabled`/`anthropicEnabled` know only `openai` and `anthropic`; other providers are considered enabled while they are in `allowedProviders`. A provider cannot be kept in `providers` and in `blocked` at the same time (`validate` gives an error).

## How to add a custom profile

Create `.opencode/profiles/<id>.json`. The field `id` must equal the file name. Every active role needs an alias, and the provider of the alias must be in `allowedProviders`. An example of a Claude-only profile with economy models for working roles:

```json
{
  "id": "claude-lean",
  "description": "Only Claude. Standard models for lead roles, economy for the rest. Pauses if Claude is unavailable.",
  "allowedProviders": ["claude"],
  "failover": "pause",
  "fallback": { "crossProvider": false, "downgrade": true },
  "independentReview": false,
  "roles": {
    "orchestrator": "claude-standard",
    "architect": "claude-standard",
    "planner": "claude-standard",
    "developer": "claude-economy",
    "frontend": "claude-economy",
    "backend": "claude-economy",
    "researcher": "claude-economy",
    "reviewer": "claude-standard",
    "security": "claude-standard",
    "qa": "claude-economy",
    "documentation": "claude-economy",
    "git-manager": "claude-economy",
    "openspec-manager": "claude-economy",
    "devops": "claude-economy"
  },
  "escalation": {}
}
```

```powershell
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs profiles
node scripts/ai/ai-agent.mjs use claude-lean
```

`use` refuses (exit code 2) and prints errors if the registry is invalid or the profile does not exist.

## Data handling rule

`allowedProviders` of a profile is an allow list of providers that may receive the session context (prompts, code fragments, command output). The manager writes only them into `enabled_providers`, minus the providers switched off by settings. So the profile `gpt-only` sends nothing to Anthropic even if both logins are connected.

Third-party providers from the `blocked` list in `providers.json` (`openrouter`, `opencode`, `opencode-go`, `ollama`) are never enabled by the manager; `providers --check` marks them as `(connected, ignored)` if a login exists. A provider can be added to the allowed ones only by an explicit decision of the owner: by editing `providers.json`, `models.json` and the profile. More: [security.md](security.md).
