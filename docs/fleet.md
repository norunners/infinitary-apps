# Fleet management

How repositories are set up, configured and unregistered, and how delivery and autonomy are derived and enforced.

## Asking the first mate to add a project

The first mate may propose a project at any time: on the captain's message, after a crewmate's report, or on its own judgment (the captain's direction A on FI3-1531, built in FI3-1532).
Its `app_change project-setup` never adds one; the line is tier `hands` with `proposes`, so `app_change` hands the value to `ProjectSetups.propose` (`src/core/workspace/projectSetups.ts`) at any wake, and the dispatcher refuses a first mate actor on `inf:repos:setup`.
The value is either one setup spec (`clone` with `origin`, `init` with `name`, `adopt` with `path`, each with an optional `key`, below) plus what the first mate suggests (`delivery`, `autonomy`, `rigor`, `runsOn` - `automatic`, a computer that runs work, or null - and `work`, the waiting work it starts once the project is added), or `kind: "batch"` carrying 2 to 24 `projects` (each a single proposal plus an optional one-line `note` shown beside its row) and one shared `work` (`projectSetupProposalSchema`, `src/shared/projectSetup.ts`).
`RepoRegistry.check` reads what each setup would do without writing anything: the name it would get, where the project lives, whether a plain folder would get git, and the task key it was asked to take.
A project already on the list - the same folder, or another project with the same origin - gets no card (and in a batch is left off the card), and the first mate is told its name and id; a request setup would refuse is refused in the same words now, and a batch checks every item and names every refused proposal together.
Otherwise the host puts up one card it writes itself (design skill `components/projects/SetupCard`), under an id made from the project or the batch's set of projects, so asking again for the same project or set revises that card.
For a single proposal (or a batch with only one project not already on the list), when the proposal carries `work` the card leads with it (INF-9573 part 2): its title names the work (`<work> in a new project?`, `<work> in <name>?` for a folder or existing project, or `<work> in a clone of <name>?`), its first sentence says Start adds the project and a crewmate begins the work, the facts row stays, the five settings fold under one `Suggested settings · <delivery> · <asks first or merges on its own> · <care>` disclosure that opens to the same rows, and the primary button reads Start; its title, lead, summary and buttons are saved catalog facts (`saidMark`, `cardWordsMark`), so every window and the phone word them in their own language.
When a single proposal carries no `work` (including a dropped folder), it keeps the open layout: it names the project, where it comes from and how it lands on this computer, and the task key when the first mate named one, then the rows of its Settings entry: Runs on (when it has a remote), Where changes go, Ask before merging and Care, with the first mate's suggestions selected and today's defaults otherwise, and its primary button reads Add project (Add repository when joining an existing project).
For 2 to 24 projects, the batch card shows one row per project with its name, where it comes from, a tick box that arrives ticked, and any one-line note; each row opens to the same facts and five setting rows with the first mate's suggestions selected.
Runs on defaults to Automatic for a project with a remote; an explicit This computer selection stays explicit.
A folder with a remote is linked where it is by default, and the card offers a fresh clone into the projects folder instead.
Start, Add project, Add repository, Add projects and Not now carry host ops (`add-project`, `decline-project`) whose argument is the card's own offer; an effect is never declared to the body's frame, so only the captain's click on the card's own button adds a project.
Start, Add project, Add repository or Add projects runs, as the captain, the same dispatcher Settings uses: for a batch, once per ticked row in order, so one row's failure never stops the others and unticked rows are never passed to setup; each row runs setup, then the settings the captain chose that differ from the new row, then Runs on; each writes its own feed line and operation, and all are saved before the first mate hears.
The first mate then hears as an `[fm-op]` `project-setup` wake: for a single card, added with its settings and the work the card named, which it starts, already on the list, not now, or failed with the reason; for a batch card, every row's outcome in order (added with its settings, already on the list, not ticked, or failed with its reason, carrying a clone's typed sign-in refusal (`docs/forge.md`)), or Not now for the whole set.
When a clone fails only because its host is not signed in, the host keeps that offer with the captain's chosen settings and `work`, drops it if the repository is added another way, declined, or superseded, and otherwise retries it once when that host's sign-in becomes ready, sending a follow-up `project-setup` wake with the retry's outcome (`docs/forge.md`).
Putting the setup card aside leaves its offer and operation row pending and sends no setup outcome.
That wake skips the inbox's coalescing window, so the first mate answers the click at once (`docs/inbox.md`).
Settings' own Add project adds at once and shows no card.
A folder dropped on the main message box puts up the same card with today's defaults, opening with the folder the captain dropped instead of the first mate's ask (`ProjectSetups.offerFolder`, `docs/composer.md` "Files"); the first mate never asked, so it hears nothing of that card's answer.

