# Project summary (#311)

What a project is doing, beside a task key's project part (`../core/TaskKey`, "Two parts"): resting on `INF` in `INF-9854`, or focusing it, opens it.
It is the task summary's twin: the crew summary's panel (`../mate/Crewmate`, Reading a crewmate), in the same window-wide layer above the rails and the cards, after the same beat (130ms), placed beside the key's card or Settings section by the same rules, and closed by the same cuts (`../core/TaskKey`, "Rest" and "Closing").
It never takes the pointer.

- **Head.**
  The project's name in `--fg-1` at weight 500, then its key in the summary's dim mono (`--text-xs`, `--fg-3`).
- **Counts.**
  The project pill's three counts with the Tasks panel's marks (`../core/ProjectFocus`): waiting on you, working and idle, each a mark then its words, `1 waiting on you`; a count of none is left out.
  They count as the pill counts, each task once by its own state (`projectSummaryOf`).
  With none of the three, one line says `Nothing waiting on you or working`.
- **Repositories.**
  Only for a project of more than one repository: the micro label `REPOSITORIES` beside the names, one per line, in mono `--fg-2`, first first.
  A project of one repository names none: the project is that repository.
- **Lighting.**
  While the project part is rested on, the stage lights that project's crew as a project pill's rest does, and every key's project part of that project takes its rest look; both clear the instant the rest ends.
  A card over the stage holds the stage's light for this rest, as it does for a pill's.
- **Click.**
  The summary itself takes no press; a click or Enter on the project part opens the task's record, as the number part does.
