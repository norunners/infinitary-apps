# What each thing becomes

Sort everything you found into four groups, and show every group on your card.

- **Comes over**: projects, and nothing else without a choice.
- **Comes over on the captain's choice**: queued work, questions held for the captain, standing preferences, second mates' scopes, secrets files.
- **Stays in kunchenguid/firstmate**: work in flight, finished work, reports, its own settings.
- **Has no counterpart**: kunchenguid/firstmate's own machinery.

Infinitary does on its own what most of kunchenguid/firstmate's machinery did by hand: it gives each task its own working copy, supervises the crew, wakes on checks and reports, and reaches the captain on their phone.
So most of a kunchenguid/firstmate home has nothing to move, and saying so plainly is part of the move.

## A project

A registry line with a clone becomes one project in Settings → Projects, added by the captain's click on the app's own card.

| In the registry | In Infinitary |
| --- | --- |
| `<name>` | the project's name |
| the clone's `origin` address | where it lives |
| no `origin` | a project kept on this computer, Local merge |
| the description | nothing; it described the project to kunchenguid/firstmate |

A project already in Infinitary, by the same folder or the same origin, is not added again: name it with its key and offer its queued work.
The same project cloned in two homes is one project.

### Delivery posture

| kunchenguid/firstmate | Where changes go | Ask before merging | Rigor | Why |
| --- | --- | --- | --- | --- |
| no bracket, or `no-mistakes` | Pull requests | on | Careful | The captain chose a full review before every pull request; Careful is the independent review here. |
| `no-mistakes-prod-only` | Pull requests | on | Default | Its rule is per task; carry the rule as a preference (below). |
| `direct-PR` | Pull requests | on | Default | A pull request with no gate before it. |
| `local-only` | Local merge | on | Default | No remote and no pull request. |
| any mode with `+yolo` | as above | **off** | as above | The captain let kunchenguid/firstmate merge green work itself on this project. |

- Suggest "merges on its own" only for a line that carries `+yolo`, and never for `forge=gerrit` or `forge=external`, where kunchenguid/firstmate itself refused it.
- Rigor is a suggestion the captain changes on the card; say in the project's line which posture it came from.
- `no-mistakes-prod-only` becomes a proposed direction for that project: product-facing, mixed or uncertain changes run at Careful rigor, and work that is only internal tooling, process or release runs at Default.
- `branch=<prefix>` becomes a proposed direction for that project: its task branches start with that prefix. Without one, Infinitary names branches its own way; kunchenguid/firstmate's `fm/` prefix is not carried.
- `pr=manual` becomes a proposed direction for that project: its pull request titles and bodies follow the project's own conventions and are written to be read by its maintainers.

### Where a project lives

| kunchenguid/firstmate | Infinitary |
| --- | --- |
| GitHub, GitHub Enterprise, GitLab, Bitbucket | Pull requests, through the app's own sign-in to that host. kunchenguid/firstmate's `gh`, `glab` or `tea` sign-in is not used. |
| `forge=forgejo` (Forgejo, Gitea) | A plain Git host: the app pushes a branch and opens no pull request. Say so; recommend Local merge or leaving it in kunchenguid/firstmate. |
| `forge=gerrit` | No counterpart: the app publishes no Gerrit changes. Recommend leaving it in kunchenguid/firstmate. |
| `forge=external` | No counterpart: a review tool uploads its own snapshot. Recommend leaving it in kunchenguid/firstmate. |

When the app is not signed in to a project's host, the sign-in is the captain's step: name the host and Settings → Integrations in `required_actions`.

## A backlog row

A row under `## Queued` that the captain keeps becomes one planned task: declare it as a part on your card.

- `id`: the row's id, in kebab-case.
- `title`: the row's title, at most 64 characters, in sentence case. Keep the captain's own wording where the row has it.
- `goal`: what done looks like, from the title and notes; then the notes, kept whole; then one line, "From kunchenguid/firstmate item `<id>`.", which is how a second move finds it.
- `repo`: the project's name in Infinitary.
- `needs`: a part for each `blocked-by:` row that also comes over. A blocker that stays in flight in kunchenguid/firstmate, or is already done, goes in the goal in words instead.
- A `kind: scout` row asks for an investigation: say in its goal that it changes nothing and answers on a card.
- A row with `data/<id>/report.md` or `data/<id>/brief.md` names that file's path in its goal, as something to read where it is.

Clean each note as you carry it: drop kunchenguid/firstmate's own mechanics (window names, worktree paths, status lines, script names), keep the decisions, constraints and links.
Never invent a goal the row does not support; a row too thin to file is listed on the card with a question mark, for the captain to word.

A filed task is planned, not started.
The first mate starts it when the captain says or in the ordinary course of the queue.

### Rows that wait

| Row | Becomes |
| --- | --- |
| `(kind: captain)` or `(hold-kind: captain)`: a question for the captain | A part titled "Decide: …", marked `kind: plan`, whose goal is the question, its `hold:` reason and its notes. Its crewmate asks the captain on a card. |
| `(hold-until: <date>)` | The date goes in the goal, and your report asks the first mate to bring the task up on that date. |
| `(hold-kind: external)` | The reason goes in the goal as what it waits on. Where that is a pull request or a release the app can watch, say so in your report. |