## A folder inside a git checkout

A task's working copy is always a whole repository, so a folder below the top of a git checkout is never a project of its own.
Adding one, in Settings or through the first mate's `adopt`, answers the project already added at the checkout's top, and the setup card's check names that project as already on the list (`RepoRegistry.insideCheckout`, `src/core/workspace/repoRegistry.ts`).
With none added there, both refuse it with the words a changed project folder gets, asking for the git project's main folder instead.

## A folder that is not there

An `adopt` path reads from the home folder unless it is absolute, and `~` is the home folder, so "projects/meter" means the folder the captain would say.
A proposal for a folder that is not there is refused before anything is checked or carded.
The refusal names the folders `locateProject` finds for the path's last part (`src/core/workspace/projectLocator.ts`), each already a project with its id, and tells the first mate to ask on one decision card offering each folder the captain may have meant and a Choose folder action.
A Choose folder action is an open effect with target `projects` and `folder: true` (`openEffectSchema`, `src/shared/cards.ts`).
In a window on the first mate's own computer its click opens the system's folder picker and adds the folder picked as Settings -> Projects does (`pickProjectFolder`, `src/renderer/src/app/projectFolder.ts`), and only then sends the click, so the first mate hears it once the project is on the list.
Cancel keeps the card up and sends nothing, and a refusal shows on the card.
A view, or a window from before the flag, opens Settings -> Projects instead, as an open effect with target `projects` always did.

## Adding a repository to a project

A project may hold several repositories, and each task works in one of them (`docs/architecture.md`, rev-11).
A repository joins a project when it is added, or later by a move ("Moving a repository to another project" below): setup's `project` names the project by its task key, and the repository's tasks take that key.
`project` and `key` are never both given, and Scratch, the personal workspace and an unknown key are refused in words before anything is cloned, created or linked (`RepoRegistry.joining`).
The first mate passes `project` to `project-setup`; the setup card then asks "Add {repository} to {project}?", shows a Project fact instead of Task key, and its button reads Add repository.
Settings' Add a repository button adds to a project at once: it follows the last repository tab on every project's page, a project of one or several, and its form opens inside the page's Repositories panel.
A repository already added moves to another project with `project-move`, below.
Delivery, autonomy, rigor, scope and Runs on stay with each repository, and the project's directions reach every repository in it.
A repository's own `.infinitary/settings.json` may set its scope, standing rigor and Require pull request checks, over the app's saved values and for that repository alone (`docs/project-files.md`, "Settings").
A project of several has a name of its own, which the Name field in its page's Project box and the first mate's `project-name` action change through `inf:projects:rename` (`RepoRegistry.renameProject`), with one feed line and operation; a project of one is named with its repository and renamed with it.
A project that shrinks back to one repository takes that repository's name again, in the same transaction that removes the other (`RepoRegistry.unregister`).

## Moving a repository to another project

