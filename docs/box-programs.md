# Box programs: where a voice box's program comes from

Clavarium does not carry the program of a voice box. It keeps a list of **programs**: each one is a **name**, a git
repository and a **branch**. Gambeli's (`https://github.com/clavarium/clavarium-gambeli.git`) is the one it comes with and
the default one. It is the platform's administration: **Settings > Voice boxes > Programs**, administrators only, never
a member (every route of it is refused to a member by the one access check). Adding, changing or removing one is an
explicit gesture with the warning "This program will run on your boxes", noted in What happened.

### A line of the list

- **Name**: unique (whatever the case), 40 characters at most; the one of the repository by default (« Radio cuisine », and
  « Radio cuisine dev » for another branch). Lists recorded before names existed are taken over with such names; nothing else changes.
- **Repository**: `user/name` on GitHub, or a whole https address.
- **Branch**: empty or `main` = the main branch of the repository; `stable` or `beta` = the channel for this line; a version
  (`0.1.54-beta.1`) = only that one; anything else = the name of a branch, where `box-program.json` is read. Letters, digits
  and `.` `-` `_` `/` only (80 at most), given to git only after `--` as `refs/heads/<branch>`.
- « Found: name version »: the repository looked at before adding (nothing kept).
- **Default**: the program of the boxes that chose none (« Default » in the menu of a line). If it goes, Gambeli, else the first.
- Where the program starts and ends in the flash is always automatic: nothing to fill in.

The same repository can be listed again for another branch: a duplicate is the same address **and** the same branch; each
line has its own id (the address plus the branch; a line with no branch keeps the id it always had, Gambeli's base line
keeps `gambeli`; editing a line keeps its id, so a box keeps its program). The limit of 8 lines counts every line.

### Who uses which

- A new box (Assets, the sheet of a new voice box): one program, its name; several, a choice **by name**, the default
  chosen. The default one is not pinned: the box follows it, whichever it becomes. Another one is kept with the box.
- A box in place: its page says « Program: name »; an administrator with several programs picks one by name and presses
  « Update » (its line « Gambeli 0.1.60 → Radio cuisine 1.2.0 »): the box installs it at once, when it is online.
- A box that chose none is offered the default program; when that offers nothing, the newest of the list (as before names existed).
  A box that chose one is offered that one, or nothing: never another.
- An AI asking for an installation may name a program (`program`, one of the names): the card says its name, version,
  repository and branch. A name that is not in the list is refused, readably, with the names known.

When the server has no program to flash a new box (the sheet of a new voice box), an administrator is sent to Settings >
Voice boxes, a member is told to ask the administrator.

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
