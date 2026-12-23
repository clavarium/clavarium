# Box programs: where a voice box's program comes from

Clavarium does not carry the program of a voice box. It keeps a list of **sources**: git repositories of box
programs. Gambeli's (`https://github.com/clavarium/clavarium-gambeli.git`) is the one it comes with. The owner can add or
remove sources in Access, Voice boxes, "Box programs": an explicit gesture, with the warning "This program will run on
your boxes", noted in What happened.

### What a source follows

One short value per source, « Follow: » in the page (under « Options » when adding; on the source's line afterwards, Gambeli's too):

| Value | Meaning |
|---|---|
| empty (« main ») | the main branch of the repository, as before |
| `stable` or `beta` | the channel for this source (the instance's by default) |
| a version, e.g. `0.1.54-beta.1` | only that version, whatever the channel; nothing if the file does not list it |
| anything else | the name of a branch, where `box-program.json` is read |

A reference is letters, digits and `.` `-` `_` `/` only (80 characters at most): no `..`, no `//`, no leading dash or dot. It is
given to git only after `--`, as `refs/heads/<branch>`, never as an option. Changing it is an explicit gesture with the same
warning as adding a source, noted in What happened. A branch or a version that is not there is a calm line in the page and offers
nothing. Sources recorded before this existed follow the main branch. A version is looked for in the file of the main branch.

### The same repository, several times

A repository can be listed again for another branch or version (a stable line and a beta line of the same program, say).
A duplicate is the same address **and** the same « Follow »; anything else is a new line, with its own id (the address plus what it
follows; a source with no « Follow » keeps the id it always had, and Gambeli's base source keeps `gambeli`). Gambeli's own address
can be added again with another branch. Changing what a line follows so that it would equal another line is refused. Removing a
line removes only that line. The limit of 8 sources counts every line.

When the server has no full image to flash a new box (the sheet of a new voice box), an administrator is sent to the list of
programs, a member is told to ask the administrator.

## The file `box-program.json`

At the root of each repository (the branch it follows: the main one by default):

```json
{
  "name": "Gambeli",
  "kind": "voicebox",
  "models": ["waveshare-esp32s3"],
  "releases": [
    { "version": "0.1.55", "channel": "stable", "file": "releases/gambeli-0.1.55.bin",
      "sha256": "<64 hex characters>", "size": 1234567 },
    { "version": "0.1.56-beta.1", "channel": "beta", "file": "https://example.org/gambeli-0.1.56-beta.1.bin",
      "sha256": "<64 hex characters>", "size": 1234890 }
  ]
}
```

- `kind`: `voicebox` (other kinds of boxes will have their own). `models`: the box models the programs fit.
- `releases`: only **published versions**, never a branch in progress. `channel`: `stable` or `beta`.
- `file`: a path inside the repository, or an `https` address (an IP address is refused).
- `sha256` and `size` (bytes, 1 KiB to 8 MiB) are those of the image.
- `full` (optional): `{ file, sha256, size }` of the merged image (bootloader, partitions, program) that a cable flash writes at 0x0 into an
  empty box; same rules as `file` (size up to 12 MiB). It must start with `0xE9` and, when its program (at 0x20000) says a version, the same one as the
  release. A bad one is left out; the program stays offered. The install step of the page offers it with its name and version.

## What the server does

- Reads the repository without running anything of it: a shallow, bare fetch (no checkout, no hook), the descriptor
  (64 KiB at most) and the image read with `git cat-file`. Timeouts everywhere.
- Checks the sha256 **and** the size of the image, that it starts with `0xE9` (an app image: the merged image for a
  cable flash is refused) and that it says the same version as the descriptor, before proposing it.
- Follows the instance's channel: stable offers `stable` only; beta and next also accept `beta`.
- Offers each box in automatic mode the most recent compatible version over all the sources, by the rules of the
  automatic update (never in a conversation, one offer in ten minutes, never the one it went back from).
- Reads the sources at start, every six hours and on "Check now". A source that fails is a calm line in the page.
- The box does not say its hardware model in `hello` (its `model` is the wake model): the default model
  `waveshare-esp32s3` is the one compared to `models`.
