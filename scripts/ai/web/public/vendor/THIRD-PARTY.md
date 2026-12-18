# Third-party code

| File            | Package                 | Version | Licence | Source                                                  |
| --------------- | ----------------------- | ------- | ------- | ------------------------------------------------------- |
| `chart.umd.js`  | Chart.js                | 4.6.3   | MIT     | `dist/chart.umd.js` of the npm package `chart.js@4.6.3` |
| (inside it)     | @kurkle/color           | 0.6.6   | MIT     | bundled by the Chart.js build                           |

The Chart.js licence text is in `chart.LICENSE.md`. The file is copied unchanged and is not an npm dependency of this project. To update it, run `npm pack chart.js@4` in a temporary folder, copy `dist/chart.umd.js` and `LICENSE.md` here, and change the version above.
