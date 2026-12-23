# Which tests run, and when

Every test file has a category (its domain) and a level, in `tools/test-manifest.json`. `npm run check:tests` fails if a test is not classified: none is ever forgotten.

- **always**: every change. All unit tests, the static checks, and a few smoke scenarios (about 7 min).
- **touch**: replayed when the change touches a path of the test's category (boxes, chat, timers, machines, updates, access, planning, binders, files, mail, git, tools, network, core, web, site).
- **release**: only for a production release, the night, a stable: everything, including the slow journeys.

Commands:

- `npm run test:change`: the checks, then always + the touch tests of the categories your diff touches (against origin/next).
- `npm run test:release`: the checks, then every test (the same as `npm run check`).
- `node tools/test-select.mjs --list` shows the files without running them; add `--base REF`, `--head REF` (a past commit), `--cat chat,box` (add categories by hand).

Example: touching `server/timers.mjs` runs the unit tests, the smoke scenarios and the timer scenarios, alone. Touching `web/app.js` or `web/style.css` (shared by every screen) runs the general web scenarios; add the screens you changed with `--cat`.

A new test file: add one line to the manifest (category, level, estimated seconds). A new source file: add it to a category's paths. Nothing is skipped: a test only waits for the level that asks for it.
