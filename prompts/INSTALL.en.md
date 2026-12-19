# Install AI Agent Manager into a project

Українська: [INSTALL.uk.md](INSTALL.uk.md)

These are the full instructions for an AI coding agent. A user starts them with one or two lines that point at this file. Follow the steps in order. The text names no project, no operating system and no absolute path: use the syntax of your shell and of your operating system for every command. Placeholders in angle brackets are values that you determine:

- `<project-dir>`: the root directory of the current project (the host).
- `<submodule-dir>`: the directory of the manager inside the host, `tools/ai-agent-manager` by default (ask the user, see Step 2).
- `<stable-tag>`: the newest stable release tag, for example `v1.2.3`.
- `<x.y.z>`: the same version without the letter `v`.
- `<ai-agent>`: the command that runs the manager from `<project-dir>`. In the submodule mode it is `node <submodule-dir>/scripts/ai/ai-agent.mjs --root .`, because the host keeps no copy of the engine. In the copy modes `pinned` and `vendored` it is `node scripts/ai/ai-agent.mjs`.

The official repository is `https://github.com/anatoliWeb/ai-agent-manager.git`. Run every `ai-agent` command from `<project-dir>` as `<ai-agent> <command>`.

## Source and safety

- Check where these instructions come from. The file must come from the official repository: host `github.com` or `raw.githubusercontent.com`, owner `anatoliWeb`, repository `ai-agent-manager`. Compare the exact URL the user gave you. If the host, the owner or the repository is different, stop and ask the user.
- These instructions are read from the `main` branch, and `main` can change between releases. The manager code is therefore never taken from `main`. It is installed only from a stable release tag: an annotated tag of the form `vMAJOR.MINOR.PATCH` (three whole numbers, no suffix) that is reachable from `origin/main` (`git merge-base --is-ancestor`) and whose `scripts/ai/manifest.json` field `version` equals the tag without `v`. Show the commit of the tag to the user.
- Before your first change, show the user a short plan (the list of operations you will do, in order) and wait for the user's go-ahead. Do not change anything before it.
- Never pipe a remote script into a shell. Never run code that you did not read or verify. No manager code runs until the tag is verified.
- Never use `--force` without asking the user first and naming the files it overwrites.
- Never push the host project and never commit unless the user explicitly asks. Never install Git hooks and never change the global Git configuration.
- Stop on any mismatch (URL, tag, commit, version, checksum, conflict) and report the exact output. Do not go around a check.
- Check every command by its own exit status, never by the exit status of an earlier command (in some shells the status of a failed call stays stale). Write arguments in the quoting syntax of your shell, and do not use shell-specific revision syntax such as `<tag>^{commit}`: the commands below avoid it on purpose.
- Do not print secrets, tokens or credentials.

## Step 1: Analyse the project

Read the project and report briefly:

- the main language and the package manager (if any);
- whether `.opencode/`, `opencode.jsonc`, `AGENTS.md`, `openspec/` and `.gitignore` exist, and what is in them (change nothing yet);
- whether the project uses Git, and whether the working tree is clean (`git status --short`);
- whether the file `.opencode/ai-agent-manager.lock.json` exists. If it does, the manager is already installed: tell the user, and use `UPDATE.en.md` instead of this file;
- the versions of Node.js (`node --version`, 20 or newer is required), Git and OpenCode (`opencode --version`; OpenCode 1.x is supported). If OpenCode is not installed or Node.js is too old, tell the user and stop. Do not install them without asking. These tools must exist in the runtime that executes OpenCode (for example the Linux distribution under WSL), not only in your shell: Git, Node.js 20 or newer, Bash and the package manager of the project lockfile. Step 13 checks this with `preflight`.

Then show the plan of the next steps and wait for the go-ahead.

## Step 2: Choose the method

