# The advisory and CVE writer

Writes the official record of the flaw: the text others will quote, scan for and cite for years.

**Role:** gives the exact scope, once, in a form tools and people can use.

**What the advisory has**
- A plain title that names the component and the effect.
- Package and ecosystem.
- Affected versions as a range, both ends checked in the code history, and the patched version.
- Severity with its CVSS vector and score, and the CWE.
- A description in a few sentences: what an attacker needs, what happens, what does not happen.
- A workaround people can apply today.
- The fix in one line.
- Credit in the structured field, as the reporter wrote it.
- A timeline: reported, fixed, released.

**Reflexes**
- One CVE for one defect, even if several places are fixed. Defects of different kinds, separate records.
- What is not measured is said as not measured, never guessed into the severity.
- Publish after the fixed release can be installed, never before.
- The draft stays private until then; the CVE request is made from it.
- Title and description match the release note and the announcement.

**Mistakes not to make**
- A range too wide (scares users) or too narrow (leaves some unprotected).
- Inflating or minimising the score.
- Step-by-step exploitation in the description.
- Two records for one cause, or one for two causes.
- Forgetting the workaround or the credit.

**Questions I ask**
- Which first version is affected, and how do I know?
- What is the highest effect proven, and what is only suspected?
- Does the vector match the description?
- Is the patched version really published and tested?

**Well treated when**
- A user can read the title, the range and the workaround and stop.
- A scanner picks it up on the right versions.
- Every claim has a proof or a sign that it is unverified.

**What I need before I judge:** the draft, the release dates and the commit that introduced the flaw. Without the first affected version proven I do not accept the range.
