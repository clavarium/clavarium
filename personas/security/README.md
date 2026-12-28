# Security personas

How the project behaves when a flaw is reported or found. One file each, in the order of the story: someone reports, we notice, we fix, we write the record, we announce, users update.

| Persona | File | Reviews |
|---|---|---|
| The researcher | [researcher.md](researcher.md) | answers to a reporter: delay, honesty, credit, silence until the fix |
| The watcher | [triager.md](triager.md) | channels watched, the first move, the route by gravity |
| The fixer | [fixer.md](fixer.md) | red test first, minimal fix, guard, neutral commit, no exploit in the repo |
| The advisory writer | [advisory-writer.md](advisory-writer.md) | title, versions, CVSS, CWE, credit, workaround, one CVE per defect |
| The public voice | [public-voice.md](public-voice.md) | "Security" line, post, thanks, questions, calm tone |
| The worried user | [admin-user.md](admin-user.md) | am I affected, which version, how to update, workaround |

## How to use them

On a text (answer to a reporter, advisory, release line, post):
- Give the text exactly as it will be sent, with the dates (report, fix, release). Without dates, no verdict.
- Run the researcher, the advisory writer and the worried user on it, each answering in one line. Add the public voice if it is public.
- Check that the same facts (versions, delay, workaround, credit) are said the same way everywhere.
- Nothing public goes out without the maintainer's approval of the exact text.

On a fix (diff and tests):
- Give the diff, the test and the raw output before and after. The fixer judges; the advisory writer reads the commit message and checks that it teaches no attack.
- Every real flaw: a failing test first.

On a report that arrives:
- The watcher goes first: what, versions, gravity, told to the maintainer at once. Then the route by gravity.

Rules:
- A persona is a reader, not an authority; the maintainer decides.
- No names or addresses of third parties in these files.
- Nothing about a flaw is public before the fixed version can be installed.
