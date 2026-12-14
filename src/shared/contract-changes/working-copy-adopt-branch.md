The order `inf:working-copy:adopt-branch` takes a task's `from` and `to` branches: the computer's working copy, which has `to` checked out, moves the task's branch mark and its own remote from `from` to `to`, and keeps `from` as an ordinary branch.
With `restore`, it undoes such a move the home did not record, whole or partway: `from` is then the rebuilt branch the working copy still has checked out, and a `from` without the task's mark leaves everything as it is.
Each attempt carries its own order id, so a move asked again after an undo is applied again.
A home sends it when a crewmate declares its work rebuilt on a new branch (docs/forge.md, "A rebuild on a new branch").
A home never sends it to a computer without the change: it refuses that declaration in words naming the update, and the task's branch stays as it was.
