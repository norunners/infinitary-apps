# Trim the crewmate's fixed context back under its budget

A prompt-budget run on main found a crewmate reading of 31,056 tokens (Claude, reviewed) over its 30,720 budget, which the `generate_image` tool added in the last change had pushed over.
This revision shortens served crewmate wording and moves nothing to a refusal; consent sentences, the careful-tick repeat and the first mate's contract are unchanged.
Growth: the overshoot came from one commit, the `generate_image` tool, which added about 300 tokens of tool text and 45 of instructions; no fourteen-day series was measured because the single field explains it, so no forecast is made and the next added field will trip the budget again.
Readings at the base: 30,796 to 31,056 on the nine over-budget rows (worst Claude direct-pr/reviewed, 31,056); at this head, rebased onto main at 2469f290 where newer wording had pushed it to 30,724: worst 30,715, Claude direct-pr/reviewed, every other row lower; trimTarget (90%) is 27,648 and is not reached.
The trim stops at the budget, a few tokens under it, not at the 90% trimTarget: the rest would need a conditional move or a cut of rules, which the captain picks.

## Served sentence ledger

The command-help items that follow in `node scripts/served-sentences.ts` repeat the tool lines they bridge in command help and carry the same marks.

1. Before: If a batch sends back a change, its words say why, how often it went back before, which of the batch's checks never ran on it and how to show the repair: follow them.
   After: no served sentence resembles it
   Mark: dropped: "how often it went back before, which of the batch's checks never ran on it and how to show the repair"; the send-back wake carries them and the sentence now says "follow its words".
2. Before: A week after your task closes, the app removes this folder and anything else you left beside it, except your card body folder, unless open or active work still builds on it, carries its work on or retries it on a stronger model, directly or through earlier tasks.
   After: A week after your task closes, the app removes this folder and anything else you left beside it, except your card body folder, unless open or active work still builds on it, carries its work on or retries it on a stronger model, directly or through earlier tasks, which stay protected even before the later one starts.
   Mark: kept: same protection, same sentence with the chain's wording shortened.
3. Before: Every earlier task in that chain stays protected, even while the later task has not started.
   After: no served sentence resembles it
   Mark: dropped: "Every earlier task in that chain stays protected, even while the later task has not started"; the merged sentence says earlier tasks stay protected even before the later one starts.
4. Before: Search only folders you can name - your working copy, a project's folder from tasks with projects true, a task's evidence folder from its by-key read - never the whole disk or your home folder: macOS then asks the captain about other apps' data, and your command waits until they answer.
   After: Search only folders you can name - your working copy, a project's folder from tasks with projects true, a task's evidence folder from its by-key read - never the whole disk or your home folder: macOS then asks the captain about other apps' data, and your command waits.
   Mark: dropped: "until they answer"; the command still waits.
5. Before: Copy only the individual files you actually need to publish on your own card or as validation proof, whose file rules still apply.
   After: Copy only the files you need to publish on your own card or as validation proof, whose file rules still apply.
   Mark: dropped: "individual" and "actually"; the rule is unchanged.
6. Before: The app tests both by playing them before showing the card and refuses unplayable files.
   After: The app plays both before showing the card and refuses unplayable files; the captain hears a clip only by pressing Listen.
   Mark: kept: same rule; the playing check and the unplayable refusal stay.
7. Before: The captain hears a sound clip only by pressing Listen.
   After: The app plays both before showing the card and refuses unplayable files; the captain hears a clip only by pressing Listen.
   Mark: kept: moved into the sentence quoted in item 6.
8. Before: It stays while you are working, idle, paused, or waiting for review or a merge.
   After: no served sentence resembles it
   Mark: dropped: "are working, idle, paused, or waiting" became "work, idle, pause or wait"; quoted as item 9's new sentence.
9. Before: The app removes it when the task is done or dropped, after its writers stop, with no seven-day wait.
   After: It stays while you work, idle, pause or wait for review or a merge, and goes when the task is done or dropped, after its writers stop, with no seven-day wait.
   Mark: kept: merged with item 8 into "It stays while you work, idle, pause or wait for review or a merge, and goes when the task is done or dropped...".
