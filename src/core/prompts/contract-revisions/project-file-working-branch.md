# A repository's settings file can name its working branch

From an outside request: teams that keep their default branch as production do their daily work on another branch, such as staging, and want tasks to start from, be checked against and land on that branch without changing the default branch.
The captain approved a plan whose third part lets a team keep that branch in its repository's own `.infinitary/settings.json`, beside scope, rigor and requireChecks.
The file's `workingBranch` applies by the same rule as those keys, and a value the file sets wins over the project's own Working branch.

`app_change project-settings` now says a repository's settings file may set its workingBranch too, so a `workingBranch` its `fileSettings.settings` names is refused there like the other keys.
The words live in the project-settings action line, its one home; the line grows by two words.

- altered, kept: "A repository's own .infinitary/settings.json may set its scope, rigor and requireChecks: a value its fileSettings.settings names is refused here, so propose a change to that file instead, and fileSettings.pending is a change to it that applies only after the captain's Apply in Settings." now reads "A repository's own .infinitary/settings.json may set its scope, rigor, requireChecks and workingBranch: a value its fileSettings.settings names is refused here, so propose a change to that file instead, and fileSettings.pending is a change to it that applies only after the captain's Apply in Settings." (the project-settings action line)