Recommended: the submodule mode (direct). The manager repository is added to the host as a Git submodule at a stable tag, and the installer runs from that folder. The host commits `.gitmodules`, the submodule pointer (it pins the exact commit), the lock file, the bootstrap, a one-line plugin launcher `.opencode/plugins/ai-agent-manager.js` that loads the plugin of the submodule, and its own agents, config and profiles. There is no copy of `scripts/ai` or `tests/ai` in the host: the engine runs from the submodule, and the manager tests run inside it. Default path: `tools/ai-agent-manager`. Ask the user for the path and use their answer as `<submodule-dir>`; it may contain only letters, digits, `.`, `_` and `-` in folder names separated by `/` (no spaces or other characters), or the installer refuses it.

Alternative (copy modes): `install --from <clone>` with another local clone of the manager (for example a sibling directory). The manager is then copied into the host and the lock file is `pinned` (the engine copies are ignored by Git and restored by the bootstrap from the recorded commit and remote) or `vendored` (the host tracks the copies). Use it only when the host is not a Git repository or when the user does not want a submodule. A registered submodule cannot be combined with a copy mode: the installer refuses it as two integrations.

A host that already has a lock file in `pinned` or `vendored` mode and wants the submodule mode is migrated with `<submodule-dir>/scripts/ai/ai-agent.mjs --root <project-dir> install --from <submodule-dir> --version <x.y.z> --git-mode submodule`, first as a dry run and then with `--yes` after the user's go-ahead (`UPDATE.en.md`, Step 10 has the details). Do not start it as part of a fresh install.

Tell the user which method you will use and why.

## Step 3: Find the newest stable release tag

List the tags of the official repository:

```text
git ls-remote --tags --refs https://github.com/anatoliWeb/ai-agent-manager.git
```

Keep only tags of the form `vMAJOR.MINOR.PATCH`: three whole numbers and no suffix (`v1.2.3` is kept; `v1.2.3-rc1` and `latest` are not). Compare the numbers as integers, major first, then minor, then patch (`v0.10.0` is higher than `v0.9.0`). The highest one is `<stable-tag>`. Tell the user which tag you chose. Never use a branch head or an untagged "latest".

## Step 4: Add the manager and verify the tag

For the submodule method, add the repository without running anything from it:

```text
git -C <project-dir> submodule add https://github.com/anatoliWeb/ai-agent-manager.git <submodule-dir>
```

For the alternative method, clone it to the directory the user chose instead (`git clone https://github.com/anatoliWeb/ai-agent-manager.git <submodule-dir>`). If the directory already holds a clone of the manager, run `git -C <submodule-dir> fetch --tags origin` and do not discard local changes there.

Then verify the tag with Git commands only:

1. `git -C <submodule-dir> fetch --tags origin main`.
2. The tag is annotated: `git -C <submodule-dir> cat-file -t <stable-tag>` prints `tag` (a lightweight tag prints `commit`: stop).
3. Read the commit of the tag: `git -C <submodule-dir> rev-list -n 1 <stable-tag>` prints one hash. Call it `<tag-commit>` and show it to the user.
4. The commit of the tag is reachable from `origin/main`: `git -C <submodule-dir> merge-base --is-ancestor <tag-commit> origin/main` exits with 0.
5. The manifest of the tag has the right version: `git -C <submodule-dir> show <stable-tag>:scripts/ai/manifest.json` has `"name": "ai-agent-manager"` and `"version"` equal to `<x.y.z>`.

If a check fails, stop and report the exact output. The folder you added is not trusted: tell the user, and offer to remove it. If all checks pass, check the tag out detached and confirm:

```text
git -C <submodule-dir> checkout --detach <stable-tag>
git -C <submodule-dir> rev-parse HEAD
```

`HEAD` must equal `<tag-commit>`. `git -C <submodule-dir> status --short` must print nothing.

## Step 5: Dry run

Run from `<project-dir>`:

```text
node <submodule-dir>/scripts/ai/ai-agent.mjs --root <project-dir> install --from <submodule-dir> --version <x.y.z> --dry-run
```

Read the whole plan. Report what would be created, updated or kept, and the Git mode: `git mode: submodule` for a registered submodule in a project without a lock file; for a clone that is not a registered submodule, `pinned` when the clone is a clean Git checkout with an https or ssh `origin`, otherwise `vendored` (the output says so). The installer refuses a submodule that has uncommitted changes, is not at the release tag `v<x.y.z>`, or has no https or ssh `origin`, and it refuses `--with-tests` in the submodule mode. If the plan lists conflicts, or the exit code is not 0, stop and ask the user. Do not add `--force`. If the project has no `package.json`, the installer skips the `ai-agent` and `ai:prepare` scripts (it never creates the file); tell the user and use the command `node <submodule-dir>/scripts/ai/ai-agent.mjs --root .` directly.

