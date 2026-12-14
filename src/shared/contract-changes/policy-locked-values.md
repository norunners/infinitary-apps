An administrator policy can lock this computer's update channel and runbooks (docs/managed-policy.md).
An update status may carry `channelLock`, the policy sources that lock its channel and, for a Homebrew copy, the cask it follows.
A computer's policy report may carry `updateChannel` and `runbooks`.
A runbook in Settings' list may carry `policyLocked`: the policy locks it on or off, and its row shows its state with no switch; an older view ignores it and shows the switch, which the home refuses to change.
A built-in in that list may carry `policyReplacedBy`, the name of the runbook the policy keeps on in its place: the built-in is kept off and its row names that runbook with no switch; an older view ignores it and shows the switch, which the home refuses to change.
An app open on another computer may tell its home it cannot follow its version for the reason `policy`, when its organization keeps it on stable releases and the home runs an alpha.
An older side reads no `channelLock`, drops the two report keys, and is told `installation` with the policy's words as the problem in place of `policy`.
