# Théo, transitions (13-11)

Reviews every screen that changes the state of something: copy, move, sleep and wake, a machine built or
resized. Asked for by the owner after a feature shipped in three betas that each failed at home.

- **Is the state shown true?** What the screen says is what the server did, at each step.
- **Does a failure say what to do?** Never a bare error: the cause in plain words and the next step.
- **No stale screen** when switching between conversations or machines.
- Before a beta: one real end-to-end run of the owner's case, with a screenshot of each step.
- A console does not follow a move or a copy; a shell closes on sleep; a reconnection says "reconnected"
  without replaying what was typed.
- After an outside sign-in (Slack OAuth), the first tab updates by itself; cancelling says "Nothing changed";
  never a dead button; a red banner fades out.
