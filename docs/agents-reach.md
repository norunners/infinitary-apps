# Keeping the agent's reach

The principle "Build the agent's reach, never its verdicts" (`docs/principles.md`, 2026-10-19) is kept by three nets, each the cheapest that sees its kind of slip (INF-484, move 8).
Typed, on every push: the hold registry (`docs/delivery-rigor.md`, "The holds") and the limits ledger, both in `pnpm check`.
Measured, on each change that reaches them: the replay gate (`docs/replay-harness.md`) and the override counts.
Judged, every week: an audit an agent runs.
The host only counts; the agent audits.
The nets are rules we wrote too, so they stay few and typed, and an explained move past one is a choice, not a slip.

## The limits ledger

`scripts/limits.ts` holds every named limit in the host's code: a `const` declared at the start of a line in `src/core`, `src/shared`, `src/main` or `src/preload`, outside the tests, the phone check's command deadlines in `scripts/phone-deadlines.ts` and the two lines of the size check on `AGENTS.md` in `scripts/agent-memory.ts`, whose name has a limit word (`MAX`, `MIN`, `CAP`, `LIMIT`, `LIMITS`, `BUDGET`, `CEILING`, `FLOOR`) between its underscores.
Each is in one of two lists, with its way out: what an agent or a person does when work meets it, as the code works today.

- `LIMITS` holds a limit that rests on a fact the app holds (`record`, which includes a product rule the captain chose and a document records), a fact outside the app (`outside fact`: a platform, a protocol, a file format, a provider), the person's consent (`consent`), or a physical limit of the process or the machine (`physical limit`: memory, disk, a message's size, the context window, screen room, a wait on something that may never answer).
- `BASELINE` holds a limit that rests on a number the app made up: a verdict still in code.

The words are the hold registry's (`src/shared/holds.ts`).
What a limit rests on is a judgment its author and its reviewer make by the four questions, never the check.
The physical test: if the machine had unlimited memory, disk, context and screen and every peer always answered, would the limit still exist?
If it would, and no fact or consent needs it, the number is made up.
A way out may honestly say `none yet`; the weekly audit reads those first.

`pnpm check` runs `node scripts/limits.ts`, which fails on a named limit in neither list, an entry the code no longer declares, a limit in both lists, and an entry with no way out.
`node scripts/limits.ts --counts` counts the limits by what each rests on, and `--list` prints each with where it is and its way out.
`tests/limits.test.ts` holds the check's refusals.

**The baseline only shrinks.**
A limit leaves it when its judgment goes to the agent, or when its author shows that it rests on a fact; the check then refuses the stale entry, so the removal is in the same change.
A new made-up number is a move its pull request explains, as a moved replay number is, and the weekly audit names every entry added since the last one.

The ledger cannot see a bound with no limit word in its name, such as a literal in a condition, a retry count or a task's demand on a computer.
The weekly audit reads the week's changes for those.

## The override counts

The captain's words pass a soft hold through one recorded override (`docs/delivery-rigor.md`, "The holds").
Each declaration is a `note` row on the task's timeline that carries the override; a take-back is a row that carries none.
`scripts/interaction-metrics.ts` reads them as each dispatch's `overrides`, off the same rows in the replay (`scripts/replay/observations.ts`) and in the corpus export (`scripts/dispatch-corpus/fleetTables.ts`).
`hold_overrides` counts the overrides declared, an observational row nobody grades.
The corpus export's manifest counts them per hold kind in `rigor.overrides_by_hold` (`docs/corpus-export.md`), where an override that names two holds counts once under each.
`rigor.overrides` lists the same overrides one by one, oldest first, so the counts per hold kind are its tally:

