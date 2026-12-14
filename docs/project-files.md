# Project files

A repository can keep automation rules and some of its own settings beside its code, in a `.infinitary` folder at its root.
The app reads that folder as committed on the repository's default branch, turns each rule in it into an automation of the project the repository is in, and lays the settings over the repository's own.
A rule runs, and a setting applies, only as the captain approved it: by merging the change that wrote it, or by an Apply in Settings.
While a working branch is set, a merged change applies once it reaches the default branch, and waits for Apply if it gets there in one squashed commit.
Everything the app grants stays in the app; a file can declare a rule but never turn it on, approve it or widen what it may do.

## The folder

```
.infinitary/
  settings.json         the repository's scope, rigor, requireChecks, workingBranch and ownPlaceCommands
  rules/
    outside-intake.json  the rule's name and when it runs
    outside-intake.md    its prompt, as the first mate gets it
```

A rule is a pair: `rules/<key>.json` and `rules/<key>.md`, where the file name is the rule's key.
A key is lowercase words joined by hyphens, at most 64 characters.
The JSON file takes `name` and `when`, and an optional `$schema`:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-rule.schema.json",
  "name": "Outside intake",
  "when": { "kind": "daily", "times": ["09:00"], "timeZone": "America/New_York" }
}
```

`when` is one of every schedule Setup offers except events: `every` with `minutes`, `daily` with `times` and an optional `timeZone`, `weekly` with `days` too, and `once` with an `at` that names its offset.
A daily or weekly rule without a time zone runs in the time zone of the computer that runs the first mate.
The repeating floor is the app's: a rule may not run more often than every 15 minutes, and two times of one day stay 15 minutes apart.
Each file holds at most 64 KB of UTF-8 text.

The schema the app parses these files with lives in `src/shared/projectFiles.ts`.
Its JSON Schemas for editors are rendered from it into `docs-site/public/schemas/` (`node scripts/generate-project-file-schemas.ts`, checked by `pnpm check`), so the docs site publishes them at `https://docs.getinfinitary.com/schemas/project-rule.schema.json` and `project-settings.schema.json`.

## Settings