10. Before: A cancellation or a failure that closes the task can remove it without a last chance to copy files out; a failure that can resume does not.
   After: A cancellation or a failure that closes the task can remove it with no last chance to copy files out; a failure that can resume does not.
   Mark: kept: same rule, "without" became "with no".
11. Before: A run that never asked remains visible, not contained.
   After: no served sentence resembles it
   Mark: dropped: "A run that never asked remains visible, not contained."
12. Before: When a run's program ends, its wrapper's last line on standard error names the peak memory the line measured beside your declaration; a later declaration of the same work may use it.
   After: When a run ends, its wrapper's last line on standard error names the peak memory measured beside your declaration; a later declaration of the same work may use it.
   Mark: kept: same rule, shortened.
13. Before: The card draws it first; only the captain reads it.
   After: Only the captain reads it.
   Mark: dropped: "The card draws it first".
14. Before: Optional: a short label (at most 32 characters), such as Try it or View booking, for a button the app adds under this card's body that opens this task's browser for the captain to watch.
   After: Optional: a short label (at most 32 characters), for a button the app adds under this card's body that opens this task's browser for the captain to watch.
   Mark: dropped: the examples "such as Try it or View booking"; the 32-character limit stays.
15. Before: It only opens the view: it never answers or closes the card.
   After: It never answers or closes the card.
   Mark: dropped: "It only opens the view"; "It never answers or closes the card" stays.
16. Before: Optional, only beside browser_button: an .html or .htm file of your task's project, such as index.html, that the button opens, with the captain in control, by its working-copy-relative path, with no .. and no link on the way.
   After: Optional, only beside browser_button: an .html or .htm file of your task's project that the button opens, by its working-copy-relative path, with no .. and no link on the way.
   Mark: dropped: "with the captain in control" and "such as index.html".
17. Before: The app serves only files inside the project folder; the click opens the current file or says it is not there yet.
   After: The app serves only project files; the click opens the current file or says it is not there yet.
   Mark: dropped: "inside the project folder" became "project files".
18. Before: The app pauses your browser before the card goes up; its commands refuse until the captain returns control, and only their Return control resumes you, once, with your earlier refs gone.
   After: The app pauses your browser until the captain returns control, which resumes you once, with your earlier refs gone.
   Mark: dropped: "before the card goes up", "its commands refuse" and "only their Return control"; the pause until the captain returns control, the one resume and the lost refs stay.
19. Before: When your goal needs a few parts of work that need nothing from each other, each needing a crewmate of its own - questions to research, options to prototype or measure, areas to check, items to change - start one program for them instead of doing them one after another, then carry on with what they bring back.
   After: When your goal needs a few parts of work that need nothing from each other, each needing a crewmate of its own - questions to research, options to prototype or measure, areas to check, items to change - start one program for them instead of doing them one after another.
   Mark: dropped: ", then carry on with what they bring back".
20. Before: It is never a card or a feed line; the captain reads it on the task's record.
   After: It is never a card or a feed line.
   Mark: dropped: "the captain reads it on the task's record".
21. Before: needs_firstmate, waiting_for and a waiting reason deliver up to 4000 characters each; a longer one arrives cut with its counts, and your report keeps it whole for a tasks key read of reports.
   After: needs_firstmate, waiting_for and a waiting reason deliver up to 4000 characters each; a longer one arrives cut with its counts; your report keeps it whole.
   Mark: dropped: "for a tasks key read of reports"; the report still arrives whole.
22. Before: Run it before your report, and again after fixing; the personal-panel skill's "Before you report" says what each finding asks.
   After: Run it before your report and after fixing; the personal-panel skill's "Before you report" says what each finding asks.
   Mark: dropped: ", and again after fixing" became "and after fixing"; same ask.
23. Before: The panel must be drawable: compiled, and its presence rule satisfied (a store-keyed presence needs data in that key first).
   After: The panel must be drawable: compiled, and its presence rule satisfied.
   Mark: dropped: "(a store-keyed presence needs data in that key first)".
