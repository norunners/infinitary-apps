Adds an optional `workingBranch` to what a repository's own settings file sets (`RepoView.fileSettings.settings` and its `pending` change), and an optional `workingBranch` to the app's own saved values beneath it (`fileSettings.saved`).
A project's `workingBranch` already reads the value in effect, so a home with the change sends the file's branch there while the file sets one.
A home without the change reads a settings file naming `workingBranch` as faulty and keeps the settings it last applied, so a view shows the project's own Working branch as before.
A view without the change reads a file's settings as a closed set, so a home leaves `workingBranch` out of them for it, and leaves out a waiting change that moves the branch, which that view could not show before its Apply; it shows the branch in effect in its Working branch field, and the home refuses a save of it, naming the file.
A computer that runs work leaves the working branch's line out of a revision's `projectSettings` for a home without the change, which reads a setting's key as a closed set.
The revision's `projectSettings` now holds up to four lines, one for each key a settings file may set.