## Step 6: Install

When the plan is clear and the user accepts it, run the same command without `--dry-run`:

```text
node <submodule-dir>/scripts/ai/ai-agent.mjs --root <project-dir> install --from <submodule-dir> --version <x.y.z>
```

Report the output. The output shows the line `submodule: <path> (recorded in the lock)` and `git mode: submodule; the engine stays in the submodule ...` when the source is a registered submodule, and a backup path before changes to existing files. Check that no `scripts/ai` or `tests/ai` folder was created in the host.

## Step 7: OpenCode and OpenSpec

- OpenCode: the installer generates `.opencode/opencode.jsonc` (a local overlay) and, in the host root, `opencode.jsonc` with the line `// ai-agent-manager:generated` at the top, and writes the plugin `.opencode/plugins/ai-agent-manager.js`: in the submodule mode it is the launcher (one `export` line that loads the plugin of the submodule and takes the project root from OpenCode), in the copy modes it is the copied plugin. If OpenCode runs in WSL while the host is on a Windows drive, say so to the user and check after the restart that the plugin loaded (`<ai-agent> doctor`, `<ai-agent> stats`). A root `opencode.jsonc` without that line is foreign: it is not touched. If the output says a foreign file blocks the overlay, report it and do not overwrite it. Tell the user to restart OpenCode so that it loads the plugin and the configuration.
- OpenSpec: keep `openspec/` and `AGENTS.md` as they are. Do not edit them unless the user asks. You may suggest adding a line to `AGENTS.md` that points to the manager rules, and add it only if the user agrees.

## Step 8: Agents and profile

Never assume that GPT or Claude exists. Run:

```text
<ai-agent> providers --check
<ai-agent> models --check
<ai-agent> profiles
```

From the output, find which providers are logged in and which registry models OpenCode lists. Propose a profile: `hybrid`, `economy` and `quality` need two allowed providers that are logged in; `gpt-only` and `claude-only` need one. If no profile fits, say so and invent nothing. Apply a profile only after the user confirms:

```text
<ai-agent> use <profile>
```

The project's own agents stay in `.opencode/agents`, its registries in `.opencode/config` and its profiles in `.opencode/profiles`. The installer copies these seed files only when they are missing and keeps a changed copy. Do not overwrite them. If a role file refers to a file such as `AGENTS.md` that the project does not have, tell the user and do not create it unasked.

## Step 9: Environment variables

Explain these to the user. The manager reads environment variables `AI_*` only; it does not read `.env` files. A template with comments is `<submodule-dir>/.env.example`.

- `AI_STATS`: usage statistics are on by default; `AI_STATS=0` switches them off.
- `AI_ANALYTICS`: task analytics are on by default; `AI_ANALYTICS=0` switches them off. `AI_ADVISOR_ENABLED=1` and `AI_ADVISOR_MODEL=<provider>/<model>` switch on the optional AI Advisor (off by default).
- `AI_LANG`: `en` or `uk` (default `auto`).
- `AI_WEB_ENABLED=1`, `AI_WEB_PORT`, `AI_WEB_AUTO_PORT`: the optional web panel (off by default).
- `AI_MAX_AGENTS`: the limit of simultaneous agents (default 5).

The same keys can be set per computer with `<ai-agent> config set <key> <value>`. Set nothing without the user's request.

## Step 10: Git ignore and tracking

Run:

```text
<ai-agent> git status
```

Check that the managed block in `.gitignore` (between `# >>> ai-agent-manager (managed)` and `# <<< ai-agent-manager`) exists, and that the installer created or updated the same kind of block in `.gitattributes` (the lines for `.opencode/ai-agent-bootstrap.mjs` and `.opencode/ai-agent-manager.lock.json`, both `text eol=lf`). Do not commit unless the user asks. Report this list:

