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
| `gpt-economy`     | `gpt` -> `openai`               | `gpt-5.4-mini`      | economy  | none, low, medium, high, xhigh      | low             |
| `claude-strong`   | `claude` -> `anthropic`         | `claude-opus-5-5`   | strong   | low, medium, high, xhigh, max       | high            |
| `claude-standard` | `claude` -> `anthropic`         | `claude-sonnet-5-5` | standard | low, medium, high, xhigh, max       | medium          |
| `claude-economy`  | `claude` -> `anthropic`         | `claude-haiku-5-5`  | economy  | high, max                           | high            |

The full id for OpenCode is `<provider id>/<model>`, for example `openai/gpt-6.3-astra`. The field `defaultVariant` goes into `agent.<id>.variant` of the generated configuration.

## Profiles

Source: `.opencode/profiles/<name>.json`. All except `economy` have an empty `escalation`.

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
3. `economy` uses lower tiers where possible, `quality` takes the strongest aliases; `hybrid` stays the default profile.
4. `ai-agent profiles` prints the profiles, `ai-agent use <profile>` applies the chosen one. The prompt [../prompts/INSTALL.en.md](../prompts/INSTALL.en.md) proposes a profile the same way and applies it only after the user confirms.

## Matrix role x profile

The table is built from the files `.opencode/profiles/*.json` (field `roles`).

| Role               | hybrid          | gpt-only     | claude-only     | economy         | quality       |
| ------------------ | --------------- | ------------ | --------------- | --------------- | ------------- |
| `orchestrator`     | gpt-strong      | gpt-strong   | claude-strong   | gpt-standard    | gpt-strong    |
| `architect`        | claude-strong   | gpt-strong   | claude-strong   | claude-standard | claude-strong |
| `planner`          | gpt-strong      | gpt-strong   | claude-strong   | gpt-economy     | gpt-strong    |
| `developer`        | claude-standard | gpt-standard | claude-standard | claude-economy  | claude-strong |
| `frontend`         | claude-standard | gpt-standard | claude-standard | claude-economy  | claude-strong |
| `backend`          | gpt-standard    | gpt-standard | claude-standard | gpt-economy     | gpt-strong    |
| `researcher`       | claude-standard | gpt-standard | claude-standard | claude-economy  | claude-strong |
| `reviewer`         | gpt-strong      | gpt-strong   | claude-strong   | gpt-standard    | gpt-strong    |
| `security`         | claude-strong   | gpt-strong   | claude-strong   | claude-standard | claude-strong |
| `qa`               | gpt-standard    | gpt-standard | claude-standard | gpt-economy     | gpt-strong    |
| `documentation`    | gpt-economy     | gpt-economy  | claude-economy  | gpt-economy     | gpt-standard  |
| `git-manager`      | gpt-economy     | gpt-economy  | claude-economy  | gpt-economy     | gpt-standard  |
| `openspec-manager` | gpt-standard    | gpt-standard | claude-standard | gpt-economy     | gpt-strong    |
| `devops`           | claude-standard | gpt-standard | claude-standard | claude-economy  | claude-strong |

The test `tests/ai/router.test.mjs` ("hybrid reproduces the standard matrix" and the neighbouring tests) compares role resolution with these files.

### Escalation in economy

In the `economy` profile the field `escalation` sets a stronger alias for some roles. It applies only to roles listed in `--escalate`:

```powershell
node scripts/ai/ai-agent.mjs run --escalate architect,security
```

| Role           | Normal alias    | Raised          |
| -------------- | --------------- | --------------- |
| `architect`    | claude-standard | claude-strong   |
| `security`     | claude-standard | claude-strong   |
| `reviewer`     | gpt-standard    | gpt-strong      |
| `orchestrator` | gpt-standard    | gpt-strong      |
| `developer`    | claude-economy  | claude-standard |
| `backend`      | gpt-economy     | gpt-standard    |

A role without an entry in `escalation` does not change. The escalation is written to the overlay; it stays until a later `apply`, `use` or `run` without `--escalate` regenerates the overlay.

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

Add an alias of an existing provider: a new entry in `models.json` with `provider` (`gpt` or `claude`), `model`, `tier` from the list `tierOrder`, `variants`, `defaultVariant`. If several aliases exist for a pair "provider + tier", the switching chains take the first one in file order.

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