`settings.json` may set four of its own repository's settings, each optional, and an optional `$schema`:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The harbour tide tables and their website.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging",
  "ownPlaceCommands": ["pnpm check:changed", "pnpm test:repeats"]
}
```

- `scope`: what work belongs in the repository, as the first mate reads it; at most 4,000 characters.
- `rigor`: its standing rigor, `quick`, `standard` or `reviewed` (Quick, Default or Careful), which new tasks in it take.
- `requireChecks`: Require pull request checks; `false` reads as the record that the repository runs none, so its changes merge without waiting for checks.
- `workingBranch`: its Working branch, the branch new work starts from, is brought up to date with, and is offered onto (`docs/forge.md`, "The working branch"); a git branch name of at most 250 characters.
  The file itself is still read from the default branch, and the name is not checked against where the project lives until work starts from it, which a missing branch refuses.

It may also list `ownPlaceCommands`: the commands that take their own place in a computer's load line, each the program and its leading arguments.
The list is no setting the app lays over its own, so Settings shows nothing for it and no Apply waits on it: only `infinitary-load-axi run` reads it, from the working copy it runs in, and starts a listed command at once, with no hold (`docs/heavy-runs.md`, "A listed command").
An app from before the list reads a file naming it as faulty and keeps the settings it last applied.

The settings stay with their repository, as in the app: in a project of two repositories, one file sets only its own.
A key the file names wins over the app's own saved value, which stays beneath it unchanged: removing the key returns the app's value.
A key the file leaves out keeps the app's value, which stays editable in Settings and through `project-settings`.
The registry lays the applied file's values over the repository's saved row (`RepoRegistry.viewOf`, `src/core/workspace/repoFileSettings.ts`), so every reader of a repository, from a new task's rigor to the first mate's context, gets the value in effect.
The applied settings are kept as `repos.file_settings_json` with their commit and are written only by `ProjectFileRules` through `RepoRegistry.applyFileSettings`.

They take effect by the rule in "Which text runs": a read takes the file's settings only when every commit since the applied one that changed `settings.json` landed through a merge the captain clicked, and otherwise the change waits for Apply.
A repository's first read applies a file that sets nothing at once, and a file that sets something waits for Apply, as a repository joining the app brings its file as a change the captain did not merge.
While a recorded no-checks finding would change Require pull request checks, a file that sets it keeps its value: the record is neither written nor ended.
A faulty `settings.json` keeps the settings last applied and clears a waiting change.
Each applied or waiting change is an Activity line on the project.
A push that leaves a waiting change's settings as they were moves the commit Apply takes to the new head, and Settings reads it again, with no further line.

## What stays in the app

A file that names anything the app grants is refused by name, as is any key its schema does not take.
The granted names include turning a rule on (`enabled`, `state`), the captain's authority, autonomy, asking before merging, a cost limit, standing answers, directions, secrets, permissions, the computer it runs on, folders and addresses, and the project (`PROJECT_FILE_GRANTS`).
A rule belongs to the project of the repository whose file declares it, so a file names no project.
Tags, delivery, Ask before merging, Decision cards, the cost limit, the folder, the computer, the address, the name and the key stay in the app; `settings.json` takes no `tags` key, and one makes the file faulty by name.

## Reading the files

`ProjectFileRules` (`src/core/projectFiles/projectFileRules.ts`) reads every registered repository's folder in its folder on the computer that runs the first mate.
It reads git's object store at the default branch's commit (`git ls-tree`, `git cat-file`), never the checked-out files, so uncommitted edits and other branches never reach a rule.
It reads at start, once a minute when the default branch moved, and before each run of one of a repository's rules, fetching the default branch first.
A read runs in the background and never holds up the Scheduler's tick: a due file rule waits for a read of its repository that fetched first since it came due (`SchedulerOptions.fileRuleReady`), then runs, with what it last applied when the fetch failed.
A repository whose folder or default branch cannot be read changes nothing: its rules keep what they last applied.
The personal workspace has no project files.

Every write goes through the Scheduler, the rules' one writer (`Scheduler.adoptFileRule`, `applyFileRule`, `retireFileRule` and `followRepository`).
A file rule's row keeps its repository, key and the commit whose text it runs (`schedules.source_repo`, `source_key`, `source_commit`), and each run keeps the commit it ran (`schedule_runs.source_commit`).

## Which text runs

A new rule arrives turned off, as a draft with no captain behind it, and runs only once the captain turns it on in Settings or asks the first mate to.
Turning it on stamps the captain's authority, as for any draft.
A draft follows its file: each read gives it the file's text.

A rule that is on, or paused, takes new text at a read only when every commit since the text it runs that changed its two files landed through a merge the captain clicked.
A merge commit lands each commit it brings in; a squash or a batch lands its one commit.
A change merged any other way, by the project's autonomy, by someone else on the project's host, or pushed straight to the default branch, waits: Settings shows Before, After and Apply, and the rule runs its last applied text until the captain applies it.
A default branch rewritten so it no longer holds the commit a rule runs also waits for Apply.
A change that removes a rule's files deletes a draft at once and otherwise waits for Apply, which deletes the rule.

Changed text is a new revision of the rule, and a delivery not yet handed to the first mate is taken back, as for an edit in Setup.
No read turns a rule on, pauses it or stamps the captain's authority; only the captain's merge or Apply stamps it.

## Apply

Apply in Settings → Automation, or on the phone's rule page, sends `inf:automation:apply` with the rule and the commit of the change it showed (`automation-apply` in the catalog, the captain's alone).
Apply in Settings → Projects, on the repository's page, sends `inf:repos:apply-file-settings` with the repository and the commit of the settings change it showed (`project-file-apply`, the captain's alone).
The app reads the repository again and refuses when the waiting change is no longer at that commit, so Apply never takes text the captain did not see.

## Faults

A file that cannot be read, is not text, is not valid JSON, names a grant, holds a key its schema does not take, or holds an invalid value is a fault named by its path.
A rule file with no partner, an empty prompt, a key that is not lowercase words, a schedule under the floor, a time zone that does not exist, or a changed `once` time that has passed is a fault too.
Any other file in the folder is named as one the app does not read.

A fault holds back only what it declares: a rule file holds back its own rule, `settings.json` holds back the settings, and the rest stays applied.
Whatever is held back keeps its last applied version.
Settings → Projects names each fault and the commit read, on the project's page.
The first mate hears once per default-branch commit that holds faults (the `project-files-faulty` wake) and tells the captain on a note.

## Projects and moves

A file rule belongs to the project its repository is in.
A repository moved to another project takes its rules along, and the move card counts them in a sentence of their own that says they arrive turned off (`moveImpact`).
They arrive turned off with no captain behind them, as a repository joining a project brings its rules, and keep their history; the captain turns each on again in its new project.
A repository taken off the app retires its rules with their history.
A repository joining the app brings its rules turned off, each waiting for the captain to turn it on.

## In Settings and on the phone

Settings → Projects shows each setting a repository's file sets as from the file, with the commit it was applied at, reads it without a control to change it, and says to change the file on the default branch.
A setting the file leaves out keeps its control.
A waiting change to `settings.json` shows on the repository's page with each setting it changes, Before and After (a removed key's After is the app's own value), and Apply.
`project-settings` refuses a change to a value the file sets, naming the file and the keys.
The phone's project page reads a file-set rigor as fixed, with the same line.

Settings → Automation lists file rules with the others.
A file rule's Setup names its file and commit ("From `<repository>/.infinitary/rules/<key>.md` at `<commit>`"), reads its name, times and prompt without editing them, and says to change the files on the default branch.
Its History names, under each run's details, the file and commit that run took its text from.
`automation-edit` and Save refuse a change to a file rule's name, schedule, prompt or project, naming its files, and `automation-delete` and `cancel_schedule` refuse to delete it; pausing and resuming work as for any rule.
A computer or phone on a build from before file rules does not see them, and its save of one is refused (`src/core/connection/automationCompatibility.ts`).
A window on a build from before the file's `workingBranch` reads the repository without it in the file's settings and without a waiting change that moves it, and shows the branch in effect in its own field; a computer that runs work leaves its merge-card line out for such a home (`src/core/connection/projectFileCompatibility.ts`).
The phone's rule page shows the source line, the waiting change and Apply.

## On a merge card

The merge card's host strip says what merging does to the repository's rules, one sentence each, from the paths the change touches under `.infinitary/`, such as "Merging changes the Outside intake rule's prompt."
A change to `settings.json` says what it does to each setting, such as "Merging sets this repository's rigor to Careful.", "Merging sets this repository's working branch to staging." or "Merging returns this repository's scope to the one saved in the app.", and names only the file when either version is faulty.
The paths and settings are read with the change's lines (`WorkspaceService.changeLines`, `projectFolderChanges`).

## What the first mate hears

The first mate's prompt for a file rule's run names the repository, the file and the commit it was declared at.
`automation.list` gives each file rule its `source` and any waiting change (`pending`), and `files` lists each repository's faults.
The scope, rigor and working branch the first mate reads for a repository are those in effect; `project-settings`'s current value adds `fileSettings`, what the file sets and any waiting change.