`project-move` moves one or more repositories into another project in one step (`inf:repos:move`, `src/core/dispatcher/repositoryMove.ts`, amending rev-11's remove-and-add-back with rev-12 in `docs/architecture.md`).
Its `project` names the project they join by its task key, or `{ own: true }` for a project of its own, with an optional `key` for a new one.
Each repository keeps its id, name, folder, delivery, autonomy, rigor, scope, cost limit and Runs on: only its project changes (`ProjectStore.moveRepositories`).
Every task keeps its key, whatever project it joins, so a task key names one task forever.
A project the move empties joins its target whole: all its tasks, open and closed, and every automation about it join the target, and it leaves the project list archived, with its key reserved and the project it joined recorded (`projects.combined_into`), which the key's refusal names whatever moves later.
A project that keeps some repositories gives up only the tasks that work in the repositories that move; one left with a single repository takes that repository's name again.
A move that would put an open task and its open part in different projects is refused, naming both, before anything is written (`TaskService.joinWithRepositories`).
A project of its own brings back the archived project the repository was made with, with its key and numbering, and otherwise makes a new project; one repository moves to a project of its own at a time.
Scratch, the personal workspace, an unknown key and a target that already holds the repository are refused in words (`planRepositoryMove`, `src/core/workspace/repositoryMove.ts`).
The repositories, their projects and tasks, the archived projects and the automations change in one transaction, and the board refreshes once it commits.
Directions follow without a write, since a project's directions reach every repository it holds.
The first mate applies a move the captain named exactly with `on_words: true`; otherwise `ProjectChanges` puts up one card per target, "Move {repositories} into {project}?", whose table shows each repository's project now and after the click, and lists the open tasks that join, how many closed tasks follow, the automations that move and the keys that leave the list.
Its words are saved facts (`projectsMove…` messages, `MOVE_CARD_SAID`), so each view words the card in its own language when it draws it, and a view that cannot shows the English the card saved; names and keys stay as they are.
Its Apply move applies the move once and Not now declines it, and the first mate hears the outcome once through `project-change`.
The card keeps one digest of what it showed, the move and the tasks and automations that go with it (`moveFingerprint`), and `inf:repos:move` refuses a click whose digest no longer matches, in the same run as its write.
Settings offers the same move on each repository's page, on its Move line above Remove (`MoveRepository`, design skill `components/projects/MoveRepository`): a chosen project, or a project of its own when the repository shares its project, asks once in place and then calls `inf:repos:move` at once, with no card, as Add a repository does; the catalog's `project-move` line writes its feed line.
Combining two projects is moving the repositories of one into the other, never removing and adding them back.

## Adding a removed project back

Removing a project removes its row and its fleet-root link and deletes no folder, so a project cloned into the projects folder leaves its folder there (`RepoRegistry.unregister`).
Adding it back links that folder where it is instead of cloning a second copy beside it named with -2 (`RepoRegistry.leftFolder`, `src/core/workspace/repoRegistry.ts`).
A clone looks under the name it would take and each numbered name after it, up to the first free one, in the projects folder and in the fleet root, where projects went before another folder was chosen.
It takes a real folder that no project holds, that is the top of its own git repository, and whose remote is the same project: the same address, or the same owner and name on the same host however the address is spelled, ignoring case where the host does (`sameProject`).
A folder in a chosen projects folder is taken only while its name is free in the fleet root, where it is linked again.
Picking that folder links it in place too, in Settings or through the first mate's `adopt`: a real folder directly in the fleet root is accepted, and one a project still holds answers as that project.
The fleet root itself, a link in it, a folder inside a project and the personal workspace are still refused as already inside the fleet root.
The project comes back with a new id, a task key derived anew because a removed project keeps its key, and today's default settings; its tasks and settings stay with the removed project.
The setup card names the folder and says it is linked where it is, with no fresh clone to choose, and Settings says the folder was linked instead of cloned again; `inf:repos:setup` answers with `leftFolder` (contract change `setup-left-folder`).

## Choosing a task key

A project's key prefixes every task key it mints, such as `INF` in `INF-12`, and it is chosen once, when the project is added (FI3-1787, step 4 of the Infinitary rename).
Settings' Add project row has an optional Task key field that the next folder, repository or new project added there takes; `project-setup`'s `key` does the same through the setup card, whose Add project and fresh-clone choice both keep it.
With no key, the app derives one from the name (`deriveProjectKey`, `src/core/tasks/projectKey.ts`), as it always has.
A chosen key is normalized to capitals and refused in words when it is not 2-4 letters or digits, or when any project has it, Scratch and a removed project included, because a closed task's key still names one project (`freeProjectKey`, `src/core/storage/projectStore.ts`).
The refusal comes before anything is cloned, created or linked, and for a clone it is never turned into a sign-in refusal.
A project already on the list is answered as it is, with the key it has.

## Changing a project

Settings and the first mate use the same action catalog and dispatcher for every project change.
`project-settings` changes scope, delivery, autonomy, Decision cards, rigor, display name, folder and approved hosting address; `project-runs-on` changes where its next task runs.
It refuses a change to a value the repository's own settings file sets, naming the file; that value changes only in the file, and a change to it the captain did not merge applies on their Apply (`project-file-apply`).
The global `projects-folder` setting still changes where new projects go on typed captain words.
The first mate applies an exact change the captain named in the captain's words, quoting them as evidence, wherever they reach it: the captain's message, one the captain sends while a turn runs, the captain's reply a crewmate relays, or a schedule the captain set (INF-751).
The first mate declares that judgment with `on_words: true`; an omitted declaration proposes instead.
The exact-words judgment belongs to its tool guidance, not a host parser.
Every other proposal, including an ordinary agent-card choice, reaches `ProjectChanges` (`src/core/workspace/projectChanges.ts`) and gets an app-written card showing the old and proposed values.
Only that card's Apply change button applies the stored patch once; Not now declines the proposal without a change.
When the app's own look finds the folder's saved `origin` address differs from the project's (`ProjectChanges.inspect`), the card says the app found it, never that the first mate asks; it reads the address as saved in the folder's git config, never as a `url.<base>.insteadOf` rule rewrites it.
The minus keeps the proposal pending without applying or declining it.
The host refuses a card if the saved project changed since the offer, and revalidates the folder, address and devices on applying.
The first mate hears the outcome once through `project-change` and reads current values before starting work that needs it.
Removal still needs the captain's typed words, and adding still uses the setup card above.
The personal workspace remains locked and takes no scope.

Scope is optional free text describing what work belongs in the project.
Settings saves it with Save details, and talking uses the same exact-words or Before/After proposal path; null clears it.
A scope the repository's settings file sets reads without editing in Settings, and the first mate sees that scope.
The first mate sees every project scope on attachment, after successful compaction, and after any project or scope change, never on an unchanged next turn.
Only the first mate judges scope fit; an explicit project wins and follow-ups stay with their work.

Name changes keep the project's id, key, sequence and task history, and update its fleet index without moving its files.
Folder changes point at an already moved, existing git folder, are refused while tasks are planned or working, and never move files.
The app refuses a folder belonging to another managed project, or a new folder while the old one still exists.
Where it lives is the approved address, not whatever git currently says.
The app notices a changed origin at startup and before starting a task, and proposes the exact address on the same card; no detection writes the registry or moves its API write fence.
The address must still match git when the captain approves it, and a read failure never clears an address.
Detection and registration read the configured origin address before git's transport rewrites, so a local mirror does not become the approved hosting address.
Removing the origin also chooses Local merge and returns Runs on to this computer.
A project with no approved address cannot choose Pull requests in Settings or through the first mate.
The expanded Settings row offers Name, Scope, Folder and Where it lives with Save details, using the same dispatcher; its hosting field accepts the address the folder already points at rather than editing git configuration.
How a project joined, its key and its workspace kind are provenance, not editable settings.

## Decision cards

Each repository's page in Settings → Projects has a Decision cards row under Ask before merging, and the phone's project page has the same row.
It says who answers a crewmate's decision card in that repository: Ask me (`ask`), Recommend defaults (`recommend`) or Decide automatically (`choose`) (`src/shared/decisionCards.ts`).
Every repository reads Ask me until a person picks another value: the `repos.decision_cards` column is null on every existing row, and an unknown or missing value reads `ask`.
The personal workspace has no row and always asks; so does a task with no repository, which covers lessons, since they run in the personal workspace.
Only Settings and `app_change` project-settings on the captain's exact words or an Apply on its change card write the value; a repository's `.infinitary/settings.json` never sets it (`docs/project-files.md`).

A task can override its repository with its own value, kept in `shape.policies.decisionCards` and set by `update_task decision_cards` on the captain's words; `project` clears it.
It is not a merge policy: it moves no policy revision and applies to an answer task as well as work (`decisionCardsFor`).
The task's record names the setting with its source when it is not Ask me (`TaskDetail.decisionCards`).

When a crewmate's decision card first reaches the stage (`CardRelease`), `CardActions.chooseAutomatically` delegates to `CardDecisionActions`, which asks `automaticChoice` (`src/core/orchestrator/automaticChoice.ts`) whether the app answers it, and `recommendedPicks` whether it picks answers for the captain.
It answers only from typed facts, never the card's words.
All of these must hold:

- the setting is Decide automatically to answer it, or Recommend defaults to pick in it, and the card's author is a crewmate on an active work task in a project, not one reading strangers' words;
- no action on the card carries an effect, a care or a passed hold, so a merge, a settle, a kept write, an opened setting or a standing yes always waits;
- the card has no `allows` yes, validation question, browser handoff, required actions or `design_only`;
- exactly one action is the default, and it carries no Not until and does not decline;
- every required question has an answer a skip would send (`recommendedAnswers` in `src/core/pi/cardLint.ts`, read as the frame bridge reads a skip: a marked option first, then a picked one, a select's opening option or a text field's prefill).

A card that fails any of these waits for the captain as before, unpicked, and so does one held from before a restart that reaches the stage as the app starts.
A card that comes back after the captain's reply is never decided automatically; under Recommend defaults it takes the newest recommendation in each question whose pick is untouched, as below.

Recommend defaults leaves the card waiting for the captain and writes every answer a skip would send into the card's draft (`CardDrafts.prefill`), as a window's pick would, so each window and the phone show the recommended options picked and one press of the default sends them as the captain's own choice.
The draft is written before the card reaches any stack, and each window and the phone read it when their stack gains the card; a question a window already picked keeps its pick.
When the card is revised, or comes back after the captain's reply, each question that holds no pick or still holds the app's last pick takes the newest recommendation, and a question the app picked that has none left goes back to no pick (`CardActions.recommendAgain`); a question the captain picked keeps their pick.
Untouched compares values: a question the captain changed and then set back to the app's last pick reads as untouched and takes the next recommendation.
The app's own picks are kept beside the draft under `app:` parts, which no window reads, and these later picks reach each window as a window's change does.
Nothing is chosen, no note goes up and the crewmate hears nothing until the captain presses.
Under Decide automatically, the choice goes through the click's own resolution with the actor `host` and evidence source `host`, so the record, the past card ("Decided automatically: …") and the crewmate's wake all say the app chose it, never the captain.
The row's resolution reads `host:<action>`.
Only the readers that ask for the app's choice (`newestResolutionForTask` with `app`) take it as the card's answer: an approved plan's parts start from its answers, the unfiled-plan reminder sees the approval, and a successor's brief says the app chose.
Every other read leaves it out, so it never stands as the captain's consent: the first mate's list of the captain's choices and knowledge `retire_many`'s approval (`docs/knowledge.md`) read only the captain's.
Its `action` observation carries `automatic`, the value, whether it was the task's or the project's, and the repository (`docs/card-evidence.md`).
The crewmate hears the choice and every answer taken, and that the captain may still reply to change course; a review's finding card is chosen under the reviewed task's setting and reaches its builder as the captain's choice would (`reviewChoice`), and an answer task's close carries `automatic` to the first mate.
Decide automatically then puts up a note (`<card id>-chosen`) naming the chosen action and each answer; a reply under it goes to the crewmate, and the note outlives its task's delivered close, as a crewmate's note does.

`src/core/orchestrator/automaticChoice.test.ts` runs every combination of setting, task setting, repository kind, effect, consent and default flags through `decisionCardsFor`, `automaticChoice` and `recommendedPicks`; it refuses any choice on a card with a consent or an effect, or whose effective setting is not Decide automatically, and any pick on a card Decide automatically would not answer.

## Notes

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- Adding and configuring projects are shared by Settings and the first mate through `app_change project-setup` and `app_change project-settings` (`src/shared/actions.ts`); the first mate's `project-setup` puts up the setup card above, and only the captain's click there adds; removal is the own-words `project-remove` line (`inf:repos:remove`, guarded by `inf:repos:removal`), and `unregister_repo` is retired.
  The app-owned fleet root is `userData/fleet` (`paths.fleetDir`), the index of every managed repo: clone/init create real directories in the projects folder, which is the fleet root unless the person chose another folder in Settings → Projects (the projects folder's line under Add project, `RepoRegistry.setProjectsFolder` over the `projects-folder` settings row, picked with the shell's `inf:app:choose-folder`); a project created or cloned in a chosen folder gets a fleet-root symlink exactly like an adopted one; adopt links an existing folder in place via a fleet-root symlink (captain's call - adopted data never moves), and a folder a removed project left in the fleet root is linked where it is ("Adding a removed project back" above), so `RepoView.path` is always the real working directory.
  Changing the projects folder never moves a project already set up.
  A chosen folder is refused, with the reason beside the row, when it is not there, sits inside the app's own data or inside a managed project, or cannot be written to; one that has gone missing since (a drive not plugged in) refuses the next clone/init rather than being created anew.
  The person changes it in Settings or asks the first mate to change it on their own words through the action catalog's `projects-folder` line.
  Each repo carries a workspace KIND (`repoKindSchema`: `project` | `personal`, migration 37 - the personal workspace is a kind, never a posture), a delivery posture (`direct-pr` | `local-only`, defaulted by remote presence - new postures extend `repoDeliverySchema` in `src/shared/repos.ts`, the seam a future validation pipeline plugs into) and an autonomy flag (on = the agent may land green work itself).
  Autonomy has delivery's and rigor's shape since contract v3.9 (captain ruling F7 A, 2026-09-20): the repository column is the default, `spawn_crewmate autonomy_ask` carries the captain's own words for one task, and `autonomyFor`/`autonomyForRecord` in `src/shared/repos.ts` is the one derivation - the ask (read by PRESENCE, so `false` is an ask), then the repo; a repo-less task, a personal-workspace task and an answer task are not held at all - no standing answer to enforce, and no merge to hold (v3.8's deliverable refusal speaks first on the last).
  The HOST enforces it, not just the prompt: `settleTaskOnce` refuses a first-mate-actor `merge-pr`/`land` on an autonomy-off task with the structured `autonomy-off` `SettleRefusal`, whose one way out is the open merge card's own merge action (a `SettleWay` carrying a `card`, not a `tool`), unless the app holds that card's Merge after its change moved on, when it offers no way and says the card waits for its crewmate, or no card is up because the captain's click already approved the merge and that approval stands, when it offers no way and says the host merges once the gates pass and the click is no override (INF-4525); a captain click (`actor: "captain"`) is never refused.
  The mint stamps `WorkShape.autonomy` as provenance the quiet way rigor is stamped, while every decision derives the effective value live; `SettleFacts.strip`, `crew_status` and the context crew lines carry it per task.
  Removal refuses while tasks are on the repo (naming them by key) and never deletes repo data.
  Setup and removal are shared with Settings; Settings → Projects can set delivery, autonomy, standing rigor and Require pull request checks (`docs/forge.md`, "A project with no checks") on each project's own page, on the same row `app_change project-settings` writes (`inf:repos:configure`) and still follows `repo_setup`/`repo_configured`/`repo_unregistered`.
  The autonomy row reads "Ask before merging" (`AUTONOMY_SWITCH_NAME`); its right-anchored switch is on and says "Asks first" when autonomy is false, and off and says "Merges on its own" when autonomy is true (`AUTONOMY_WORDS` in `src/shared/vocabulary.ts`).
  Its click writes the inverse flag; the locked personal workspace reads "Merges on its own" without a switch.
  A project's line in the Settings list says "merges on its own" when the stored flag is on and nothing when it asks first, the default (`projectRowWords` in `src/renderer/src/settings/projectsWords.ts`), and the feed uses the same words in lowercase mid-sentence.
  Settings may add, move and remove projects through `app_change`'s dispatcher.
