# A local-only merge card takes its Merge off at a newer commit

Outside issue #483, reproduced by INF-11740: on a local-only change, the captain asked for changes under a merge card, and the card returned with Merge and Discard at the version it showed while the crewmate was still committing the rework.
The host never read a local-only task's working copy after a crewmate turn, so a reworked card had nothing to wait for and nothing to fall behind.
The app now reads, after each crewmate turn, the commit a local-only task's working copy has checked out (`TaskDelivery.localTip`); a newer commit than the card shows keeps the reworked card away until its crewmate shows the revised card at that commit, and takes its Merge off from that commit on.

What the first mate is now told:

- The `merge-card-behind` wake has a new case, `committed`: the card's version, that the task's branch is at a newer commit in its working copy now, that the app took its Merge button off, and to revise the card under the same id once the current version is ready to merge.
  The crewmate's copy of the wake tells it to call show_merge_card when that version is ready.

Homes: the wake the host writes. The card's held line and the merge refusal the captain reads are catalog words, not served text. No prompt or tool sentence is added, removed or altered, so no served sentence is marked.
The host reads only a typed git fact (the working copy's checked-out commit); whether that version is ready to merge stays the crewmate's judgment.

The wake is sent only when a local-only card falls behind this way, so the first mate's fixed context does not grow.
