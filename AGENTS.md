# Instructions for assistants

Read `CONVENTIONS.md` first: it is the one source of the rules of code and process, and its section numbers are stable. This file only says where each rule lives. Nothing is copied here: to change a rule, change it at its source.

| Rule | Where |
|---|---|
| Language, nothing identifies anyone, no signature, commits and pushes, agree then code, real trials, one look, one access check, one authorization, security alerts, tests (red first, all green), versions and releases, reviews, settings in several places | `CONVENTIONS.md` §1 to §15 |
| Which tests run, and when; the gates (landing, beta, stable); the selector | `TESTS.md` (and `TESTS-MAP.md`, generated: every test by feature) |
| Version numbers and stages | `VERSIONING.md` |
| Personas and how they review | `personas/README.md` |
| Reporting a security flaw | `SECURITY.md` |
| How to work in the repository (install, hooks, guard) | `README.md`, "Working here" |

Tests in one line: `npm run test:change` runs what the change needs (the choice is computed, details in `TESTS.md`); `npm run test:release` runs everything; `npm run check` is what a push runs.
