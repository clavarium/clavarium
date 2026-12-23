# Instructions for assistants

## Comment on teste

Details: `TESTS.md`. The map of every test by feature: `TESTS-MAP.md`.

- Three levels: **always** (every change: unit tests, static checks, a few smoke scenarios), **touch** (replayed when you touch the feature's source), **release** (production, night, stable: everything).
- `npm run test:change`: always + the touch tests of what your diff touches. `npm run test:release`: everything (about 1 h). `node tools/test-select.mjs --list`: the files, without running.
- In doubt, everything: a source without category, a shared file, `deploy/`, `package.json` beyond its version, a big diff or `--important` make the selector run all by itself.
- A new test is classified in `tools/test-manifest.json` (category, level, seconds), else `npm run check:tests` fails. A new source file goes in a category's paths.
- `TESTS-MAP.md` is generated: `node tools/test-map.mjs`, never by hand (the check fails when it is out of date).
- Before a beta: unit tests + the targeted e2e + the test-c gate. The full e2e: at night and before a stable.
