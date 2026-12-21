# Box programs: where a voice box's program comes from

Clavarium does not carry the program of a voice box. It keeps a list of **sources**: git repositories of box
programs. Gambeli's (`https://github.com/clavarium/clavarium-gambeli.git`) is the one it comes with. The owner can add or
remove sources in Access, Voice boxes, "Box programs": an explicit gesture, with the warning "This program will run on
your boxes", noted in What happened.

## The file `box-program.json`

At the root of each repository (default branch):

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