24. Before: On GitHub, add the review record (no-mistakes' Pipeline section) to the end of the saved story when a failed check asks for it and the project's own workflow files do not name it.
   After: On GitHub, add the review record to the end of the saved story when a failed check asks for it and the project's own workflow files do not name it.
   Mark: dropped: "(no-mistakes' Pipeline section)".
25. Before: Prepare a merge review of any open pull request in the task's project, or in the project your current change is in when it is that change, whoever opened it: it becomes your current change.
   After: Prepare a merge review of any open pull request in the task's project, or in the project your current change is in when it is that change: it becomes your current change.
   Mark: dropped: "whoever opened it"; "any open pull request" still says it.
26. Before: On a pushed branch that joins a batch it covers that branch only: the batch pull request runs the project's pull request checks.
   After: no served sentence resembles it
   Mark: moved: Delivery judgment says "a pushed branch's declaration covers that branch only, since its batch pull request runs the project's pull request checks".
27. Before: Bitbucket Data Center has no runs or logs: its checks are build statuses another service posts, whose link names where to read them.
   After: Bitbucket Data Center has no runs or logs: its build statuses' links say where to read.
   Mark: dropped: "its checks are build statuses another service posts, whose link names where to read them" became "its build statuses' links say where to read".
28. Before: A list over the cap comes back at the largest page that fits; other oversized answers are refused.
   After: no served sentence resembles it
   Mark: dropped: "A list over the cap comes back at the largest page that fits" became "Oversized answers are refused, a list cut to the largest page that fits"; same behavior.
29. Before: Make one picture with OpenAI's image model through the person's Codex plan, counted on its allowance, and save it as a new PNG.
   After: Make one picture with OpenAI's image model through the person's Codex plan and save it as a new PNG.
   Mark: dropped: "counted on its allowance"; the crewmate instructions still say it.
30. Before: Only the prompt and the reference pictures you name leave your conversation, to OpenAI.
   After: Only the prompt and the references you name leave your conversation, to OpenAI.
   Mark: dropped: "pictures" after "reference"; the same privacy statement.
31. Before: The answer gives the path, size and transparency, and shows the picture: look at it before you use it, and for a change call again with it as a reference and a new path.
   After: no served sentence resembles it
   Mark: dropped: "The answer gives the path, size and transparency, and shows the picture: look at it before you use it"; the crewmate instructions still say "look at each one before you use it". Kept: call again with it as a reference and a new path.
32. Before: What the picture shows and how it looks, in full: subject, style, colors, framing and any text in it.
   After: What the picture shows: subject, style, colors, framing and any text.
   Mark: dropped: "and how it looks", "in full" and "in it".
33. Before: Where to save it: a new .png path in your working copy or task folder, relative to your working copy or absolute.
   After: A new .png path in your working copy or task folder; an existing file is never replaced.
   Mark: dropped: "relative to your working copy or absolute".
34. Before: An existing file is never replaced.
   After: A new .png path in your working copy or task folder; an existing file is never replaced.
   Mark: kept: stays in the sentence quoted in item 33.
35. Before: Up to 5 pictures (PNG, JPEG or WebP) in your working copy or task folder that the picture follows, such as an earlier frame.
   After: Up to 5 PNG, JPEG or WebP pictures in your working copy or task folder for it to follow.
   Mark: dropped: "such as an earlier frame".
36. Before: Width x height in pixels to ask for; the model may make another size, which the answer gives.
   After: Width x height in pixels; the model may make another.
   Mark: dropped: "to ask for" and ", which the answer gives".
37. Before: auto lets the model pick.
   After: no served sentence resembles it
   Mark: dropped: "auto lets the model pick"; auto stays in the choices.
38. Before: transparent for a sprite or icon on no background; auto lets the model pick.
   After: transparent for a sprite or icon.
   Mark: dropped: "on no background" and "auto lets the model pick".
39. Before: Pass id (the extension's directory name) to lint one; omit it to lint every extension you have changed this turn.
   After: Pass id to lint one extension; omit it to lint every one you changed this turn.
   Mark: dropped: "(the extension's directory name)"; the id parameter's own description still says it.

First mate: 0 removed or altered sentences.