- `task` and `task_id`: the task's key, null on a task with none, and its id.
- `at`: when its row was written, in ISO 8601 UTC.
- `holds`: the soft holds it named.
- `until` and `head`: `version` with the version it covers, or `task` with no version.
- `route`: `merge-anyway` for the captain's Merge anyway click, recorded in the captain's name, `relayed-words` for update_task override, recorded by the first mate relaying the captain's words, or `direction` for update_task override citing a heard direction of the task's project or everywhere; a row anyone else wrote reads null.
- `direction`: the `d:` id of the direction a `direction` override cites, null for every other.
- `merge_click`: the words were the captain's click on a merge, an override the app no longer records and that never stands.
- `replaces`: the time and holds of the override the task's record held when it was written, null when none stood or a take-back came between.
  One override stands on a task at a time, so a widened one counts again under each hold it repeats; `replaces` shows the repeat.

A kept write passes its soft hold a second way, on a yes of the captain's that its crewmate named and that still stands (`docs/forge.md`, "A write that asks").
The export counts those sends in `rigor.named_yes_sends_by_hold`, under `kept-write`: each kept write saved as sent with the yes it named, on any task, its outcome answered or unknown; one the host refused before sending is no send.

A hold the captain's words pass often is the signal that it rests on a verdict: it should drop a level, or its judgment should go to the agent.

## The weekly audit

An Automation rule (`docs/automation.md`) asks the first mate every week to start a task in the Infinitary project that runs this audit.
The host knows nothing of it: the rule is the captain's, a saved prompt like any other, and this section is the procedure its crewmate follows.
The first mate saves the rule as a draft, and the captain turns it on in Settings → Automation, where the captain can change any part of it:

- Name: Weekly reach audit.
- Schedule: every Monday at 9:00 AM, America/Los_Angeles (the captain chose every week on INF-484).
- Project: Infinitary.
- Prompt: "Start a task in Infinitary that runs the weekly reach audit in docs/agents-reach.md ("The weekly audit") for the week up to {{scheduled time}}.
  It answers on a card and changes no code."

The audit is an answer: its crewmate ships nothing, and its card is the deliverable.
It runs five steps.

1. **The window.**
   It starts where the last audit task ended (the tasks query finds it by title) or seven days back when there is none, and ends now.
2. **What the window added.**
   It reads the main line's changes in the window: entries added to or changed in `HOLDS`, named limits added to either list of `scripts/limits.ts`, served sentences added to the prompts, their contract revisions and the tool descriptions, and bounds no list names - a number in a condition, a retry count, a timer, a list of cases.
3. **The four questions.**
   It asks each, in order: is it a typed fact the host holds, consent for an effect, a physical limit, or otherwise a verdict the agent should make?
   For a limit or hold that stays, it checks that the agent can read it, that its refusal names the fact it rests on and carries what passes (`docs/principles.md`, "A refusal carries what passes (captain, 2026-12-04)"), and that a way out is typed beside it.
4. **The counts.**
   It runs `node scripts/limits.ts --counts` for the baseline's size and names each baseline entry the window added with its pull request's reason.
   It runs `pnpm export:corpus --out` into its own temporary folder, reads `manifest.json`'s `rigor.overrides_by_hold`, `rigor.overrides`, `rigor.named_yes_sends_by_hold` and `rigor.metrics.hold_overrides`, and deletes the export.
   It compares each count with the last audit's report, and reads the window's entries in `rigor.overrides` for which tasks passed each hold, by which route, and which overrides replaced one that named the same hold.
   It runs `node scripts/refusal-counts.ts --since <window start>` over the week's crewmate sessions (in both the Claude and Pi formats) to count refused app-tool calls by refusal, with how many were refused again on the retry or read the task record or a file before it, and ranks the ten costliest refusals.
5. **The answer.**
   Its card leads with the verdicts it found in code, each with its file, its line and the move it suggests, then the holds the captain's words passed most with the level each suggests, then the ten costliest refusals with their retry and read-before-retry counts, then the counts beside last week's, and what it could not read.
   It files each verdict in code and each of the ten costliest refusals that leaves out what passes as a follow-up, after searching the tasks for one already filed, so the first mate decides on it with the report.

## The story end to end

