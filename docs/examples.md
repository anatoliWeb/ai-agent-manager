# Examples

Українська: [uk/examples.md](uk/examples.md)

Typical sessions with real command lines. The examples use PowerShell syntax; use the syntax of your shell. Full reference: [commands.md](commands.md).

## First setup on a computer

```powershell
opencode --version
opencode providers login openai
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs providers --check
node scripts/ai/ai-agent.mjs models --check
node scripts/ai/ai-agent.mjs profiles
node scripts/ai/ai-agent.mjs use gpt-only
node scripts/ai/ai-agent.mjs run
```

Log in only to the providers you use. With one provider choose a one-provider profile (`gpt-only`, `claude-only`); the profile `hybrid` needs two ([models-and-profiles.md](models-and-profiles.md)).

## Connect the manager to another project

The simplest route is to give an AI coding agent the prompt [../prompts/INSTALL.en.md](../prompts/INSTALL.en.md). By hand, from the project directory:

```powershell
git clone --branch v0.2.0 --depth 1 https://github.com/anatoliWeb/ai-agent-manager.git ../ai-agent-manager
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0 --dry-run
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs git status
```

Commit the lock file `.opencode/ai-agent-manager.lock.json`, the bootstrap `.opencode/ai-agent-bootstrap.mjs` and your own agents and settings. More: [installation.md](installation.md), [git-integration.md](git-integration.md).

## A supervised run with automatic fallback

```powershell
$env:AI_AGENT_MODE = "supervised"
node scripts/ai/ai-agent.mjs run --task docs-001 -- "Describe the structure of the docs directory"
node scripts/ai/ai-agent.mjs status
```

If the run is interrupted or paused, continue the same session:

```powershell
node scripts/ai/ai-agent.mjs resume
```

A run ends with exit code 0 (`done`), 1 (`failed`), 3 (`paused`) or 4 (`stopped`).

## Change the limits for this computer

```powershell
node scripts/ai/ai-agent.mjs config list
node scripts/ai/ai-agent.mjs config set maxAgents 3
node scripts/ai/ai-agent.mjs config get maxAgents
node scripts/ai/ai-agent.mjs slots
node scripts/ai/ai-agent.mjs config reset maxAgents --yes
```

`config list` shows which layer each value comes from. An environment variable `AI_MAX_AGENTS` is a layer below the override ([configuration.md](configuration.md#settings-layers)).

## Statistics

```powershell
node scripts/ai/ai-agent.mjs stats
node scripts/ai/ai-agent.mjs stats --by agent --since 7d
node scripts/ai/ai-agent.mjs stats export --format csv --since 7d --by model > stats.csv
```

Switch statistics off for one shell, or for the computer:

```powershell
$env:AI_STATS = "0"
node scripts/ai/ai-agent.mjs config set stats.enabled false
```

Delete the records:

```powershell
node scripts/ai/ai-agent.mjs stats clear --yes
```

Details: [statistics.md](statistics.md).

## Web panel

```powershell
node scripts/ai/ai-agent.mjs config set web.enabled true
node scripts/ai/ai-agent.mjs web start
node scripts/ai/ai-agent.mjs web status
node scripts/ai/ai-agent.mjs web stop
```

`web start` prints the address; the default port is 8095, and the next free one is used when it is busy. Details: [web-panel.md](web-panel.md).

## Switch a provider off for a while

```powershell
node scripts/ai/ai-agent.mjs provider disable claude
node scripts/ai/ai-agent.mjs status
node scripts/ai/ai-agent.mjs provider enable claude
```

## Language of the output

```powershell
$env:AI_LANG = "uk"
node scripts/ai/ai-agent.mjs status
node scripts/ai/ai-agent.mjs config set language en
```

`AI_LANG` wins over the override `language`. Output with `--json` is never translated.

## Update a host project

```powershell
git -C ../ai-agent-manager fetch --tags
git -C ../ai-agent-manager checkout v0.2.0
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0 --dry-run
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs doctor
```

If something went wrong:

```powershell
node scripts/ai/ai-agent.mjs install --rollback
```

## Move a vendored host to pinned mode

```powershell
node scripts/ai/ai-agent.mjs git status
node scripts/ai/ai-agent.mjs git untrack
node scripts/ai/ai-agent.mjs git untrack --yes --from ../ai-agent-manager
node .opencode/ai-agent-bootstrap.mjs --check
git status
```

`git untrack` never commits. Review the result and commit it.

## New machine for a pinned host

```powershell
git clone --recurse-submodules <host-repository> <project-dir>
cd <project-dir>
node .opencode/ai-agent-bootstrap.mjs
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
```

Without network, give a manager clone at the pinned commit: `node .opencode/ai-agent-bootstrap.mjs --from <manager-clone>`. If the host was cloned without submodules, `git submodule update --init` fetches the manager folder first (the bootstrap does it too when the lock file names a submodule).

## Record task outcomes and read analytics

```powershell
node scripts/ai/ai-agent.mjs task begin login-form --type feature
node scripts/ai/ai-agent.mjs run
node scripts/ai/ai-agent.mjs task test login-form --passed --count 12
node scripts/ai/ai-agent.mjs task accept login-form
node scripts/ai/ai-agent.mjs analytics --by model --since 30d
node scripts/ai/ai-agent.mjs analytics recommend
node scripts/ai/ai-agent.mjs analytics simulate --agent developer --from <alias> --to <alias> --tasks 20
```

A rate appears only after at least 5 decided tasks of a group; before that the table says "Not enough data". Details: [analytics.md](analytics.md).

## Use the AI Advisor

```powershell
node scripts/ai/ai-agent.mjs config set advisor.enabled true
node scripts/ai/ai-agent.mjs advisor propose
node scripts/ai/ai-agent.mjs advisor list
node scripts/ai/ai-agent.mjs advisor preview <id>
node scripts/ai/ai-agent.mjs advisor apply <id> --yes
node scripts/ai/ai-agent.mjs advisor rollback <id> --yes
```

`advisor propose` uses no AI. With a model (`advisor recommend --model <provider>/<model>`) the advisor sends aggregated numbers to that model and stores the answer as a proposal. Nothing changes until `apply --yes`. Details: [advisor.md](advisor.md).

## Remove the manager

```powershell
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . uninstall --managed --export-stats ../stats-backup.json
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . uninstall --managed --yes --export-stats ../stats-backup.json
git submodule deinit -f tools/ai-agent-manager
git rm -f tools/ai-agent-manager
git status
```

The first command prints the plan and exits with code 2. The export file must be a new file outside `.opencode/runtime`. The `git` commands remove the submodule; delete `.git/modules/tools/ai-agent-manager` as well. Nothing is committed. The prompt [../prompts/REMOVE.en.md](../prompts/REMOVE.en.md) does the same with confirmations.
