# A project can name the branch its work goes into

From an outside request: teams that keep their default branch as production do their daily work on another branch, such as staging, and want tasks to start from, be checked against and land on that branch without changing the default branch.
The captain approved a plan whose first part adds a project's working branch.
`app_change project-settings` gains `workingBranch`: the branch new work starts from, is brought up to date with, and is offered onto; null uses the project's default branch.
The project's current branch reads as `workingBranch` in its settings value, null when none is set.
The captain makes the same change with Settings → Projects' Working branch.
A name that is not a branch where the project lives refuses the save, and the start, in plain words.
The words live in the project-settings action line, its one home; the fixed part grows by about 30 tokens, an estimate from the added words' length, since the app's count was not run on this change.

Sentences the first mate is served that name the branch a change is brought up to date with now name "the branch work goes into", which is the default branch while no working branch is set.
Each keeps its rule; only the branch it names changed.

- altered, kept: "Steer the crewmate to bring the branch up to date with the default branch, rerun its validation, push, declare the repair, read the current check facts." now reads "Steer the crewmate to bring the branch up to date with the branch work goes into, rerun its validation, push, declare the repair, read the current check facts." (`keptNote`)
- altered, kept: "newBase is the default branch commit the repaired change sits on, or the newest approved version of the task it was built on" now reads "newBase is the commit of the branch work goes into that the repaired change sits on, or the newest approved version of the task it was built on" (the repair declaration's refusal)
- altered, kept: "Nothing can be done yet, since the default branch does not hold that change: its merge goes on once that batch merges or that change leaves it." now reads "Nothing can be done yet, since the branch work goes into does not hold that change: its merge goes on once that batch merges or that change leaves it." (a batch's left-out line)
- altered, kept: "Its crewmate was told to bring it up to date with the default branch at {head} now." now reads "Its crewmate was told to bring it up to date with the branch work goes into at {head} now." (a batch's waiting-in-line line)
- altered, kept: "The change this one clashed with merged with its batch, so this change can be brought up to date with the default branch now." now reads "The change this one clashed with merged with its batch, so this change can be brought up to date with the branch work goes into now." (a batch's clash-cleared line)