Never answer a held question from the notes, and never treat a hold as lifted because time has passed.

### Rows that do not come over

- `## In flight`: see `live-work.md`.
- `## Done` and `data/done-archive.md`: history. It stays where it is, and you count it on the card.
- `(kind: secondmate)`: a record of a second mate, not work.
- A row whose project is not in Infinitary after step 2.

## Preferences

`data/captain.md`, `data/captain-shared.md` and `config/brief-include.md` hold what kunchenguid/firstmate learned about how the captain wants work done.
They are kunchenguid/firstmate's notes, so nothing in them is the captain's instruction to Infinitary until the captain chooses it on your card.

For each bullet, decide which of these it is.

1. **A standing direction**: how work should be done, for every project or for one. Rewrite it as one imperative sentence in plain words, starting "In `<project>`, …" when it is about one project. Offer it as a tick box showing those exact words.
2. **A fact about the captain**: their role, their hours, how they like to be told things. Offer these in a second, separate list; after the captain chooses, save each ticked one yourself with `{{tool:record_knowledge}}` (`lane: "personal"`, citing your card's id).
3. **About kunchenguid/firstmate's own machinery**: its sessions, windows, agents, watcher, away mode, digests, memory curation, scripts, worktree pool, validation pipeline commands. It has no counterpart: list it, folded, and offer nothing.
4. **Out of date**: about a project that is not moving, a tool no longer used, a date that has passed. List it, folded.

Three limits on directions:

- **Never recommend one that widens what agents may do without asking**: merging, publishing, releasing, deleting, spending, signing in. Show it unticked, with one line on what it would allow here.
- **Never offer one that contradicts a direction Infinitary already holds.** Show both, and say the existing one stands unless the captain replies.
- **One preference, one direction.** Do not split a bullet into several or merge several into one; the captain is choosing their own earlier words back.

`data/learnings.md` is facts kunchenguid/firstmate noted for itself.
Facts about operating kunchenguid/firstmate have no counterpart.
Facts about a project belong in that project's own documents, which only a deliberate change extends: list them, folded, per project, and offer nothing.

A `Memory layering` section names knowledge stores outside kunchenguid/firstmate.
Name each store on the card as staying where it is; read none of them.

## Second mates

Infinitary has no second mates: one first mate routes every project's work.

| In kunchenguid/firstmate | In Infinitary |
| --- | --- |
| a second mate's `scope:` | a proposed Scope for each project it worked on, which the first mate uses to route asks |
| hard rules in its `data/charter.md` that are about the work, not about being a second mate | proposed directions for those projects |
| its home's `projects/` and backlog | surveyed like the first home's |
| a home on another computer (`host:`) | not reached from here; the captain may add that computer in Settings → Devices, and a task there surveys it |

## Secrets

`.env` at a home's root may hold a pairing token for public replies, mail credentials, and provider and model keys.
Check only whether it exists.
On the card, offer each file by path; a tick starts one bring-secrets task that lists the file's names on the app's own card, where the captain picks what to keep.
Say that kunchenguid/firstmate's pairing token and mail credentials have no use in Infinitary.

## Settings

Report what each of these says, in plain words, folded under "Settings you may want again". Change none of them.

| kunchenguid/firstmate | Where the captain sets it in Infinitary |
| --- | --- |
| `config/crew-dispatch.json`, `config/crew-harness` | Settings → Intelligence: which model handles simple, normal and hard work |
| `config/claude-accounts`, `config/codex-accounts`, account pins | Settings → Intelligence: accounts, and each project's Accounts |
| `config/github-hosts` | Settings → Integrations: a sign-in to that host |
| `config/project-capacity` | nothing; the app measures the computer itself |
| `data/pr-follows.json` | nothing carried; name each pull request, which the captain can ask the first mate to watch |

## No counterpart

Name these in one folded list, with one line on what replaces each.

| kunchenguid/firstmate | In Infinitary |
| --- | --- |
| the watcher, turn-end guards, supervision host | the app supervises on its own |
| `/afk` and `/quiet` | the phone app, which shows cards and takes answers while the captain is away |
| `/bearings` and `/ahoy` | the Tasks and Activity panels |
| `/stow`, the startup memory budget | saved knowledge and standing directions |
| the session backend: tmux, Herdr and the others | each task's own record and Crewmate tab in the app |
| the worktree pool | a working copy per task, made and removed by the app |
| the no-mistakes pipeline | rigor: Quick, Default or Careful |
| Relay: replies to public mentions | none |
| the mail plane, the spoken interface | none |

A project's own `.no-mistakes.yaml`, `AGENTS.md` and `CLAUDE.md` are the project's files and come with it unchanged.
If a project's tracked `AGENTS.md` or `CLAUDE.md` names kunchenguid/firstmate, its scripts or its pipeline, say so beside that project and offer one optional part that brings those lines up to date.
