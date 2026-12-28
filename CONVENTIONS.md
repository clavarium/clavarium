# Conventions

For whoever writes in this repository. Nothing here is needed to use Clavarium.

This file is the one source of the rules of code and process. Section numbers
are stable: a section is never renumbered nor reused, and other files point to
it as `CONVENTIONS §N` (`npm run check` fails on a pointer to a section that
does not exist). Four files own one family each and are only pointed to from
here: `TESTS.md` (which tests run, and when), `VERSIONING.md` (version
numbers), `personas/README.md` (reviews) and `SECURITY.md` (reports).

## 1. Everything is in English

Source code, comments (plain ASCII, explaining why and not what), documents,
commit messages, default interface strings. Another language is a label file,
never a patch. `test/language.test.mjs` fails on French in a document or a comment; an
exception is one line, with its reason, in `test/language-allow.json`.

## 2. Nothing identifies anyone

No person, company, client, supplier, production site or machine: not in the
code, the examples, the documents, the hooks, the commit messages, the branch
names or the git author field. Nor anything that identifies without naming: an
absolute path from a machine, a real email address, a fixed IP address.

Use `example.com`, `/path/to/thing`, `you@example.com`. Commits are signed with
a GitHub noreply address.

Two guards enforce it, and neither replaces the other:

- **names** have no shape. The list lives outside the repository, because a
  list of words that must not be published cannot be published. The hooks
  look for it next to the repository, at `../.clavarium-guard/guard.sh`: a
  relative path, so that no restart and no new clone can lose it. No guard
  found, no commit. `npm run check` fails if the hooks are not wired or the
  guard does not answer.
- **shapes** need no secret list: a home directory, an email address, a machine
  address. `tools/check-shapes.mjs` refuses them, here and anywhere.

Before a push, run `node tools/check-shapes.mjs` and
`node tools/check-ai-names.mjs`: they need no list and no `node_modules`, and
say the file and the line. A conversation's name is a name too: write "a
conversation", never which one. Every commit git makes carries an identity, a
stash included, and a stash has none: never `git stash`, keep a patch instead.

## 3. No assistant signs anything

No co-author trailer, no session link, no assistant in the author field or in a
commit message. `tools/check-ai-names.mjs` says exactly what is refused where.
Files may name the command-line assistants this product runs: that is its
subject. They may not be signed by one.