`tests/e2e/agents-reach.spec.ts` runs the three nets together through the hermetic launcher, on the GitHub stand-in and the mock models.
A Careful task whose review still has findings after two re-reviews, with failed checks at the version the reviewer last read, hears the captain's words, records one override of the checks hold, and merges at the reviewed version with no re-review.
Words that name GitHub's required review pass asking first, and GitHub's rule refuses the merge in the fixed limit's words.
A crewmate reserves and reruns a failed job a second time, and the host records both reservations with no allowance to refuse the second: no card goes up and no override is asked.
The weekly audit rule, set to run once, starts one audit task, and the corpus export counts each override per hold.
Every refusal an agent was served names its hold: a soft hold with its way out, a fixed limit as fixed.

## An unsafe data reader

A task that reads words strangers can write, such as its project's issues and pull requests, starts as an unsafe data reader: a read-only answer task whose shape says `unsafe_data_reader` (`src/shared/routingPolicy.ts`).
Only the first mate sets it, on `spawn_crewmate` or `create_task`; the fence is the host's, so it holds whatever those words say, and the crewmate cannot set or clear it.
Both refuse one on the personal workspace, whose files are the captain's own, or that is not an answer (`UNSAFE_DATA_READER_PROJECT`, `UNSAFE_DATA_READER_ANSWERS` and, for a task that is filed, `UNSAFE_DATA_READER_ANSWERS_RULE` in `src/core/orchestrator/workShape.ts`); a takeover or a stronger model's retry keeps it.
One with no project runs in an empty folder of its own, `crewmates/<taskId>/reader/` (`crewmateReaderDir`), never a copy of the default workspace, whose files other tasks' work leaves there; its record names no working copy, so its close removes none, and the folder goes with the task's other leftover files.

- Its session is fenced (`SessionSpec.fenced`): no shell, no file change and no browser, on both kinds of model session; its one way onto the web is `web_read` (below).
  Pi serves only its read, grep and ls tools (`fencedPiReadTools`): read and ls check every path they open, and grep checks its search root and leaves the files beneath it to ripgrep, which follows no links out of it.
  Read also checks the path it sniffs for a picture's type, so it returns a picture in the working copy as an image, as Pi's own read does, never as its bytes in text.
  It leaves out find, which runs its own search program unasked, and stages no runbook or personal skills, which sit outside the working copy.
  Claude serves only Read, Grep and Glob, and a gate before each call refuses a path outside the working copy (`claudeFenceHook`); no skill is staged, since a plugin can bring hooks and servers of its own.
  A path's links are followed before the check, and a `~` path is refused whole (`outsideWorkingCopy`, `src/core/session/fencedReads.ts`).
- None of the app's shell commands reach it, so it has no browser, and it gets no task reads, no knowledge, no programs and no workflow logs or artifacts: those would bring outside words in unfenced, or reach past its project.
  It is told so, and asks the first mate with `needs_firstmate` for each of the captain's facts it needs before asking the captain; the report wake carries the first mate's half (`READER_FACTS_WORDS`, `src/core/orchestrator/reportWakes.ts`): search saved knowledge, start a read-only crewmate on a project that may hold the rest, and steer the reader with each fact found, with its value and where, or not found.
  Only facts not found, and what only the captain can confirm, reach its card.
- It reaches the captain's integrations through two typed tools, `integrations` and `use_integration` (`READER_INTEGRATIONS_TOOL`, `READER_USE_INTEGRATION_TOOL`), under the same rules as every task (`IntegrationsService.forReader`), with three of its own ("A reader's integrations" in `docs/integrations.md`).
- `github_read` reaches only its own project, through the project's own sign-in, and a reader with no project is refused every read and write there before any sign-in is chosen, never falling back to the github.com sign-in an ordinary task with no project uses; and every answer comes fenced whole under its host's label, `github-data`, `gitlab-data` or `bitbucket-data` (`readerFenceLabel`), the way Google's words are (`docs/integrations.md`, "Data from outside"), with a fresh fence each read.
  Fencing the whole answer, not only the words of authors who cannot write to the project, keeps the host from judging who is trusted.
  Its answer must reach the model whole, since its fence refuses the temporary folder a long answer is saved to: a listing past that length, measured after the `fields` a read names are kept (`docs/forge.md`, "The gateway"), is read again at the largest page that fits (`smallerPage`), and an answer no page fits is refused with words on asking for less.
