# GDC Lens: repo map

Read this before opening files. Open only what the task needs.

- `web/`: the site (plain JavaScript + Vite, hash routes, no framework)
  - `src/main.js`: header, navigation, Features menu, routing
  - `src/style.css`: the whole design (colour tokens at the top)
  - `src/pages/<route>.js`: overview, predict, evidence, labels, hospital, fairness, research, live, methods
  - `src/lib/features.js`: icons, one-tap links, tool list
  - `src/lib/starter.js`: example cards, raw rows, paste box
  - `src/lib/examples.js`: synthetic example data
  - `src/lib/ui.js`, `dom.js`, `charts.js`: shared building blocks
  - `tests/*.test.js` unit tests, `tests/e2e.mjs` browser and accessibility tests
- `gdclens/` Python analysis, `tests/` its tests
- `results/`, `data/`, `docs/`: generated numbers, inputs, write-ups

Commands: `bash run.sh setup | dev | test | e2e | ship "message"`

Rules
- Do not change published numbers by hand; they come from the analysis code.
- Examples must be synthetic. Keep the research-use notes.
- Pushing to `main` runs CI and deploys GitHub Pages.
