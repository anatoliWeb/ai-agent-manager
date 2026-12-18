# Installation

## Requirements

| Item     | Version                                              |
| -------- | ---------------------------------------------------- |
| Node.js  | 20 or newer                                          |
| OpenCode | 1.x; tested with 1.18.3                              |
| Git      | any recent version; `doctor` uses `git check-ignore` |

OpenCode 1.x is the only supported generation. A new generation needs a new adapter. The manager has no runtime dependencies.

## OpenCode on Windows with WSL

If OpenCode runs in WSL, point the manager at it in `.opencode/local.json` (not committed):

```json
{
  "openCode": { "bin": "wsl", "wslDistro": "Debian" }
}
```

The same can be set with `AI_OPENCODE_BIN=wsl` and `AI_OPENCODE_WSL_DISTRO=Debian`. A `.bat` or `.cmd` wrapper that calls `wsl ... opencode` is also detected. On Linux, `opencode` must be on `PATH`, or set `AI_OPENCODE_BIN`.

## First run

Run from the project that holds the manager:

```powershell
opencode --version
opencode providers login openai
opencode providers login anthropic
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs use hybrid
node scripts/ai/ai-agent.mjs run
```

- `doctor` checks Node.js, the config version, Git state, OpenCode, provider logins, model ids, the plugin, the overlay and ignored files.
- `use hybrid` stores the profile in `.opencode/local.json` and regenerates the overlay.
- The first OpenCode launch in a repository may take 70-150 seconds because OpenCode installs `@opencode-ai/plugin` into `.opencode/`. Do not put the repository on `/mnt` in WSL.

## Install into another project

Use a local clone of this repository checked out at a release tag. Run from the project directory:

```powershell
git clone --branch v0.1.0 --depth 1 https://github.com/anatoliWeb/ai-agent-manager.git ../ai-agent-manager
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.1.0 --dry-run
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.1.0
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
```

- `--root <project>` selects the host project.
- `--from` may be omitted when the engine runs from the clone.
- `--version` refuses a clone whose manifest version differs. This pins the version.
- `--dry-run` prints the plan and changes nothing.
- `--with-tests` also installs `tests/ai/**`.
- `--no-setup` skips the normal setup after copying.
- `--force` overwrites changed managed files after a backup.

### File classes

| Class         | Files                                                                        | Behaviour                                                                                  |
| ------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Engine        | `scripts/ai/**`, `.opencode/plugins/**`, `tests/ai/**` (with `--with-tests`) | Copied and updated. A file changed by the project is a conflict (exit 1) unless `--force`. |
| Seed          | `.opencode/config/`, `.opencode/profiles/`, `.opencode/agents/`              | Copied only when missing. A customized copy is kept. An unmodified copy is updated.        |
| Project-owned | Own agents, own profiles, `.opencode/local.json`                             | Never touched.                                                                             |

`.opencode/ai-agent-manager.lock.json` records the version, commit, ref, remote and sha256 of every installed file. Commit it. A second plugin copy in `.opencode/plugins/` is refused (exit 2). Running `install` again changes nothing.

After copying, the normal setup runs: a managed block in `.gitignore`, the `ai-agent` script in `package.json` and the generated OpenCode config.

`node scripts/ai/ai-agent.mjs version` prints the installed version, the lock source and the number of locally modified managed files.

Do not edit the engine files inside the project. Changes belong to this repository. To update or roll back, see [updating.md](updating.md).

## Remove

`node scripts/ai/ai-agent.mjs uninstall --yes` removes the generated files, the `.gitignore` block and `.opencode/runtime/`. It keeps the engine, the registries and your settings.