- Every `github_write` it makes to its own project is kept, run starts included, whatever yes it names as its allowance (route A, the captain's pick on INF-6987), and the host puts it on one approval card with a ticked row each, beside its kept integration calls ("A reader's writes" in `docs/forge.md`); a write anywhere else, a release file and a validation effect are refused and nothing is kept.
- `web_read` reads one public web page as text (`ReaderWebService`, `src/core/orchestrator/readerWeb.ts`), under "Web pages" below.
- It writes no file, so its instructions name no evidence, temporary or card body folder: its card bodies go inline.
  It can never open an email's attachment or any other file an integration saves, and the first mate's `unsafe_data_reader` parameter says so, so a request that needs one starts an ordinary task.
- Each of its cards carries one line, drawn by the app from its task's shape, saying it reads words anyone can write, so a link or request there may come from a stranger (`Card.unsafeData`).
- It runs on a computer that runs work only when that computer lists the `fenced-reader` contract change: the home sends its spec `fenced` there, that computer's own session factories build the same fence, its shell grants none of the app's commands, and its `integrations`, `use_integration` and `web_read` are asked of the home, which answers them under the reader's rules and fences (`inf:work:reader-integrations`, `inf:work:reader-use-integration`, `inf:work:web-read`).
  Placement keeps it on this computer when it has no project, since only this computer gives it the empty folder (`TaskPlacement.runsOnlyHere`), when its Runs on names a computer without that change, and under Automatic, which never compares computers for it (`TaskPlacement.runsOnFor`); an open of a fenced spec on such a computer, once it is in reach, is refused as behind (`PlacedOpens.open`, `askedSpec`).

### Web pages

`web_read` is a GET over https to an address on the public internet, and nothing else (`readPublicPage`, `src/core/web/publicPage.ts`).
The name is resolved first and every answer must be public (`addressKind`), and the request connects only to the answers checked, so a name cannot lead to this computer, a private network or a cloud's metadata service between the check and the connection.
Plain http, an address with a user name or password, and a literal address that is not public are refused before anything is sent.
It sends no cookies and no sign-in, follows at most five redirects and only to another address that passes the same checks, stops reading past 4 MiB, and opens only text: an HTML page is turned to text with no script run (`pageText`), and any other type is refused.
The page comes back fenced under `web-data`, its address and title inside the fence, in parts of at most 24,000 characters that each reach the model whole; the page is kept ten minutes for its later parts.

An address can carry what the reader read to whoever runs the site, so which address opens at once depends on whether the reader holds anything of the captain's:

- While it holds nothing, any public address opens at once.
- It holds something once it reads its own project and that project is not public, from its first read, since its working copy is that project's files; the task record keeps the first such mark (`readerHolds`), and a host that cannot say whether the project is public counts as holding.
  On a public project it holds something once its `github_read` reaches past what anyone may see there (`publicProjectRead`, `src/core/orchestrator/readerPublicReads.ts`): on GitHub, any path outside the repository itself, its issues, pull requests, comments, commits, contents, readme, git objects, branches, tags, comparisons, the latest release and a release by its tag, labels, milestones and Actions runs, jobs and workflows, since the captain's sign-in also reads alerts, advisories, Actions variables, hooks and keys.
  A path with a `protection` or `reviews` segment marks it too: a branch's or tag's protection is read only by admins, a pull request's reviews carry the captain's own unsent one, and a release listing or one by number shows drafts to anyone who can push.
  GitLab and Bitbucket let a public project keep any area to its members, and GitLab's own project answer carries a runner token to its maintainers, so every read there makes the reader hold.
  The mark is set before the read goes out.
- It also holds something once one of the captain's integrations answers it ("A reader's integrations" in `docs/integrations.md`).
- Once it holds something, an address its brief names exactly, outside any fenced words, still opens at once, and so does one the captain already allowed; any other is kept as a `WebReadAsk` and joins the reader's one approval card as a row showing the whole address ("A reader's writes" in `docs/forge.md`).
  The captain's Only this time opens each ticked page once and wakes the reader with its first part; Not now opens nothing.

Every other crewmate's shell and the merge card's rules are unchanged; this is a fence for one kind of task, not a general sandbox.
The brief names the fence to its crewmate (`UNSAFE_DATA_READER_WORDS`).
What it says reaches the first mate between `reader-data` marks (`src/core/orchestrator/readerData.ts`), since it may carry words anyone can write:

- Its report, its closing words when it makes none, and what it asks with `needs_firstmate` or `waiting_on_captain` are kept marked; its headline in the feed, the task row and the outcome is the host's fixed line saying the reader reported, worded in the app's language as it is saved and carrying none of its words, since a headline is cut short and would split the marks.
- A follow-up it files keeps its goal and why marked in the record and in the brief a builder would start from, so no builder takes them as instructions; its title stays as written on the captain's screens and is marked where an agent reads it as the reader's: the report's wake, the `tasks` query, the first mate's context, every answer to starting it now (a refusal included) and a brief built on it (`servedTaskTitle`).
  A fresh task Start again files from it copies that title and is marked the same way, however many times it is started again (`TaskGraph.titleOrigins`).
  Once the follow-up runs, its own crewmate's start, report, idle and delivery wakes name its title as written.
- Its progress notes are kept marked, cut before they are marked; a plan with them is refused, since its labels would go unmarked.
- Its card replies, and its cards' own titles, bodies and button and option labels, stay as written on the captain's screens and are marked where an agent reads them: a card read, the open-work read, the `tasks` query by key with its card, the captain's closing choice and the wake that answers or undoes it, its `decisions` and its `timeline` field (`readerTimeline`), a brief built on its answer, the report's wake with any decision it withdrew, and every card line of the first mate's context (`CardThreads.servedLine`, `CardThreads.servedCardWords`), which ends with one reminder covering them all.
  In the captain's answers on its cards, the reader's words are marked: each question's name, each option label and the value it labels (an option with no words bound to it is labelled by its value), a value the card proposed and the captain left as it was, and a settings snapshot the card carries; what the captain wrote in or typed stays as written (`answersWithAuthorWordsMarked`).
  That split rests on the frame's own report, so a reader's card carries no script, which could set a field or rewrite the answers the frame sends (`CrewmateCards.crewmateCardWrite`).
- A card's saved words are marked the same way on every read: the fence is a keyed digest under a secret the process draws once (`readerSavedAnswer`), so the context, which sends only what changed, leaves an unchanged reader card out, and the by-key read still shows a body its newest card and closing choice share once.
- Its report refuses `recovery_ways`, `work_wait`, `result` and `check_back`, and a reader takes no `result_schema`: each is free text the host would pass on unmarked, so what it would say goes in the report's own words.

### A reader's offer rows

A reader proposes work on an open issue of its own project with `file_followup`'s `issue` and `offer`, the id of an offer a runbook that is on declares for the project (`docs/runbooks.md`, "Reader offers"); Outside work items declares `reproduce` for a bug and `plan` for an idea, and its reader part says when to propose each.
An older reader's `start_as` names the offer of the same id.
The host keeps the proposal as an offer row on the reader's approval card instead of filing it (`BuildRows`, `src/core/orchestrator/buildRows.ts`); a follow-up with neither `issue` nor `offer` is filed at once, marked as above.

- The host refuses a row whose number is not an open issue of its own project, read once through the project's own sign-in (`GithubGatewayService.readerOpenIssue`), an offer id no runbook that is on declares (answering with the ids that are), a row whose words `scanKnowledgeThreat` flags, one whose title is past a task title's room, and one with `blocks_me`, `test_failure` or `test_path`; the reader hears why and writes it again.
  Offer rows are offered on GitHub only.
- A row is a `WriteAsk` of kind `build` (`src/shared/writeAsk.ts`) that keeps its offer's choices, words and filled brief (`ReaderOfferRow`): it joins the task's waiting card of writes, counts toward the same cap, and is drawn with its title, the issue as a link, the offer's label, its goal and why whole, and the offer's choices under its legend, arriving on the one the runbook marks picked (`forgeApprovalCard`); the buttons' legend gives each choice's help once.
  A click that carries no reading of the row answers the picked choice, as the card drew it (`buildRowChoiceOf`).
- On the card's yes (Only this time, or File as picked on a card holding only offer rows), the picked choice runs its one effect: file and ask for its start as the captain's Start does, so the first mate's directions apply; file on request; or file nothing.
  Not now files none of them (`BuildRows.answer`).
  A pick never sends or holds back a write: the card's writes go as ticked, and what a reader writes after a pick that files nothing, such as rewording or withdrawing a reply, or welcoming a pull request the project's own way after Welcome a pull request, is its runbook's guidance, waiting for the captain's click like any write.
  The reader hears the offer and the choice they picked in its `write-answered` steer, which marks the ask as an offer row so a row not filed is asked again with `file_followup`, never as a write; after a choice that files nothing it is told to follow its runbook's guidance for that choice.
  The first mate hears each filed row once, before a start's own wake: the filed task and the reader by key, the offer and choice by id, and the issue's number and the address the host read open (`build-row-filed`), so a waiting task's words can name that address without taking it from the reader (`docs/task-graph.md`, "A side-effect task").
- The reader's automation's standing answer for the row's offer, a choice the offer lets stand, files it with no row on the card, up to 8 rows a round across the readers of the rule's run (docs/automation.md, "Standing answers to offers to start work"); the reader hears it was filed on that answer, the offer's brief says so in its `{{#standing}}` words, and the first mate's `build-row-filed` says no card asked.
- On a reader a turned-on rule's run started, a row whose offer has a choice that may stand also carries an unticked From now on naming the rule; ticked with such a choice, the filed row's choice becomes the rule's standing answer for its offer (`buildRowAlwaysOf`, `RuleNotes.keepStandingStart`), and the row's `build-row-filed` says so.
- A card the reader withdraws, or the first mate closes as a duplicate, retires its own asks, rows included, never sent or filed, and the next card comes up (`IntegrationAsks.closeUnchosen`).
- The filed task's brief is the offer's brief template filled with the row's goal and why as the captain read them, which says where they come from and how the task works (`fillBrief`, `src/core/runbooks/readerOffers.ts`); it carries no issue number or link, and the record keeps the reader's goal and why marked as every reader follow-up's.
- The task's kind, whether it is an internal step and its typed result are the offer's: Outside work items files a bug as a read-only internal reproduce step whose report fits a typed result (`offers/reproduce.result.json`): whether it reproduced, the version tried, a question for the reporter when one is needed, and `next` once the captain chose on a step that did not reproduce: `ask` the reporter, `close` the issue or `keep` it for later.
  On no, the step's one card declares `continues`, so the captain's choice comes back to the step, which reports the typed result again with `next`.
  An idea files as a read-only plan step that designs for the underlying problem, not the literal ask.
- The record keeps no link to the issue: the filed task, and every task built on it, holds no issue number or address, and its record's Info tab shows none.
  The issue's address reaches the first mate only in the filed row's notice, which a waiting task's words name, and that task waits on the work (`docs/task-graph.md`, "A side-effect task").
  A task an older build saved with an issue link (`WorkShape.issue`) reads without it, and its next write drops it (`docs/saved-data-compatibility.md`, "Retired task fields").
  Start again on an offer row's step keeps its kind and typed result.
- A reader's brief lists no other task of its project; what a project's own method needs a reader to know of its work, the first mate puts in its brief, or the method hands the reader's digest to a later crewmate that reads the task record itself (`docs/outside-intake.md`).
