# A check required before a push holds the push, not the code

INF-11899's plan, part c, approved by the captain with a careful review: a rebuild's reviewer kept "exact-head repeats missing (repo rule)" open as a finding at every version, so code clearance waited on each 35 to 45 minute repeat run and ten reviewer rounds read only runs still going.
The generic review brief said to report missing evidence as a finding, while its Careful section said missing proof is never a finding in a code round.

- The reviewer's brief (`renderReviewBrief`): its evidence sentence now excepts a check the project requires before a push, such as its gate or the repeated rounds of edited tests, and serves one push condition line per round.
  A code round is served `PUSH_CONDITION_OWED`: such a check with no pass at the assigned head is never a finding and never holds code clearance, and the reviewer names it once in a report line opening "Owed before the push:".
  The round whose pass hands the change to its delivery is served `PUSH_CONDITION_CONFIRM`: a result missing, running, failed or from another version at the assigned head is an error, auto-fix finding naming the check.
  `pushConditionLine` follows the host's pass: with no scenario recorded, as after Review carefully on work already built, a pass ships the change, so the round confirms; with scenarios and no run yet, the round names the check owed; with a recorded run, the line confirms when the verdict accepts that run for the head and names the check owed when proof runs again there, as when the difference since the run reaches a scenario.
  The proof read's "keep code clear unless the proof shows a defect in the code" adds "or the push condition below makes a check's missing pass a finding".
- The careful-change skill: the builder starts each such check beside the review at every version it commits, never waits for it before asking for a review or reporting a fix, says in each report whether it is running, passed or failed there, stops the run of a version a new commit replaces, and reports its result at the exact version with the proof run; the proof handoff line no longer runs the repeated rounds after the code passes.

The first mate's served text is unchanged; the reviewer's brief grows by about 140 words per round, one of its two push condition lines and the two clauses, and the careful-change skill by about 100 words.
