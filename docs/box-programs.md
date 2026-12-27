# Box programs: where a voice box's program comes from, and how to write your own

A voice box runs a **program** (its firmware). Clavarium does not carry it: it reads programs from git
repositories, checks them, and offers them to your boxes. Gambeli's
(`https://github.com/clavarium/clavarium-gambeli.git`) is the one Clavarium comes with. Anyone can write another.

> **Status of this page.** It describes the box-programs rework (card #740), as built in 0.4.0-next.30. What is
> not true yet is said in "What exists today" at the end. A line that depends on code not written yet ends with
> `<!-- after-code -->` in the source of this file (search for it); the public page `box-programs.html`
> (experimental) says the same in its "Not there yet" list.

- [For the person who runs Clavarium](#for-the-person-who-runs-clavarium)
- [For the developer: your own program, step by step](#for-the-developer-your-own-program-step-by-step)
- [The file `box-program.json`](#the-file-box-programjson)
- [What Clavarium does with it](#what-clavarium-does-with-it)
- [When an AI programs a box](#when-an-ai-programs-a-box)
- [What exists today](#what-exists-today)

## The idea in four lines

- A **program** is: a **name**, a **GitHub repository** and a **branch**. The same repository can be added
  several times with different branches ("Gambeli", "Gambeli trial").
- The repository says what it offers in one file at the root of the branch: `box-program.json`.
- Clavarium reads it (it never runs anything of it), checks the checksum of the image, and offers the update to the box.
- A box uses one program, chosen **by its name**.

## For the person who runs Clavarium

Programs are the administrator's, for the whole server: they are settings, not access rights.

1. **Add a program**: Settings, Voice boxes, Programs, "Add a program". Three fields: **Name**, **GitHub
   repository** (`owner/repo`, or a GitHub link, https or ssh), **Branch** (`main` if unsure). Clavarium looks at once and says what it found
   ("Found: Kitchen radio 1.3.0") or why not ("Nothing found: no such branch"). Adding is an explicit gesture: the page
   warns that this program will run on your boxes, and What happened notes it.
2. **The default**: Gambeli comes with Clavarium and is the default program. The administrator can choose another
   one as the default (the line's menu, "Default"); it is the one a new box gets.
3. **A box uses a program, by name**: in Assets, the box's sheet has a "Program" choice (the names from step 1).
   A new box gets the default one; changing it on an existing box is an update ("Update").
4. **Updates**: a box in automatic mode is offered each newer version of its program, when the room is quiet
   (see "What Clavarium does with it").
5. **Remove a program**: Settings, Voice boxes, Programs, remove (asked in place; Gambeli's too). It stops being
   offered; what a box already runs stays on the box. A box that used it is offered nothing, never another program, until it is given one.

Only the administrator sees and changes the list. A member sees, on a box's sheet, the program's name, read only.

## For the developer: your own program, step by step

You have your own ESP32 firmware for a box (today: the Waveshare ESP32-S3 audio board, model
`waveshare-esp32s3`), built with ESP-IDF 5.4 (what Gambeli uses). It speaks the box protocol (Gambeli's
`PROTOCOL.md`, Clavarium's `DEVICES.md`).

**1. A repository, a branch.** On GitHub, a public repository with your firmware; the branch you publish from
(`main`, or `dev`, `trial`...). Every program Clavarium reads is a (repository, branch) pair.

**2. Say its version in the image.** With ESP-IDF, the version of the image is `PROJECT_VER`, set in the top
`CMakeLists.txt` before `project(...)` (Gambeli: `set(PROJECT_VER "0.1.54-next.6")`). The server reads it back
from the image (`esp_app_desc_t`, byte 48) and refuses a release whose image says another version than the file.
Versions are `MAJOR.MINOR.PATCH` with an optional `-word.N` (`0.3.0`, `0.3.0-beta.2`); a pre-release is older
than its release.

**3. Build the application image.**

```sh
idf.py set-target esp32s3
idf.py build        # the application image: build/<project>.bin, it starts with 0xE9
```

It is the application image, not the merged one (that is the optional `full`, below).

**4. Publish a release: copy the image into the repository, then take its size and checksum.**

```sh
mkdir -p releases
cp build/my-program.bin releases/my-program-0.3.0.bin
sha256sum releases/my-program-0.3.0.bin     # macOS: shasum -a 256
wc -c < releases/my-program-0.3.0.bin        # the size, in bytes
```

The image may be 1 KiB to 8 MiB. Instead of a path in the repository, `file` may be an `https` address
(a release asset, for instance); Clavarium downloads it and checks the same size and checksum.

**5. Write `box-program.json` at the root of the branch** (the smallest useful one):

```json
{
  "name": "My program",
  "kind": "voicebox",
  "models": ["waveshare-esp32s3"],
  "releases": [
    { "version": "0.3.0", "channel": "stable", "file": "releases/my-program-0.3.0.bin",
      "sha256": "<the 64 characters from sha256sum>", "size": 1234567 }
  ]
}
```

Gambeli keeps a helper that does steps 4 and 5 for one release (`tools/box-program.mjs`, needs Node):

```sh
node tools/box-program.mjs add --version 0.3.0 --file build/my-program.bin --path releases/my-program-0.3.0.bin --channel stable
```

Then `git add`, `git commit`, `git push`: the release exists when the branch has it.

**6. Add it in Clavarium** (administrator): Settings, Voice boxes, Programs, "Add a program": name, `user/repo`,
branch.

**7. Install it on a box.** New box: in Assets, "New", pick your program, plug the box in by USB, "Install".
Existing box: change its program on its sheet ("Program", then "Update").
(The installation by cable writes the program's `full` image, see below. A program without one cannot be
written to an empty box; it can only update a box that already runs a program that accepts updates over Wi-Fi.)

**8. Publish the next version.** Add a release to `releases` with a higher version, push. Clavarium reads the
repository every six hours, or at once with "Check now"; a box in automatic mode is offered it.

**9. Go back.** Three ways, from the lightest:
- *Stop offering a bad release*: delete it from `releases` (or point the program at another branch) and push. The
  box keeps what it already runs.
- *Another branch*: add the same repository with another branch under another name, and give the box that program.
- *Remove the program* from Settings: nothing more is offered from it.

A box in automatic mode is only ever offered a version **newer** than the one it runs, so an older release is
never installed automatically. To go back for real, publish the old code under a higher version number, or
write the older image by cable. A new program that does not come up by itself goes back alone (see "On trial").

## The file `box-program.json`

At the root of the branch the program follows (a line that follows `stable` or `beta` reads the branch of that name when the repository has one, else the main branch):

| Field | What | Rule |
|---|---|---|
| `name` | what people see (the list may show the name given at "Add" instead) | 40 characters at most |
| `kind` | `"voicebox"` | other kinds of boxes will have their own |
| `models` | the box models the program fits | `waveshare-esp32s3` today |
| `releases` | the published versions, never a branch in progress | 200 at most; a bad entry is left out, the others stay |
| release `version` | `0.3.0`, `0.3.0-beta.2` | 20 characters at most |
| release `channel` | `stable` or `beta` | a server on the stable channel is offered `stable` only; beta and next also accept `beta` |
| release `file` | a path inside the repository, or an `https` address (an IP address is refused) | no `..` |
| release `sha256` | 64 hexadecimal characters | of the file |
| release `size` | bytes, 1 KiB to 8 MiB | of the file |
| `bootImage` (optional) | a path inside the repository to a **picture of the box's BOOT button**: `.png`, `.webp`, `.jpg` or `.jpeg` (never `.svg`) | no `..`; 300 KB at most; its type is checked by its first bytes and must be the one its name says |
| release `full` (optional) | `{ file, sha256, size }`: the **full image** written by cable at address 0 | same rules as `file`; up to 12 MiB |

**The picture of the BOOT button** belongs to the program, not to Clavarium: when the box is not found during an installation, the
sheet shows the picture of the program chosen for it (a photo with the button marked works well, 700 px wide is plenty), and
nothing when that program names none. It is read with the descriptor, served by this server (`/api/boxes/sources/<id>/boot-image`,
`nosniff`, no script), never run. A picture that is not one, too large or out of the repository is left out, and the programs page
says so in one line.

Nothing in the file says where the writing starts or ends: **start and end of the writing are always
automatic.** The `full` image is the box's flash from address 0 **to the end of its `model` zone, never
the `nvs` zone** (the box's own settings: its Wi-Fi, its key). It starts with `0xE9` and, when its program (at
0x20000) says a version, the same one as the release. A bad `full` is left out; the program stays offered. <!-- after-code: "end of the model zone, never nvs" as the rule for any program; today the code only checks the size, 0xE9 and the version -->

Gambeli's layout as an example (`partitions.csv`): bootloader and partition table, `otadata` 0xF000, `phy_init`
0x11000, `ota_0` 0x20000 (3 MiB), `ota_1` 0x320000, `model` 0x620000 (2 MiB), `nvs` 0x820000. Its `full` image is
0x820000 bytes: everything before `nvs`.

Example of an entry with a `full`:

```json
{ "version": "0.1.54-next.6", "channel": "beta", "file": "releases/gambeli-0.1.54-next.6.bin",
  "sha256": "<64 hex>", "size": 1455728,
  "full": { "file": "releases/gambeli-0.1.54-next.6-full.bin", "sha256": "<64 hex>", "size": 8519680 } }
```

## What Clavarium does with it

- **Reads the repository without running anything of it**: a shallow, bare fetch of the branch (no checkout,
  no hook), the descriptor (64 KiB at most) and the image read with `git cat-file`. Timeouts everywhere.
- **Checks** the sha256 **and** the size of the image, that it starts with `0xE9` (an application image: the
  merged image is refused as a program) and that it says the same version as the descriptor, before offering it.
  It tries the three newest releases until one is whole; a source that fails is a calm line in the page.
- **Reads** at start, every six hours and on "Check now". At most 8 programs.
- **Offers** each box in automatic mode a newer version of its program: never in a conversation (nothing
  heard or said for 10 seconds, nothing playing, no recording), one offer in ten minutes, three
  failures of one version and it stops until a restart, never the version the box just went back from.
- **Installs** over Wi-Fi: the box is told to fetch the image at a one-use address on Clavarium, with its
  sha256 and size; it checks, installs and restarts.
- **On trial**: a new program has 3 minutes to join the Wi-Fi and reach Clavarium, then marks itself valid.
  Otherwise (or after three starts in a row that crash) the old program comes back, and the box's sheet says
  so, and why. A program written by cable is valid at once. (This is the firmware's part: Gambeli does it.
  A program of yours should do the same: `esp_ota_mark_app_valid_cancel_rollback`, bootloader built with rollback.)

## When an AI programs a box

In a conversation, an AI can program a box in two different ways. In both, **you approve on a card before
anything is written**.

**(a) A program from the list, named.** The AI's `device-flash` request names the program ("Gambeli trial");
Clavarium writes that program's full image. The card says the box and the program (name, version, where it
comes from). A name that is not in the list is refused, with the names that are, and the AI is told the same.
(This needs a Tether whose `device-flash` carries the `program` argument; with an older one the AI cannot name a program.)

**(b) Its own program: a file.** The AI sends a file straight into the conversation. It is written on the box
**without entering the list of programs**. This is code from the AI that will run on your box, so the card shows
what it is before you decide: the **file name, its size, its sha256, the version read in the image, the box
aimed at**. A file that is not the whole image of the box is refused in one sentence, and nothing is written.
Your browser writes it over USB after you press "Write".

For a box already online, in *Dev mode* (the box's sheet,
"Program update"), an AI can also install a version it chooses over Wi-Fi (`voicebox-update`); in automatic mode
only Clavarium updates the box.

## What exists today

The code today (0.4.0-next.30) does what this page says, except:

| Not true yet | Target |
|---|---|
| `full` is checked for size, `0xE9` and version | the rule "to the end of the model zone, never nvs" for any program |
| An AI names a program only with a Tether that has the `program` argument of `device-flash` | the Tether release that carries it |

## Where to look in the code

- `server/boxsources.mjs`: sources, descriptor, checks. `server/boxprogram.mjs`: version in an image, comparing versions.
- `server/boxes.mjs`: update modes, the automatic offer, installing over Wi-Fi, on trial and rollback.
- Gambeli: `box-program.json`, `tools/box-program.mjs`, `partitions.csv`, `PROTOCOL.md` ("Updates: on trial").
- `DEVICES.md`: the protocol between a box and Clavarium. `test/box-sources.test.mjs`: what is guaranteed.
