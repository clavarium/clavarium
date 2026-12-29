# Which tests run, and when

This file owns the family. The rules of testing itself (red test first, nothing failing, nothing skipped) are `CONVENTIONS.md` §12.

## What each gate runs

Depth follows the risk of the change (machines, disks, updates, the host program, sign-in, boxes go deeper; a wording or a colour stays light). Say which depth was chosen when reporting.

- **Landing a change on next**: the selector's choice, `npm run test:change` (it diffs against next). Not the whole suite. You may add tests of your own; at the slightest doubt, run everything and say so. Point `CLAVARIUM_E2E_PLAYWRIGHT` at a browser: without it every e2e is skipped, which is zero tests run, not a pass. Check the summary says `skipped 0`.
- **Beta gate**: the checks, ALL the unit tests, the e2e selected against the PREVIOUS BETA (`node tools/test-select.mjs --base origin/beta --head HEAD`, never last-green, which may be stale and turn the selection into everything; this is the run to make and report before sending), then a short trial on a VM: update to the candidate and assert the installed version is the candidate, the page's terminal opens and takes a typed command, a chat message reaches the AI, the touched screens. A voice box change adds the simulated box. Expected total under one hour: stop and look if it goes past.
- **Stable**: the full e2e, and the VM test of the exact package (`CONVENTIONS.md` §13).
- **Nightly, 02:30**: the whole suite with the collection (below). Measured 23-12 on one vCPU: the unit tests about 4 minutes, the full e2e about 59 minutes (298 scenarios).
- **CI** (the publish workflow, `.github/workflows/publish.yml`) runs, on a push to next, beta or main: `check:hooks`, `check:shapes`, `check:names`, `check:shell`, `tools/check-pins.mjs` and `npm test`, never the e2e (they need a browser and a running server), and not `check:tests` nor `check:rules`. The VM trial is the real-machine level. Read the workflow before saying what CI covers.
- **What a push runs** is the next section: it is what `hooks/pre-push` does, and the keeper that sends a branch asks the same questions.
- **Trial VM acceptance** (`npm run acceptance`): one run at baseline quality is the validation, with at most one retry for a known timing flake. No repeated runs (the load makes other heavy tests time out, which is not a regression), and no stop/start of the VM during a validation (the conversation machines come back cold and fail every "terminal is live" test). The loop of `CONVENTIONS.md` §12 is for hunting one intermittent failure, a single test run alone; it is not a way to validate a build.
  - **Baseline quality**: the run's only failures, if any, are known timing flakes; every other test passes.
  - **Known timing flake**: a test that exceeds its time limit under load and passes when run again. Today two, both of the git repository screens (the branch diagram and the "Last checks" card): 0.2.30-next.3 went from 20 of 22 to 22 of 22 on the one retry. Retry only those, once. A different test failing, or one of them failing twice, is a failure to look at, not a flake. A Resize test that timed out leaves the VM enlarged (4 GiB): give the memory back and let the VM warm up before any acceptance.
- Never two full e2e runs at once: they write the same summary and logs.

## What a push runs

Read from `hooks/pre-push` and `tools/prepush-select.mjs` (the hook is the truth; this text follows it). `npm run check` alone is only one of the cases.

- **Every push**: the names guard (`hooks/guard.sh`), then `tools/check-ai-names.mjs` over the commits being pushed (no assistant signs one).
- **Words only**: when every changed file is under `personas/` or `docs/shots/`, or is a `.md` file outside `server/`, `toolbox/`, `web/`, `deploy/` and `relay/`: the shapes (`check:shapes`), and nothing else; no unit test. Other files under `docs/` (the site's pages) add the site test, `test/site.test.mjs`. Any other file, or a new branch: it is code.
- **Code, a push that moves next forward** from a commit this machine knows, with a usable map, no doubt and a selection that is neither empty nor everything: `check:hooks`, `check:shapes`, `check:names`, `check:shell`, `check:tests`, every unit test (`npm test`), then only the e2e the selector computes on the map. The base is `tools/last-green` when it is behind the remote commit, else the remote commit.
- **Code, everything else**: a push to beta or main, a new branch, any other ref, several refs at once, the selector in doubt or failing: `npm run check`, which is the guards (`check:rules` included), every unit test and every e2e.
- With no browser (`CLAVARIUM_E2E_PLAYWRIGHT` unset) every e2e is skipped, which is not a pass: the hook says so, and refuses with `CLAVARIUM_PREPUSH_E2E_STRICT=1`.
- `--no-verify` bypasses the hook, as every hook.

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

How it observes: `node --test` of one file with NODE_V8_COVERAGE (the server and every process it starts), plus a preload noting the files read (pages served to the browser). A source counts when one of its functions ran. A browser is not measured. What every e2e does by starting (the server, the page) is set aside: a probe (`tools/coverage-baseline.mjs`, made when missing and by each complete run, committed as `tools/test-coverage-baseline.json`) lists it, and an e2e is tied to the sources it uses beyond it. The files of the page (`web/**`) are loaded by every page: their e2e are those of their domain (the general ones for `app.js`, `style.css`, `index.html`).

## The e2e in parallel lanes

`--run` (test:change, test:release, test:map) runs the unit tests one after the other and the e2e in up to 3 lanes (`tools/test-lanes.mjs`). Lanes = min(3, MemAvailable / 1,6 GB) read at the start, at least 1; before each start MemAvailable must be at least 1,3 GB (else it waits); below 0,8 GB nothing new starts, what runs ends (never killed), the rest is reported "not run" and the code is not zero. A wait with nothing running stops after 10 minutes. `--lanes 1` or `CLAVARIUM_LANES=1` makes it serial. The results are those of a serial run (same status per test, its output in one block when it ends, code not zero as soon as one failed).

Isolation: every e2e starts its own server on port 0 in its own mkdtemp folder (bench.mjs, tmux names per bench), so nothing is shared. A test that must not share the machine goes in `serial` of `tools/test-manifest.json` with its reason; it runs alone after the lanes (none today).

The lanes are ONE heavy job: start them under the memory lock of your machine, declaring about 4500 MB with 3 lanes and 1500 MB with `--lanes 1`. Inside, the lanes rely on MemAvailable, which already counts every other job, so they never take what another job holds.
