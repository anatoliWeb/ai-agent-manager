# Licence

Українська: [uk/license.md](uk/license.md)

The owner has not chosen a licence for the code yet. This page records the current state and the recommendation. Nothing here assigns a licence.

## Current state

- The repository has no `LICENSE` file.
- `package.json` has no `license` field and is marked `"private": true`.
- Until the owner decides, no licence is granted by the repository: the code is published for reading, and rights to copy, change and distribute it are not given.
- The decision is tracked as the task 4.1 in [../openspec/changes/roadmap-after-v0-1/tasks.md](../openspec/changes/roadmap-after-v0-1/tasks.md).

## Third-party licences

Development dependencies (used only to run the linter and the formatter; they are not shipped with the engine and the engine has no runtime dependencies). A search of the `license` fields in `node_modules` found these kinds:

| Licence      | Examples of packages                                                         |
| ------------ | ---------------------------------------------------------------------------- |
| MIT          | `eslint`, `prettier`, `globals`, `acorn`, `ajv`, `chalk`                     |
| ISC          | `minimatch`, `glob-parent`, `which`, `isexe`, `flatted`                      |
| BSD-2-Clause | `espree`, `esrecurse`, `estraverse`, `esutils`, `uri-js`                     |
| BSD-3-Clause | `esquery`                                                                    |
| Apache-2.0   | `@eslint/core`, `@eslint/plugin-kit`, `@humanfs/node`, `eslint-visitor-keys` |
| Python-2.0   | `argparse`                                                                   |

All of these are permissive licences. None is a copyleft licence, so none restricts the licence chosen for the code.

Shipped third-party code: the chart library of the web panel, Chart.js 4.6.3 (MIT), with the library @kurkle/color 0.6.6 (MIT) bundled in it (`scripts/ai/web/public/vendor/chart.umd.js`). It is vendored unchanged, and its licence text `chart.LICENSE.md` and the list `THIRD-PARTY.md` are in the same folder. The notice stays with the file when the engine is copied into a host project. It is not an npm dependency of this project.

## Recommendation

The recommended licence is MIT:

- it is permissive and short;
- it is compatible with every licence found above, including the vendored chart library;
- the engine has no runtime dependencies, so no dependency forces another licence.

This is a recommendation, not a decision. The owner chooses the licence and the copyright holder.

## Steps after the owner confirms

1. Add a `LICENSE` file with the chosen text and the copyright holder.
2. Set `license` in `package.json` (for example `"license": "MIT"`) and decide separately whether `private` stays.
3. Update the licence line in [../README.md](../README.md) and [../README.uk.md](../README.uk.md), and the notes in the CHANGELOG.
4. Check that the notice of the vendored chart library is still next to the library.
