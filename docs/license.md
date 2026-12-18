# Licence

Українська: [uk/license.md](uk/license.md)

The code of ai-agent-manager is published under the MIT licence. The text is in [../LICENSE](../LICENSE); the copyright holder is anatoliWeb (the owner of the repository), year 2026. The owner confirmed this choice for release 0.2.3.

## What is covered

- `LICENSE` holds the standard MIT text.
- `package.json` has `"license": "MIT"` and `"author": "anatoliWeb"`. It stays `"private": true` only to prevent an accidental `npm publish`; the manager is not published as an npm package.
- Both README files state the licence in the first lines.
- A host project that connects the manager (as a submodule or by copying files) uses it under the same licence. The host keeps its own licence for its own code; the MIT notice and the copyright line apply to the manager files.
- The decision is recorded as the task 4.1 in [../openspec/changes/roadmap-after-v0-1/tasks.md](../openspec/changes/roadmap-after-v0-1/tasks.md).

## Third-party licences

Development dependencies (used only to run the linter and the formatter; they are not shipped with the engine and the engine has no runtime dependencies). All 88 packages of `package-lock.json` were checked by their `license` fields:

| Licence      | Packages | Examples                                                                     |
| ------------ | -------- | ---------------------------------------------------------------------------- |
| MIT          | 63       | `eslint`, `prettier`, `globals`, `acorn`, `ajv`, `chalk`                     |
| Apache-2.0   | 12       | `@eslint/core`, `@eslint/plugin-kit`, `@humanfs/node`, `eslint-visitor-keys` |
| BSD-2-Clause | 6        | `espree`, `esrecurse`, `estraverse`, `esutils`, `uri-js`                     |
| ISC          | 5        | `minimatch`, `glob-parent`, `which`, `isexe`, `flatted`                      |
| BSD-3-Clause | 1        | `esquery`                                                                    |
| Python-2.0   | 1        | `argparse`                                                                   |

All of these are permissive licences, and none is a copyleft licence. They are compatible with MIT. None of them is a runtime dependency, and none is copied into the repository or into a host project.

Shipped third-party code: the chart library of the web panel, Chart.js 4.6.3 (MIT), with the library @kurkle/color 0.6.6 (MIT) bundled in it (`scripts/ai/web/public/vendor/chart.umd.js`). It is vendored unchanged, and its licence text `chart.LICENSE.md` and the list `THIRD-PARTY.md` are in the same folder. The notice stays with the file when the engine is copied into a host project. It is not an npm dependency of this project.

## Checking it again

The check is a read of the `license` field of every package in `package-lock.json` (for example with a ten-line script over `node_modules/*/package.json`). Run it again when a dependency is added or updated, and add a row to the table above when a new kind appears. A copyleft or unknown licence needs the owner's decision before it enters the repository.