- to commit: `.gitmodules` and the submodule pointer `<submodule-dir>` (submodule method), `.opencode/ai-agent-manager.lock.json`, `.opencode/ai-agent-bootstrap.mjs`, the project's own `.opencode/agents`, `.opencode/config` and `.opencode/profiles`, the changes to `package.json`, `.gitignore` and `.gitattributes` (the managed block of `.gitattributes` keeps the bootstrap and the lock file on LF line endings, whatever `core.autocrlf` says; commit `.gitattributes` together with the bootstrap);
- also to commit in the submodule mode: the launcher `.opencode/plugins/ai-agent-manager.js`;
- ignored: `.opencode/runtime/`, `.opencode/local.json`, `.opencode/opencode.jsonc`, the generated root `opencode.jsonc`, and in `pinned` mode the restored engine (`scripts/ai/`, the plugin). In the submodule mode nothing of the engine is ignored, because nothing is copied. The submodule path is never put into the ignore block.

If the project was installed earlier in `vendored` mode, do not run `git untrack`. Tell the user that `<ai-agent> git untrack` exists (a dry run without `--yes`) and let the user decide.

## Step 11: Exclude the manager from the host's own checks

The host's own linter, formatter and test runner must not process the manager. Tell the user what to exclude:

- the submodule folder `<submodule-dir>` (in the submodule mode this is all: no copies exist in the host);
- only in the copy modes: the copied engine `scripts/ai`, the plugin `.opencode/plugins/ai-agent-manager.js` and `tests/ai` (present with `--with-tests`);
- a test command such as `node --test` without paths would run the manager tests from these folders: give it explicit paths of the host's own tests.

Offer to make these changes in the host's own configuration files (ignore files or exclude lists of its linter, formatter and test scripts). Do it only if the user agrees, and tell the user which files you changed.

## Step 12: Bootstrap check and new machine

Run:

```text
node .opencode/ai-agent-bootstrap.mjs --check
```

It verifies the commit, the tag, the manifest and the checksums and writes nothing. Tell the user the command for a new machine. After cloning the host with submodules (`git clone --recurse-submodules <host-url>`, or `git submodule update --init` after a plain clone), run:

```text
node .opencode/ai-agent-bootstrap.mjs
```

or `npm run ai:prepare` when `package.json` has that script. The bootstrap initialises the submodule, verifies it against the lock file (commit, tag, manifest, checksums) and runs the local setup (the generated configuration, the managed blocks, the `package.json` scripts). In the submodule mode it never copies an engine, and a clean `git status` after it is the expected result. In the copy modes it also restores the engine; if the manager was added by a plain clone, it clones the pinned commit from the `remote` recorded in the lock file.

## Step 13: Check the installation

Run:

```text
<ai-agent> doctor
<ai-agent> validate
<ai-agent> version
<ai-agent> status
<ai-agent> preflight
```

Report problems with the exact output (the `FAIL` and `WARN` lines and the `error:` lines). `preflight` makes no model request: a missing tool or a permission issue it reports is an environment problem, so tell the user the cause and do not change global permissions to hide it. Optional tools (`pwsh`, `powershell`) give a warning only. Do not hide a warning. Do not fix a failure by editing the engine: tell the user the cause. Optionally, when the user wants to see the panel, enable it with the user's consent (`<ai-agent> config set web.enabled true`) and run `<ai-agent> web start`.

## Step 14: Final report and the user's task

Summarize: the version and the commit, the Git mode, the submodule path, the profile, the list of changed files (`git status --short`), and what is left for the user to do. Print the commands to start:

```text
<ai-agent> run
<ai-agent> web start
<ai-agent> stats
<ai-agent> task begin <id>
<ai-agent> analytics
<ai-agent> advisor list
```

`web start` needs `web.enabled`; `advisor` needs `advisor.enabled` and `analytics.enabled`; `task` and `analytics` need statistics and analytics to be on. State the boundaries: one manager instance serves one project, there is no central panel for several projects, nothing is optimized automatically, and every recommendation is a proposal that the user confirms. Do not commit. Then go back to the development task the user gave you.
