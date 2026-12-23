# Which tests run, and when

The choice is computed, nothing is classified by hand. Every run records what each test really loads, in `tools/test-coverage-map.json` ({ commit, date, tests: { test file: [source files] } }); `tools/last-green` holds the last commit where the whole suite passed.

- `npm run test:change`: the checks, then the tests whose map line holds a file changed since last-green (git diff + working tree), the `always` smoke scenarios (manifest), and any test the map does not know or that changed since its line was recorded.
- `npm run test:release`: the checks, then every test.
- `npm run test:map`: the whole suite with the collection; `--only a,b` a subset. Night task, 02:30: `npm run test:map`, then commit `tools/test-coverage-map.json` + `tools/last-green` on next.
- Every run through the selector (`--run`) records the coverage of the tests it ran (always on, about +30 %) and updates only their lines (message "carte mise à jour, à committer"; we do not commit for you). Only a complete run at 0 failure on a clean tree moves last-green.
- `node tools/test-select.mjs --list` shows the files; `--base REF`, `--head REF`, `--cat chat,box` (screens by hand), `--important`.
- In doubt everything runs, one line says why ("Doute : tout est lancé, parce que ..."): a changed file the map does not know (new files are no doubt), `deploy/`, the selector or the manifest, `package.json` beyond its version, `web/app.js` over 200 lines or beside over 3 screens, over 40 files, `--important`. `web/app.js`, `style.css`, `index.html` select only the general e2e: add the screens with `--cat`.
- No map yet, or older than 150 commits: the old manual classification (`fallback` in `tools/test-manifest.json`) serves, and says so.
- The manifest holds only what is not computable: the readable name of each domain, the table path -> domain (a test's category = the domain of most of its own sources), the smoke tests (`always`), the exceptions (`ignored`).
- `TESTS-MAP.md` is generated from the map (`node tools/test-map.mjs`). `npm run check:tests` warns (never fails) when the map is missing or too old.

How it observes: `node --test` of one file with NODE_V8_COVERAGE (the server and every process it starts), plus a preload noting the files read (pages served to the browser). A source counts when one of its functions ran. A browser is not measured: a served page counts as loaded.
