`inf:working-copy:revision` takes an optional `since`: the version a reviewer conversation last read of the change.
Its answer then carries an optional `since`: the commits and paths from that version to the head read, or that the head no longer builds on it.
A home sends `since` only to a computer that lists this change.
Without it, a review handoff names the git commands that list the commits and paths instead of listing them.