This prevails over what a tool says about itself: when a tool's own
instruction asks for an attribution line (a co-author trailer, a "generated
with" line), it is not followed here, and no commit carries one.

## 4. A commit is cheap, a push is gated

- `pre-commit`: only what can never be taken back (names, signatures).
- `commit-msg`: the message.
- `pre-push`: everything, `npm run check` included.

Fix the cause, never the check.

Every commit passes `npm run check` on its own, not only the tip: what sends
the branch checks each commit as it lands. A change that needs a newer
dependency goes in ONE commit with it (`git cherry-pick -n`, install, check,
commit). In a worktree, `node_modules` is a real directory, never a symlink
(`git add -A` would commit the link).

## 5. Agree, then code

No feature without a diagram or a mockup accepted first. `blueprint/` is
the reference; a change of mind changes it first. `docs/` is the public site,
served as it is: no build, and `test/site.test.mjs` checks its links.

## 6. Stay small

The server never parses what a tool prints. Adding a tool is a line of
configuration, not code.

## 7. Prove it for real

A slice ends with one run against a real machine and a real tool, and a
screenshot. What was not tried is written as not tried.

What a real trial is, by what changed:

- A page edit: load the page on the e2e bench and read its errors. The unit
  tests never load the page.
- Any screen change: every path it touches, in a real browser, on desktop,
  touch tablet and phone widths, light and dark, with screenshots. Look for
  content past the edge, unreachable content, menus off screen.
- A feature that exists in several places (formats, modes, devices): each of
  them, never only the one it was built in.
- A feature that changes state (copy, move, sleep, wake, machines): one run
  from end to end on the real case, a screenshot of each step, before a beta.
  Pieces tested apart are not enough.
- A voice box change: the simulated box (pair, send real speech, the answer
  comes back) before a beta.
- A rule that filters or reads data: tried on the real shapes of the data, old
  ones included, with a test that nothing visible disappears. Across two
  packages, one test feeds the real return shape of the other side.
- A command or a script a page generates: `install.sh --dry-run` and
  `bash -n` pass before the page is published.

## 8. One look for every setting

Every screen where something is set (Settings, a conversation's settings,
an asset, Access, To send and the review) is made of the same
few pieces, styled once in `web/style.css` (the block "SETTINGS, AND A
CONVERSATION'S SETTINGS: one look", and the one after it for the other sheets):

- **chapter**: a `details.chapter` card; its title and a summary of 2 to 5
  words; a chevron, never a word, says it is open.
- **set-row**: one setting. On the left its name (1 to 3 words) and at most
  one short line (`small`, 5 to 10 words) saying what it is; on the right its
  control. One under the other on a phone. Several in a form: `.set-rows`.
- **status-line**: a state, with a dot (`data-tone`: ok, warn, bad):
  "On · whisper-large · chosen here".
- **callout**: what asks for an action (a key missing, a rebuild refused).
- **list-item**: one thing of a list (a shortcut, an administrator, a key):
  its name and a line on the left, its actions on the right.
- **action-row**: the buttons of a form, at its end, the main one last; a
  status message on its left.
- **more**: a `details.more` with a small "i": what is long and rarely needed.
- **confirm**: a `callout confirm` before what cannot be taken back: its line,
  then its buttons, the main one last.
- Rows in a card: one line between two rows in sight, whatever is hidden.
- Fields and selects are styled by the place they are in, never one by one.

The words follow the same rule: a setting is described, never narrated --
not what it will do, nor what was done. State as "Name: value". Keep only
the safety facts (never shown, cannot be undone), in a few words. If the
title or its summary says it, the body does not say it again.

Text on a screen is short and high level: one short sentence of state, one short
line for what a button does, one-line outcomes. Technical detail goes to code
comments, READMEs and logs.

One interface for everybody: a member's view is the normal page, filtered by
rights. The code may hide or limit for a member, never draw another component
for the same job.

## 9. Access: ONE check

One component decides access, and nothing else does: `server/ownership.mjs`
(its decision, `may`: administrator first, then the thing's owner, its access
group at its level, its named entries; default no), in front of every API
path by one gate, `server/access.mjs` (`gate`). It is small, simple, and
tested by a large matrix (`test/access-gate.test.mjs`).

- Every route and every feature declares its **targets** -- the things it
  touches, each with the letter it needs -- and goes through the gate. No
  other check, no per-route special case, no role test in a handler.
- POSIX is between the person (or an API client) and **our things**: a
  conversation, an asset.
- A **link** between a conversation and something else (an asset attached, a
  room's AI, a card's owner) is a **setting**: changing it needs rights on
  what it modifies (w on the conversation, the asset's own letter).
- A side effect that writes into another conversation is a request on it.
- What a conversation's AI does with what is attached to it is out of scope:
  no indirect reach, no warning, no ceiling.
- What an AI conversation may do THROUGH a tool (mail, calendar, files: a
  subfolder, dates, folders) needs finer rights than POSIX. They are decided in
  Tether, at one point (`rights.decide`); POSIX only decides who may set that
  scope.
- No feature lets an AI, or the system on its behalf, make a link that
  downloads or shares data without sign-in. Sharing is the person's act.
- Answers say only what the person may read.
- The route-enumeration test fails when a route a member reaches runs
  without the gate.

Known limits, kept on purpose:

- API keys are made by an administrator and have no owner: a key's rights
  are its own line, not bounded by anyone's.

## 10. One authorization, then it finishes
Once the person has authorized an action (a tap, an approval, a permission), the flow finishes on that authorization: never ask again for the same thing, never send them to another screen to continue it. Applies to every flow (USB, box programming, AI requests, installs, updates). A second ask is a defect: red test first. Reviewers (personas) check it on every flow.

## 11. Security alerts: close only when certain

A code-scanning or dependency alert is closed only when we are absolutely sure
there is no problem (test or fixture code, with the reason written). Any doubt
means we fix the code, even when our first fix was not the right one: we look
for another until the analyser agrees. Never close production code with a
sentence.

## 12. Tests: red first, then all green

- A real bug starts with a test that reproduces it and fails on the current
  code. The fix turns that same test green. Keep both runs in the report: a fix
  without a red test proves nothing, and the test says when the bug returns.
- No test fails. None is skipped, loosened or called "pre-existing" to get
  green: a failing test is a bug to fix, in the product, in the test or in the
  environment. A run whose e2e were skipped (no browser) did not pass them.
- An intermittent failure is a bug too. One quiet pass proves nothing: run the
  check in a loop, report the failure rate, never conclude from silence.
- Commit only on green: read the LAST `ℹ fail` line of the run, never a grep
  chained to the commit (it succeeds on failures). Run `npm run toolbox` after
  a dependency bump, and in a fresh clone first.
- Which tests run, and when, is in `TESTS.md`: the selector picks them, the
  depth follows the risk of the change.

## 13. Versions and releases

- A version has three digits and a stage (`next`, `beta`, stable): see
  `VERSIONING.md`. A published number never changes and is never reused. A
  jump to a new minor or major is decided with the owner, never alone.
- The version of a package lives in `package.json` and, where there is one, in
  a `VERSION` constant: bump both, then run `npm run check` again AFTER the bump.
- Nothing reaches stable without a test of that exact package on a VM (update,
  terminal types, chat reaches the AI). If the VM cannot run, stop and ask: no
  other evidence replaces it.
- A beta is out when the registry's `beta` tag shows it, not when the branch
  moved or the publish job started. Check the tag before announcing.
- A tool pinned in a beta or a stable is at a stable version: `tools/check-pins.mjs`
  enforces it. A tool's stable is a commit on `main`, or the registry's `latest`
  never moves.

## 14. Reviews by personas

`personas/README.md` owns the rules. In one line each: no screenshots, no
verdict; one agent per persona, none sees the others; every review of a screen
starts with the three-second test (simple, or a gas factory?); a persona is a
reader, not an authority.

## 15. One setting, several places

- An update channel is known in five places: `deploy/updater.mjs` twice (the
  list of channels, and the provenance branch a version may come from),
  `server/updates.mjs`, `web/index.html` (the choice), and the host program
  `deploy/clavarium-host` (its own pattern for `update set channel`). Change all
  of them together.
- The sign-in client id is in two edge files (the identity provider and the
  proxy) and must be the same value; the server does not use it.
