# Instructions for assistants

## Comment on teste

Details: `TESTS.md`. The map of every test by feature: `TESTS-MAP.md` (generated).

- The choice of tests is computed: each run records which source files each test loads (`tools/test-coverage-map.json`); `tools/last-green` is the last commit where everything passed.
- `npm run test:change`: the tests that load a file changed since last-green, plus the smoke ones, plus any new test. `npm run test:release`: everything. `node tools/test-select.mjs --list`: the files, without running.
- Every run updates the map lines of the tests it ran: commit `tools/test-coverage-map.json` when it says "carte mise à jour, à committer".
- In doubt, everything runs by itself and says why (a changed file the map does not know, `deploy/`, `package.json` beyond its version, a big diff, `--important`).
- Night, 02:30: `npm run test:map` (whole suite with collection), then commit `tools/test-coverage-map.json` + `tools/last-green` on next.
- The e2e run in up to 3 lanes by free memory (`--lanes 1` for serial); as one heavy job: `heavy-run.sh --mem 4500 npm run test:change`.
- A new test needs nothing: it has no line, so it runs. Only `always` smoke scenarios and domain names are kept by hand, in `tools/test-manifest.json`.
- Before a beta: unit tests + the targeted e2e + the test-c gate. The full e2e: at night and before a stable.
