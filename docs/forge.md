# The forge seam: where a project lives

Git integration PR 1.1 and PR 1.2 (captain verdicts of 2026-09-24: direction C, GitHub only for now, a plain host's proposed change is sent up, the app's own GitHub sign-in with the device flow, ignore any other GitHub sign-in on the Mac).
GitHub Enterprise and GitLab share the host layer (the captain's "Shape the host layer for both" on FI3-1446).
GitLab signs in through the browser or with a key on gitlab.com or a self-hosted server, lists, finds and clones projects, delivers through merge requests whose pipelines read as checks, gives crewmates its job logs, artifacts archives and API, and lists the person's open merge requests.
This is the one home of what the seam is in the code.

## What it is

`src/core/forge/` answers every question the app asks of the place a project lives, without the rest of the core knowing which host answers:

| Call | GitHub | GitLab | Bitbucket | Plain Git host | Kept on this Mac |
|---|---|---|---|---|---|
| `changeFor(branch)` | the open pull request for the branch and its selected source project | the open merge request from the project's own branch or its selected contribution fork | the open pull request from the project's own branch or the person's selected contribution fork | the branch, if it has been sent up | never one |
| `checks(change)` | every page of the check runs (a cancelled run superseded by a later run of its workflow set aside) and commit statuses on the head; a suite past the ten pages read keeps a pending item, so it never reads green | the pipelines for the head and each one's jobs ("GitLab merge requests" below) | the build statuses on the head, up to five pages ("Bitbucket pull requests" below) | none: green with zero checks | none |
| `holdsCommit(sha)` | whether the Git database holds that exact full commit id (`git/commits`), since the commit reads `checks` uses resolve a longer id by its first 40 characters; a 404 counts only once the repository reads | whether `repository/commits` answers that exact full id, once the project reads | whether the commit read answers that exact full id, once the repository reads | absent | absent |
| `branchesAt(sha)` | the branches whose head is that version (`branches-where-head`), where a pushed or dispatched run can still start | the branches `repository/commits/:sha/refs` says hold it whose own head it is; a full page is unknown | absent | absent | absent |
| `pull(number)` | the pull request by its number, open or not, merged or not, with its readiness (`mergeable_state`: clean, conflict, behind, blocked by the branch's rules, computing, draft) and, when not clean, its review (GraphQL `reviewDecision`, `reviewRequests` and the latest reviews) | the merge request by its number, with its readiness from `detailed_merge_status` and, when not clean, its review (that status with the reviewers and approvals) | the pull request by its number, with its readiness from Bitbucket's mergeability checks and, when blocked, its review (the participants); on Data Center, the reviewers behind a veto | absent | absent |
| `putIn(change, headSha, way)` | merge the way the project allows, read just before (`way`), only at the checked head, taken only when GitHub answers `merged` | merge with or without squash as the project allows, read just before (`way`), only at the checked head (`sha`), taken only when GitLab reads it merged | merge by a strategy the destination branch allows, read just before (`way`): a squash, a rebase merge or a merge commit, after reading the branch still at the checked head, since the merge takes no version; the answer names the version merged, and a branch with Bitbucket's merge queue answers queued | fast-forward the branch work goes into onto the checked head and send it up, never forced | not through the seam: the local land (`WorkspaceService.landTaskWork`) through the local-only posture |
| `close(change)` | close without merging | close without merging | decline it | take the sent-up branch back | nothing to close |
| `openChange` | open a pull request onto the branch work goes into, unless the call names another base | open a merge request onto that branch, unless the call names another base | open a pull request onto that branch, unless the call names another base | send the branch up | refused as `unsupported` |
| `label(change)` / `url(change)` | `#N` and its page | `!N` and its page | `#N` and its page | the branch, no page | the branch, no page |
| `listProjects()` | the person's repositories, newest first, every page up to 1,000 (`listProjectsPaged` also says whether that was all; `findProject` reads one exact owner/name) | the person's projects, newest first, up to 1,000 (`findProject` reads one exact nested path) | every workspace's repositories, newest first, under ten pages (`findProject` reads one exact workspace/name) | none | none |
| `hasChecks` | yes: the app watches them (below) | yes | yes | no: nothing is watched, and the crewmate is told so | no |
| `workflows` | read-only Actions runs, jobs, logs and artifact downloads, whole or in parts | read-only pipelines, jobs, logs and artifacts archives | read-only pipelines, their steps and a step's log; no artifact download | unsupported | unsupported |
| `api` | the gateway's raw REST call under GitHub's policy | the gateway's raw REST call under GitLab's policy | the gateway's raw REST call under Bitbucket's policy | unsupported | unsupported |

A `Forge` is per repository.
`createForgeResolver` in `src/core/forge/index.ts` picks it from the repository's `host`, which the registry stamps from its `origin` through `forgeOf` (`src/shared/forge.ts`) at insert and migration 40 backfilled for older rows (logged in `forge_backfill`).
The composition root binds an implementation per kind (`ForgeBindings`); a kind with none is a plain host.
GitHub, GitLab and Bitbucket are bound; they are the kinds with change requests (`hasChangeRequests`, `src/shared/forge.ts`), which the merge path, the kept merge approval and the settle words read instead of naming GitHub.
Bitbucket is Bitbucket Cloud at bitbucket.org ("Bitbucket sign-in and projects" and "Bitbucket pull requests" below), and Bitbucket Data Center 8.19 or newer at any other address ("Bitbucket Data Center" below).

## Commit identity on a connection

Under Settings → Integrations, each signed-in GitHub, GitHub Enterprise, GitLab or Bitbucket row, in its computer's group, has a **Commits as** row under it: the name and email new task commits through that sign-in carry on that computer, or Git's settings there, and a small **Change** that opens the form under it with the focus on Name (`CommitsAs.tsx`).
Save, Cancel or Escape gives the focus back to Change.
**Use Git’s settings** preserves the working copy’s current identity behavior; a project without a remote also keeps that behavior.
Saving a name and email there sets both author and committer for new commits in fresh crewmate sessions on that connection, without writing repository or global Git settings.
The session uses the host on its branch’s saved remote, even when the project folder’s origin changes.
An unreadable explicit identity stops session startup instead of substituting another name; replace it or explicitly choose Git’s settings in the connection.
Signing out or switching accounts on the same host removes the saved identity; renewing or signing in again to the same verified account keeps it, but a new sign-in invalidates outstanding editor saves.
The choice changes neither authentication nor existing commits, running shells, batch credit or merge commits made by the host.

## The working branch

Settings → Projects' Working branch names the branch new work starts from, is brought up to date with, and is offered onto.
The project's folder is brought up to date on that branch after a merge.
A paired computer that does not list `working-branch-prepare` is asked to update before new work in that project starts there.
Empty keeps the host's default branch: a task starts from it, a pull request with no named base targets it, the commit range is measured from it, and a batch combines onto it.
A name that is not a branch where the project lives refuses the save, on origin or, for a project kept on this computer, in its folder, and refuses the start.
A red check's evidence and a baseline wait's wake read that check's runs on the working branch.
Nothing falls back to the default branch.
A failed fetch of a branch this machine has already seen uses that last-seen commit and says so.
A pull request whose call names another base stays a stacked change, and a batch carries it only once that base is already in.
`github_write` refuses moving or deleting the working branch with the same refusal as the default branch.
The crew prompt names the working branch in the rebase sentence and the no-shell-merge rule while it is set, and names the default branch while it is not.
Fork-contribution routing and the record that a project runs no checks are unchanged.
An independent review measures the change from where it meets the working branch: its changed-file list, counted lines and change reading, on this Mac and on a paired computer, and the reviewer's own diff.
A repository's own `.infinitary/settings.json` can set the working branch instead, and then wins over the project's own setting (`docs/project-files.md`, "Settings").
Rules and settings from a repository's own `.infinitary` files are still read from the default branch (`docs/project-files.md`).

## A task's own branch

The first mate's `create_task`, `spawn_crewmate` and `update_task`, before the start, take `into`: the branch one task starts from and its change goes into, kept with the task's other asks.
The call refuses, in words naming why, a branch that is not where the project lives (on origin, or in the folder of a project kept on this computer), one under `infinitary-batch/`, the task's own branch, a task with no project, and any task on the personal workspace; a refused call files and changes nothing.
A branch that is already the project's own keeps nothing, so the task follows its project.
Without a checker wired to the tool, `into` is refused rather than kept unchecked, and an unstarted task naming one cannot move to another repository or project until `into` is cleared, nor set `into` in the same update as such a move, since `into` is checked only in the repository the task is in; started work that names one keeps its repository.
`branch_from` still sets only where the work starts.

One resolver answers every reader (`branchWorkGoesInto` and `taskWorkBranch` in `src/shared/workingBranch.ts`): the task's `into`, else the project's working branch, else the host's default branch.
The start, the brief and the crew prompt's rebase and no-push sentences, the pull request's target, the commit range, the red-check evidence and the write guard all read it.
The review's changed files, counted lines and change reading, the pre-change effect check and whether a named commit is on the main line measure from it through `WorkspaceService.taskReviewBase` and the task's id.
The brief names the task's own pull request only where its delivery opens one where the project lives.
Every change's commit range runs from its merge base with the branch it goes onto, an explicit or stacked `open_change` base included.
An `open_change` or `show_merge_card` that names no base, for a branch whose pull request is already open, measures from that pull request's own base, as its merge does (`ChangePublication.openRequestBase`).
The host finds that pull request by the branch alone and answers one when several are open from it, so while the pull request the task names for the branch (its current change or its published story's) is another one still open, the call stops and writes nothing.
A change going into a branch other than the project's working branch opens its own pull request onto it and merges alone at the captain's click, on a batched project too; a batch never carries it.
`github_write` refuses moving or deleting the branch an open task of that project goes into, as it refuses the working branch.
The task's details, the merge card's fact strip and the phone's task page name the branch while it is not the project's own.

## A rebuild on a new branch

A task's own branch is the record's `branch`, and every reader of the task's change follows it: `ChangeContext.locate` and so every check reading, the check watch, the task's change record and row, the merge card, the batch a change joins from its pushed branch, and the independent review's brief (`Reviews.reviewFacts`).
A builder that rebuilds the work on a new branch of its own, such as one made from the branch work goes into, declares it with `check_change` `rebuild` (`branch`, `evidence`), on its own (`declareRebuild`, `src/core/orchestrator/changeRebuild.ts`).
The branch it names must be the one its working copy has checked out, read where the task runs (`checkedOutBranch`, `src/core/orchestrator/changePublication.ts`); on a computer that runs work, the checkout that computer reports.

The repository keeps its own record of which branch is the task's: the branch's mark and the task's own remote (docs/architecture.md, "A task's branch").
So the move first moves those where the working copy lives (`adoptTaskBranch`, `src/core/workspace/adoptTaskBranch.ts`): the new branch takes the mark and the task's remote, with the old remote's addresses, and the old branch loses both.
On this Mac that is the project's own folder; on a computer that runs work it is the order `inf:working-copy:adopt-branch`, which the home sends only to a computer that lists `working-copy-adopt-branch` and refuses in words for one that does not or is out of reach.
Every step that names the task's branch by its mark there then acts on the new one: a turn's branch brought home, a story's version, a move to another computer, a remade working copy and a close.
`TaskDeliveries.moveOwnBranch` then makes it the task's `branch` in one write: every fact a reading took of the old branch goes (its head, checks, label, page and base), a story saved for the old branch keeps that branch's name, and `formerBranches` keeps the old branch and its tip, as the project holds it or else as the last reading saw it.
The answer and the task's timeline say so, and the answer carries a fresh reading of the new branch.
A task whose work merges locally (local-only delivery) declares a rebuild the same way, read in the project's folder alone with no forge or sign-in: its answer carries no reading, since such work has no checks, and says to prepare its story for the new branch, which its merge card and local merge then follow.
No branch is pushed, renamed or deleted: the old branch stays where the project lives and, unmarked, as an ordinary branch in the working copy's repository, which no close or cleanup of the task's deletes.

The declaration is refused in words, moving nothing, for a branch that is not checked out, the task's own branch, a name git refuses or one under `infinitary-batch/`, a branch the host keeps tasks from writing to (the host's default branch, the project's working branch and the branch the task or any other open task of the project goes into; for work that merges locally, the branch its local merge lands in and the default branch git names in the project's folder stand in for the host's), another task's saved branch, while another pull request is the task's current change, while the task's own pull request is open (push the rebuilt work to its branch instead; one closed without merging refuses nothing), while the captain's merge approval or a Careful approval stands, and when the working copy's repository could not take the new branch, naming why.
Every read the declaration waits on comes before its checks, and its checks run again after the repository's record moved, with nothing in between them and the write.
A check that refuses then, or a move that failed partway, puts the repository's record back on the old branch while the new one stays checked out (`adoptTaskBranch` with `restore`, which acts only where the new branch took the task's mark); an undo that fails is named in the refusal in place of "Nothing moved".
Each order carries its own id, so the same move asked again, after an undo or a move back, reaches the computer again.
A push alone moves nothing: the host cannot tell a branch the builder made from a person's branch it checked out to deliver ("A requested merge" below).
So the crewmate's own reading of its change, when its working copy has another branch checked out, ends with a line naming both and the declaration; and in a project that merges in batches of the person's own, `open_change` and `show_merge_card` refuse to publish any branch other than the task's own, checked out or named with `open_change` `branch`, saying to declare the rebuild, since it would open a pull request that merges alone (`BATCH_OPEN_WORDS.undeclared`, "Batches of your own").
Work that merges locally lands only the task's own branch (`landTaskWork`), so with another branch checked out its reading's line, `prepare_change`, `show_merge_card`, `emit_card` with its story and the local merge itself each refuse, naming both branches and the declaration, and save, show and merge nothing (`LOCAL_BRANCH_WORDS`, `src/core/orchestrator/changePublication.ts`).
Evidence: `changeRebuild.test.ts` (the move and its reading, the repository's mark and task remote moved in a real folder with the old branch kept, the story and batch from the new branch, a closed own pull request, an undeclared branch's publication, and the refusals for a branch not checked out, the default, working and another task's branch, another task's saved branch, an open own pull request, a standing and a Careful approval, an approval recorded during the move and a move whose answer failed, each putting the mark and task remote back in a real folder, an undo that failed, and a repository that could not take the branch), `changeRebuild.review.git.test.ts` (the review names the new branch, through the supervisor on real git), `placedRebuild.test.ts` (a task on a computer that runs work, through the real home and computer: the mark moved there, moved back and moved again, the new branch brought home and opened, and the old branch kept there after the close) and `changeRebuild.local.git.test.ts` (work that merges locally, through the crewmate's tools on real git: each refusal naming both branches, the move, the story and merge card on the new branch and the click that lands it, the branch its local merge lands in refused, and a merge card with no story naming the task's branch, with no forge read).

## Contributing through an owned fork

On GitHub, GitLab, Bitbucket Cloud and Bitbucket Data Center, `ProjectContributions` reads the sign-in's project access and the host's fork relationship through `Forge.contributions` for pull-request delivery, never to prepare a local-only change.
The project retains a successful direct-project inspection so later publications do not repeat account and project discovery.
GitLab resolves absent or lower listed roles through effective membership, including inherited and shared-group membership; a membership 404 confirms a non-member, while other read failures remain failures.
Bitbucket reads the person's effective permission on the repository (`/user/workspaces/<workspace>/permissions/repositories`): `admin` or `write` may push, `admin` owns it, and a workspace that lists none, or refuses the read, means no access (`providers/bitbucket/contributions.ts`).
Bitbucket names a repository by a UUID, never a number, so its project identity's number is the UUID's first 52 bits (`bitbucketRepositoryNumber`).
Bitbucket Data Center reads whether the server lists the repository among those the person may write to (`/rest/api/latest/repos?permission=REPO_WRITE`), and a fork's owner among those they administer (`REPO_ADMIN`); a list longer than ten pages reads as not known (`providers/bitbucket/dataCenterContributions.ts`).
Its fork is a repository forked from the project in the person's own project, found by that personal project's owner, since its key `~<user slug>` differs from `~<name>` for a name such as `jane@example.com`; a new fork goes there (`POST` to the repository with no project named).
Its project identity names the repository by its HTTPS clone address, `scm/<key>/<slug>`, so only a project read over HTTPS is offered a fork.
Its fork is a repository whose parent is the project, in a workspace the person administers (`/forks?role=admin`); a new fork goes to the person's own workspace, or the only one they administer, and with several to choose from nothing is sent and the refusal asks the person to make the fork on Bitbucket.
A project the sign-in cannot push to uses an existing verified owned fork, or asks on an app-authored project-change card before creating one.
Until that card is answered, every start and publication in the project waits, and each one reads the sign-in's push access again: once the sign-in can push, the saved route is cleared, the card is taken down and the project's tasks go on as ordinary pull requests.
Not now on that card moves the change tasks it holds, those with no branch or working copy yet, to local-only delivery, so they start and end as local branches; the route stays, and a later task asks again.
The project keeps the confirmed fork and reuses it; its route stores host project identities, not credentials.
A create request is marked attempted before sending, so a lost response is reconciled by reading for the fork and is never automatically repeated.
A definite refusal clears that attempt and permits another explicit consent-button attempt.
A fork that the person adds as a project asks once whether changes should contribute to its original project or stay in the fork.
Not now on that question does the same as on the fork card: the change tasks it holds move to local-only delivery, and a later task asks again.
Settings → Projects exposes that choice as Target project, with Original project and My fork.
The first destination choice works for an imported project with prepared working copies; those tasks keep their previous push and publication targets.
A later destination change waits until the project's current code working copies finish.
Equivalent origins retain their existing Git transport, while Settings address changes and project removal clear only contribution-managed push addresses.

Contributing fetches the original project's default branch and pushes task branches through the fork using a task-owned native Git remote.
It never updates the fork's own default branch, so a stale fork does not determine a task's base.
Target writes serialize, and a new task waits for an in-flight target choice before reading its route.
A task with a prepared branch keeps its selected route, publication origin and credential-free preferred push transport on its delivery record.
A project's route first read after its tasks already hold working copies, such as when the read at add failed, is recorded on those tasks as the route itself: the contribution and the fork's push address, never the original's alone.
A task saved earlier with the original's address and no contribution takes the project's saved upstream route when it next prepares, unless it already opened its pull request.
Each app-owned task branch uses its own named remote for default fetch and push, without enabling worktree-specific configuration or pinning person-owned linked copies.
Copies of private Git route values keep native configuration owner-only, never putting credentials in process arguments or task delivery metadata.
Task retirement removes that remote and its tracking refs; a newly acquired pooled copy receives its new task's route.
A temporary folder-level fork override retains the person's original push settings privately in native Git configuration and restores them when the override ends.
Work-computer tasks with a separate push address use independent named remotes rather than changing the shared clone; ordinary tasks retain their existing origin and dispatch behavior.
Preparation and moves carry the prepared fetch and push addresses together, including moves back home and replay of a received pack.
A computer that runs the task receives the separate push address only after it advertises `fork-contributions`; an older computer must be updated before preparation or moving work.
GitHub opens the upstream pull request with the fork's owner and repository as its head.
GitLab opens the merge request in the source fork with the upstream target project id.
Bitbucket opens the pull request on the original repository with the fork as its source repository (`source.repository.full_name`), and reads a fork's commits in the fork.
GitHub and Bitbucket compare a fork's owner and name without case (`contributionOriginMatches`, the kind's `foldsNames`).
Branch-head and open-change reads retain that source identity rather than confusing an identically named upstream branch.

The contributor's published story is a note without merge actions, not a merge offer.
Card bindings explicitly advertise support for contribution notes; the home still checks each task's saved route.
The host refuses both direct and reviewed merges on that contribution.
The existing change watcher keeps reading the upstream request, records its open, merged or closed state, and steers the crewmate when the host reports new activity; while a runbook asks for the comment wake and the crewmate's conversation holds that guidance, only a change of state steers it, and new comments reach it as that wake ("Comments on a pull request").
The crewmate reads maintainer comments through the existing host reads and pushes requested fixes to the same fork branch.
Its waiting state says Waiting for the maintainers, and its story note's existing status line follows the confirmed external outcome.
While a check still runs on its version it counts as working; once only the maintainers can move it, its posture is idle and the task rests at Working's end under waiting on others, out of the Working count.
A confirmed external merge can close a completed contribution whose saved-story note named that exact request and head, without sending another merge.
Checks that require upstream write access are named as not run in the story; the contributor does not attempt to start the maintainers' checks or queue.

A contribution destination may declare `media: card-only` before publication.
That is the explicit text-story fallback when fork-upload visibility has not been established: the upstream description receives text, and the inspected pictures stay on the card.
It is not recovery from a failed or uncertain native upload, and ordinary story uploads retain their existing destination, permission and send-once checks.
`githubStoryDestination` and `gitlabStoryDestination` separate reading the upstream description's identity from requesting upload permission; only the contribution's text route uses the description reading.
The provider tests, `projectContributions.test.ts`, and the `fork-contribution.spec.ts` journey own these boundaries.

## The kinds

- `github`: `providers/github/githubForge.ts` (its signed workflow downloads in `downloads.ts`, release-file uploads in `releaseUploads.ts`, failure reading in `failures.ts`), GitHub's REST API with the app's own GitHub sign-in as a bearer token (git integration PR 1.2; below), on github.com and on each GitHub Enterprise host at that host's own API (`githubApiBaseFor`).
  `INFINITARY_GITHUB_API_URL` (github.com) and `INFINITARY_GITHUB_ENTERPRISE_API_URL` (every enterprise host) are honoured only in an unpackaged app.
  The home's forge wiring (`src/core/forge/homeForges.ts`) binds every GitHub project to it; no other program's GitHub sign-in is ever read, and the app no longer runs any GitHub tool of the Mac's.
- `gitlab`: `providers/gitlab/gitlabForge.ts`, GitLab's REST API (`/api/v4`) with the app’s own sign-in, on gitlab.com and on each self-hosted server ("GitLab merge requests" below).
- `bitbucket`: `providers/bitbucket/bitbucketForge.ts`, Bitbucket Cloud's REST API (`/2.0`) with the app's own API token sign-in, at bitbucket.org ("Bitbucket pull requests" below); at any other address, `providers/bitbucket/dataCenterForge.ts`, a Bitbucket Data Center server's REST API (`/rest/api/latest`) with the person's HTTP access token ("Bitbucket Data Center" below).
- `git`: `providers/plainGit.ts`, git against the repository's own `origin` with prompts off.
- `none`: `providers/noHost.ts`.
  There is nowhere to send a change.

### What each kind of host owns

Code outside a provider's own folder never compares a kind to GitLab.
It reads a fact from the shared table in `src/shared/forgeKinds.ts`, which holds one row for each kind whose changes are numbered requests: GitHub, GitLab and Bitbucket.
A row names the kind's public host, its word for a change and its handle, the `#N` or `!N` before a number, its change and compare pages and how the compare page names its two branches (`compareRange`), whether owner and name ignore case, a draft's title marker, whether a description runs quick actions, whether a refused fetch waits only on a known host, its key page and sample address, its server integration and whether it takes batches.
A fact only one part of the core uses, such as a REST path the gateway or the write guard reads, sits in that file as a record keyed by kind, so a missing kind fails the typecheck there.
A new kind of host is a new row and a new entry in each of those records, never another comparison to GitLab in shared code.
Every kind the app signs in to is one of those rows (`SIGN_IN_HOSTS`), which also names the account its key page belongs to and the scopes its key form names where that page cannot tick them (Bitbucket's).
Some shared code still tests whether a kind is GitHub for a GitHub-only behavior, such as a story's attachment forms, merging past branch rules, the gateway's sent comments and workflow dispatches, and a placed copy's sign-in words; a new kind reads those as not GitHub until that fact moves into the table or a record.

## The app's own sign-in (PR 1.2)

The owner's verdicts: an OAuth App with the device flow; ignore any GitHub sign-in already on the Mac; and nothing ever makes a host look required.
The OAuth App is Infinitary, owned by the infinitary-labs organization, with `https://getinfinitary.com/` as its homepage; renaming it and moving it there kept its client id, which every released version sends (INF-875).
GitHub, each GitLab host and each GitHub Enterprise host are shown in Settings -> Integrations (`docs/integrations.md`); Projects keeps the pointer and other computers' own GitHub sign-ins.

- **The flow** (`providers/github/oauth.ts`): `POST /login/device/code` with the registered client id `GITHUB_OAUTH_CLIENT_ID` (public; there is no secret) and the scopes `repo workflow read:org`, then `POST /login/oauth/access_token` every `interval` seconds - `authorization_pending` waits, `slow_down` adds five seconds (or takes GitHub's new interval), `expired_token` ends as "The code expired." with a fresh code on request, `access_denied` ends quietly.
  The Settings aside shows the current code with a keyboard-accessible "Copy code" button; a polite live status confirms clipboard success or honestly reports failure, resetting for each code/sign-in attempt.
  Only our renderer has the write-only clipboard permission; clipboard reads and foreign documents remain denied.
  Copying never changes the sign-in flow, and "Open GitHub" still hands the page to the system browser.
  The aside also shows the full address the code is entered at, with "Copy address"; when the system opener fails (Linux under WSL with xdg-utils older than 1.2 and no Linux browser, #1354), the code step shows the no-browser alert above that address, so the person opens it in any browser, Windows' included, and the app's polling finishes the sign-in.
  `INFINITARY_GITHUB_OAUTH_URL` points the flow at a stub in dev and e2e only.
- **The store** (`signIns.ts`, `ForgeSignInStore`): `userData/forges/<host>/sign-in.json`, a 0700 directory and a 0600 one-line file `{ token, scopes, login, createdAt }` - plus `refreshToken`, `expiresAt` and `refreshExpiresAt` for a short-lived sign-in (below) - one per host.
  The file also keeps `generation`, new with each sign-in saved, and `attributionGeneration`, which a sign-in again to the same verified account carries over from the one before; a file without them reads as `legacy:<createdAt>`.
  An optional private `commit-identity.json` beside it binds the explicit name and email to the connection’s attribution generation.
  It is a sibling of the account vault, never a `PROVIDER_CATALOG` row and never visible to routing.
  Signing out deletes the directory; an OAuth App with no secret cannot revoke from the app, so the person revokes on GitHub's own page (github.com/settings/applications).
  Observe's redaction covers every GitHub sign-in shape (`gho_`, `ghu_`, `ghs_`, `ghr_`, `ghp_`, `github_pat_`), and the sign-in never rides an environment variable, an argument, a log line, a timeline event, a card, or anything the window reads.
- **Health** (`ForgeSignIns`, the five rules of `src/core/accounts/credentialHealth.ts`) on the supervisor's 60s tick and once at boot: `GET /user` 200 is `ok` and refreshes the login; a 401 is `needs_reauth` only on proof - a sign-in with no refresh token, a renewal GitHub refused, or a 401 that survived a real renewal (the account credentials' rule, `docs/quota.md`); a 401 whose renewal could not reach GitHub is `unavailable`; a 403 on a spent allowance, a 5xx and no network are `unavailable`, retried, never a sign-out; an unreadable store is `unknown`.
  A forge request GitHub refuses with 401 asks for a health read at once (`onSignInRejected`) rather than trusting one refusal.
  With nothing signed in nothing is read.
  Every change of health, every completed sign-in and every sign-out is one dated line in `userData/forges/health.log` (0600, beside the hosts' folders so it outlives a sign-out, newest 64 KiB kept) and on the console: `<ISO time> github.com sign-in ok -> needs_reauth (answered 401)` - the states and GitHub's HTTP status, or why it could not be asked, never the sign-in.
  Once anyone has signed in here, the app's start and quit add one line each - `app start: signed in since <createdAt>` / `app quit: ..., last read ok` or `not signed in` - so a sign-in that dies while the app is closed is bracketed by the quit that last saw it and the start after.
  A packaged app's console reaches no file, and the owner's first real sign-in (revoked on GitHub while the app was closed, 2026-09-24/25) left no local trace of when GitHub began refusing it; the log is that trace, and the `signed in` lines count the sign-ins this install made.
  The view rides `inf:forges` (read `inf:forges:list`; `inf:forges:sign-in|cancel|sign-out`).
- **Short-lived sign-ins** (the owner's first real sign-in, 2026-09-24/25): GitHub gives every OAuth App registered since its 2026-08-14 change eight-hour sign-ins by default, in the device flow too (changelog "Multiple redirect URIs and token refresh for OAuth apps"; docs "Authorizing OAuth apps" -> expiring access tokens).
  The answer then carries `expires_in`, a `refresh_token` (six months without use) and `refresh_token_expires_in`.
  The app once kept only the access token, so the owner's sign-in died eight hours in, while the app was closed, with no revoke in the captain's security log.
  Now `pollForToken` keeps all three, and `ForgeSignIns` renews with `refreshSignIn` (`POST /login/oauth/access_token`, `grant_type=refresh_token` and the client id; a device-flow sign-in needs no secret): ahead of the end by `RENEW_LEAD_MS` (10 minutes) on the tick and before handing a forge request its sign-in, at the first read after a start when it ran out while the app was closed, and once when GitHub answers 401.
  A refresh token works once and retires the access token it came with, so renewals run one at a time per host, and a renewal never writes over a sign-out or a new sign-in made while GitHub answered.
  A refused refresh token is dropped from the file.
  A renewal fires `onRenewed`, which takes down a card a git refusal raised, dispatches the work held behind `forge-sign-in:<host>`, retries any waiting failed project-setup clone for that host once, and wakes the first mate once if a first-mate sign-in card is waiting on that host with no resumed setup.
  The health log dates each renewal (`sign-in renewed, short-lived until <ISO>`) and each refusal.
  A sign-in GitHub issues without a refresh token behaves as before.
- **The one host card**: `card-forge-<host>`, "Sign in to GitHub again", raised only on `needs_reauth`, naming how many proposed changes wait on it; its one action is `open projects` with `signIn`, which lands on Settings -> Integrations, where the host sign-ins live, with the code already on screen (`openedSection`, `docs/integrations.md`).
  It takes itself down when GitHub answers again.
  A fresh or re-authenticated sign-in (`none -> ok` or `needs_reauth -> ok`) writes one localized feed line ("Signed in to GitHub.") so Activity records completion rather than ending on "sign-in started", while startup checks (`unknown -> ok`) and network recoveries (`unavailable -> ok`) stay quiet; an unreachable host is one feed line ("Could not reach GitHub - trying again."), written only while a project lives on that host, so a sign-in no project uses writes none (`src/core/forge/healthNote.ts`); a 403 on opening a change is one feed line asking for write access.
  No card for either.
- **Not signed in, as a refusal with ways** (`signInRefusal.ts`): `locate_project` (when nothing was found on this Mac), the setup card's answer to the first mate (a clone the captain's Add project could not make from a host whose sign-in the app lacks, through the shared action dispatcher; `docs/fleet.md` "Asking the first mate to add a project") and a settle's put-in answer "Not signed in to GitHub (github.com)" with two typed ways: an `open` effect `{ target: "projects", signIn: "github.com" }` ("Sign in to GitHub") and `app_change project-settings` with `changes.delivery: local-only` ("Keep it on this computer", where there is a project to keep).
  The shared dispatcher carries the clone's typed refusal in `SignInRequiredError`; `app_change` renders its ways for the first mate, while Settings keeps its tab-specific sign-in sentence.
  A clone offers only the sign-in way because no project exists yet.
  Other clone failures keep their original error.
  The first mate turns them into one decision card under one prompt rule (contract v4.8); the host raises no card of its own for it.
  When a setup card's clone fails with `SignInRequiredError`, `ProjectSetups` keeps the offer with the captain's chosen settings and `work` in memory and, when that host's sign-in reaches `ok` or renews, drops any entry already added another way and retries the rest at most once, waking the first mate with the follow-up `project-setup` outcome; declining or superseding the offer clears the waiting entry.
  When a first-mate card's `open` effect with `signIn` targets a forge host and that host's sign-in reaches `ok` or renews with no waiting project setup resumed, `CardActions` wakes the first mate once with a typed `forge-sign-in` wake naming the card and host.
  A crewmate's `open_change` and `check_change` answer the same fact as its blocker to report - it never signs in.
  The crewmate is told that once, in its prompt (`tests/crewmate-fixed-context.test.ts`); the tools do not repeat it.
- **Git that never prompts** (`src/core/hostEnv.ts`): every child the core starts - host git, a crewmate's shell, Claude's client - carries `GIT_TERMINAL_PROMPT=0`, `GIT_ASKPASS` naming the shipped helper `resources/git-askpass` (extraResources, executable, outside the archive; the release contract and `scripts/verify-app.sh` pin it) and `INFINITARY_GIT_SIGNIN_DIR`.
  The helper answers the stored sign-in for an `https://` host with a sign-in here, with the user name its file names (`gitUser`) or `x-access-token`, and nothing for any other.
  `GIT_CONFIG_PARAMETERS` empties the credential helpers for each host git answers with the app's sign-in alone (`ForgeSignIns.gitHosts`), read at each spawn: on this Mac `https://github.com`, `https://gitlab.com`, `https://bitbucket.org` and each host on the person's own server with a sign-in here, and on a computer that runs work github.com and each other host only once it holds a sign-in for it ("Hosts on the person's own server, there") - so neither the keychain's helper nor another program's sign-in ever answers for them under the app, while a plain host keeps the person's own helpers - and an SSH origin is the person's own agent, untouched.
  The username `x-access-token` is the plan's choice; the helper's answer is proven against a local HTTPS host (`hostEnv.gitSignIn.test.ts`), and it is NOT yet verified against a private repository on github.com with a real sign-in (the plan's open item; no real sign-in exists on the machines that built this).
- **Dispatch-time sign-in refusal** (`src/core/workspace/forgeAuth.ts`): before a task starts, a failed `origin` fetch on an HTTPS remote of a host the app signs in to - github.com, or a known host on the person's own server - is held only when Git reports the askpass username prompt could not be answered or explicitly reports authentication failure (`ForgeAuthRequiredError`, carrying the host and its name).
  The worktree is not created and the task returns to the queue behind `forge-sign-in:<host>`; a host card opens Integrations with that host's sign-in started.
  When the host's existing sign-in reports `ok`, the gate is cleared and the task is dispatched again, re-fetching its base.
  DNS, connection, SSH, other-host and unstructured text failures continue through the ordinary stale-ref fallback; they never trigger GitHub sign-in.
- **The crewmate's pair** (`src/core/pi/forgeTools.ts`): `open_change` offers the pushed branch, on the task's own project or another project the app manages (`repository`, a project it does not manage refused; "A change in another project" below) and onto the branch it names (`base`; the default branch otherwise); `check_change` names the task's change (`change`) and reads raw check and mergeability facts and records evidence-backed declarations without deciding readiness or repair settlement.
  A base other than the default branch is a stacked change's; the app retargets nothing when that branch merges, and the host's own behavior decides where the change then points, which each reading records (`TaskDelivery.prBase`).
  Existing diagnosis, repair and rerun fields remain readable; conflictRepair and captainGuidance retain the captain's approval boundary.
  Handed to every crewmate whose task ships a change, never on the personal workspace or an answer task.
- **The personal panels' read**: `forge.changes` (`inf:forges:changes`) - the captain's open pull requests on every GitHub, GitLab and Bitbucket host the captain signed in to, newest first across them, each with its checks and the host's own name for it (`label`: `#12`, `!4`).
  GitHub's come from one GraphQL request per host with each one's check rollup (`providers/github/changes.ts`); GitLab's from `GET /merge_requests?scope=created_by_me&state=opened`, 20 at most, then each merge request's own read for its head pipeline, five at a time (`providers/gitlab/changes.ts`): a passed or skipped pipeline is passed, a failed or cancelled one failed, any other pending, and none is none.
  Bitbucket Data Center's come from the server's dashboard (`GET /rest/api/latest/dashboard/pull-requests?state=OPEN&role=AUTHOR`), 20 at most, then the build statuses on each one's head, five at a time (`providers/bitbucket/dataCenterChanges.ts`): any failed or cancelled status is failed, all successful is passed, any other pending, and none is none.
  A host that cannot be read makes the read unreachable this time, never a guessed row; a GitLab 401 counts as a sign-in only once GitLab no longer answers for the key.
  The `github-prs` authoring skill teaches it; no panel shells out for it.
  `tests/gitlabStub.test.ts` reads GitLab's rows on both kinds of host, and `tests/e2e/ui-kit-panel.spec.ts` shows a GitLab merge request as `!1` beside GitHub's pull requests in the panel that skill teaches.
- **Where it shows**: all this computer's host sign-ins in Settings -> Integrations (`src/renderer/src/settings/IntegrationsTab.tsx`; design skill `components/integrations/IntegrationRow`), one row per host.
  Each other computer's own GitHub, GitHub Enterprise and GitLab sign-ins are rows there too ("A computer's own sign-in" below), and Projects holds no sign-in; with no integrations and no such row, the tab shows its quiet line and connect chips.
  The first launch never shows it.

## Hosts on your own server

GitHub Enterprise - GitHub Enterprise Server, or GitHub Enterprise Cloud on its own `<name>.ghe.com` - is GitHub on the person's own server.
The app's OAuth App lives on github.com alone and does not exist there, so such a host signs in with a key the person makes on it, the way a custom API connection takes a key (FI3-1446 mapped the GitHub assumptions this layer removes).

- **Which hosts it knows** (`KnownForgeHost`, `src/shared/forge.ts`): a host and the kind it runs.
  `forgeOf(origin, known)` reads a public host by its name, a `<name>.ghe.com` host as GitHub by its name alone, and any other host as the kind `known` names, else a plain Git host.
  `ForgeSignIns.knownHosts()` is every host with a key sign-in on file (its file names its kind) and every host the person's projects are stamped with, for a kind the app offers a sign-in to.
  Nothing is guessed from a host's name beyond `.ghe.com`, and nothing asks a host what it runs: a GitHub Enterprise Server is known once the person signs in to it.
  An ssh address's host may be an alias of the person's SSH config, read as the host it names ("An SSH host alias" below).
- **Its projects** (`RepoRegistry`): a new project on a known host is stamped that kind at setup, and `stampKnownHosts` stamps the ones already there - at a key sign-in, and at each start (a `.ghe.com` project an earlier run stamped a plain host, or an unstamped row).
  Nothing is stamped back: after a sign-out the host stays GitHub, as a github.com project does, and asks for its sign-in the same way.
- **The kinds of server** (`ForgeServer`, `forgeSignInServers` in `src/core/forge/index.ts`): what it is called ("GitHub Enterprise"), the user name git gives it (`x-access-token`), and one host's sign-in check (`createGitHubServer`, `providers/github/oauth.ts`: `GET /user` at the host's API).
  The view lists them as `servers`, one chip each.
- **The key sign-in** (`ForgeSignIns.signInWithKey`, `inf:forges:sign-in-key`): Settings hands the kind, the address as typed (the host's name, a page on it, or a project's address there; `hostOfAddress`) and the key to the core once.
  The core refuses what it can tell alone - no host, github.com (which signs in with its own button), another public host, a kind it does not offer, a key that is not letters, digits, `_`, `-` and `.` - then asks the host who the key is and keeps only a key it answers for.
  A 401 or 403 is `refused`, no answer or a 5xx is `unreachable`, anything else is `not-server`; the answer names the problem and the host, and Settings says it in `forgeKeyProblemText`'s words.
  The key is kept in the same 0600 file with `kind` and `gitUser`; the health log dates it (`signed in with a key, answered 200`) and never holds it, and nothing the window reads carries it.
- **Its health and cards**: the same five rules on the same tick, with nothing to renew, so the host's 401 is `needs_reauth` at once and raises `card-forge-<host>`, "Sign in to github.example.com again", whose open effect lands on the key form for that host.
- **Its name**: the host's own address ("github.example.com") everywhere a host is named (`forgePlace`; `serverHostName` falls back to "GitHub Enterprise" for an address too long for a row).
  The first mate's `lives` fact reads `github (signed in as mona)` for it like github.com's.
- **Its API** (`githubApiBaseFor`): `api.<name>.ghe.com` for GitHub Enterprise Cloud, `https://<host>/api/v3` (GraphQL at `/api/graphql`, `githubGraphqlUrl`) for a server.
  Every GitHub read and write - the listing and lookup, pull requests, checks, merges, workflow logs and artifacts, the open-changes panel and the gateway - goes there with that host's sign-in; the gateway's `nextPath` stays under the API's own path.
- **Its git**: the helper answers the host's name from the file (`resources/git-askpass` reads `gitUser`, else `x-access-token`), and the credential helpers are emptied for each such host with a sign-in on file, read at each spawn (`ForgeSignIns.gitHosts`), so only the app's key answers it.
  One the app holds no key for keeps the person's own helpers, as before the app knew it.
- **A refused fetch** waits for that host's sign-in (`forgeAuthRequired`, below), keyed `forge-sign-in:<host>`.
  Automatic's project read (`git ls-remote` in `readPlacementFacts`) classifies the same refusal: that computer's project access reads unavailable with the host it needs (`projectSignIn`), and a task no computer took waits the same way when a computer refused only for that sign-in would take it (`signInHold`), this computer first, another computer behind its own `forge-sign-in:<host>@<device>`.
- **Settings -> Integrations** (`IntegrationsTab.tsx`, with forms in `ForgeSection.tsx`, design skill `components/integrations/IntegrationRow`): "+ GitHub Enterprise" opens the key form; a known host's chip, its row's "Sign in again" and a card's sign-in open it filled in for that host.
  The row reads "github.example.com" over "GitHub Enterprise · as mona · 2 actions".
- **How GitLab fits**: a self-hosted GitLab is one more `ForgeServer` (kind `gitlab`, git user `oauth2`, its own `whoAmI`), one more binding for `gitlab`, and its kind in `forgeAuthRequired`'s list; the known hosts, the stamping, the key form, the store's `kind`/`gitUser`, the helper and the host-keyed waits are already its.
- **On a computer that runs work**: the same key form signs that computer in to a GitHub Enterprise server with a key of its own ("A computer's own sign-in" below).
- **Certificates**: the app's sign-in and API requests reach a host whose certificate comes from a company's own authority when this computer trusts that authority (`docs/architecture.md`, "Desktop platform facts").
- **Not yet**: a workflow artifact a server keeps on storage other than its own host or GitHub's is refused as an unsafe download; and only the captain's own words sign the first mate out of github.com, not another host.

### An SSH host alias

A person with two GitHub accounts often reaches one through an alias in their SSH config (`Host gh-work` with `HostName github.com`), so their project's origin is `git@gh-work:owner/name.git`.

- **What it is**: an ssh address (scp-like `git@host:path`, or `ssh://`) whose host reads as a plain Git host is read as the host its alias names, when that host is a forge by the rules above: a public host, a `.ghe.com` host or a known host.
  The project is then that forge's, and its pull requests, checks and merges go through that forge's API and sign-in like any other project there.
  An alias naming a plain Git host, an address that is not ssh, and a host already known as a forge keep the host as written.
- **What git keeps**: the origin stays the address the person wrote, so fetches and pushes keep going through the alias and the key it names.
  Only where the project lives changes, never how git reaches it.
- **How it is read**: `readSshHostNames` (`src/core/workspace/sshHostName.ts`) runs `ssh -G <alias>`, which prints the resolved options and connects to nothing, and keeps its `hostname`; it runs off the main thread, before a project is added or its address changes and once at start for every project already here.
  It reads each alias once per run, so an SSH config edited later is read at the next start.
  An alias ssh cannot read at start, a failure or the 3-second limit, keeps the forge host its project is already stamped with (`readProjectSshHosts`), as nothing is stamped back.
  The core installs the kept answers once at start with its known hosts (`installSshHostName`, `src/shared/forge.ts`), so every reading of an address in the core agrees on the host, a known server's alias included, even where a caller passes no known hosts; the window installs none and reads the host as written.
- **Whose SSH config**: the computer that keeps the task record reads its own SSH config, and only that computer: a project is stamped there when it is added or its address changes, and `stampKnownHosts` re-stamps one an earlier run stamped a plain Git host at each start.
  The stamp travels with the project, so a task on another computer works on the same forge whatever that computer's SSH config says.
  That computer's git still reaches the alias through its own SSH config, as it does for any ssh address.

## GitHub CLI's sign-in

Some organizations do not approve third-party OAuth apps such as Infinitary, and GitHub then hides their private repositories from the app's own sign-in.
GitHub lists GitHub CLI among the GitHub-owned apps a person may authorize even where an organization owner restricted OAuth app access ("Privileged OAuth apps"), so a person who already set up GitHub CLI can let the app use its sign-in instead (INF-1774, the captain: "provide an alternative way for them to connect infinitary with their github, which is through gh cli").
It is a third way inside the one sign-in store, so everything above `ForgeSignIns.token` - the forges, the gateway, the workflow tools, the panels, the crew's tools and the first mate's facts - is unchanged.

- **Finding it** (`githubCli.ts`): GitHub CLI on the search path the app captured (`keptProgramLookup` over `hostEnv()`), never installed or updated by the app.
  The answer is kept, since the sign-in list asks on every build: looked up again at once when the search path changes, and otherwise checked again off the main thread once it is a minute old.
  `INFINITARY_GITHUB_CLI` stands in for it in dev and e2e only - a program's path, or `none` - and the e2e launcher sets `none`, so no test finds the one installed on the Mac it runs on.
- **Choosing it** (`ForgeSignIns.signInWithCli`, `inf:forges:sign-in-cli`): one line under the GitHub code aside, and under the GitHub Enterprise key form, shown only while GitHub CLI is found (`ForgesView.githubCli`); nothing asks GitHub CLI until the click.
  The core asks `gh auth token --hostname <host>` and the host who that is (`GET /user`), and keeps only a sign-in the host answers for.
  GitHub CLI holding no sign-in is `none`, a missing program `missing`, a 401 or 403 `refused`, no answer `unreachable`; Settings says each in `forgeCliProblemText`'s words.
- **The file**: `{ scopes, login, createdAt, way: "cli", program }`, with `kind` and `gitUser` for a GitHub Enterprise host - never GitHub CLI's token.
  The health log dates it (`signed in through GitHub CLI, answered 200`).
- **The token** (`ForgeSignIns.token`): asked of the program the file names at the moment a sign-in is needed, kept `GITHUB_CLI_KEPT_MS` (a minute) so a burst of requests asks once, and dropped on a refused request.
  GitHub CLI refreshes an expiring token of its own before it prints it, so nothing here renews it.
- **Its git**: the helper reads `way` and runs the named program for the host's token each time git asks (`resources/git-askpass`); the credential helpers stay emptied for the host, so only the app's helper answers it.
- **Its health and card**: the health read asks GitHub CLI afresh, then the host.
  GitHub CLI holding no sign-in, or the host's 401, is `needs_reauth`; a program gone from its path is `unknown`; one that could not be asked is `unavailable`.
  Only the person signs GitHub CLI in again, so the row reads "Sign in to GitHub CLI again, then Check now." with a Check now button, and the host card names GitHub CLI and opens Integrations without starting a code (`forgeCliRefusedText`).
- **Its row** reads "GitHub · octo" over "clones and pushes · through GitHub CLI · 2 actions"; "Sign out and remove" deletes the app's file only, and GitHub CLI stays signed in for the person's own use.
- **The owner's earlier verdict**, "ignore any GitHub sign-in already on the Mac", stays the default: GitHub CLI is asked only for a host whose sign-in the person chose to make through it (`tests/e2e/forge-seam.spec.ts` keeps asserting that nothing else asks it).
- **On a computer that runs work**: its own GitHub row offers the same line, and that computer asks its own GitHub CLI ("A computer's own sign-in" below).
- **Not yet**: the row does not say which of the app's three scopes GitHub CLI's sign-in lacks; and the app cannot tell a blocked organization from a missing repository.

## GitLab sign-in and projects

GitLab offers browser sign-in and a key alternative on gitlab.com and on the person's own server.
The GitLab chip opens browser setup with gitlab.com; changing Address selects a self-hosted server.
The browser flow uses GitLab's device authorization grant (generally available in GitLab 17.9), reusing the same code, Copy code, Open and Cancel aside as GitHub.
Older servers keep key sign-in.

### Registering the application

An application belongs to one GitLab host, never every server.
The project carries no shared gitlab.com application, so the app guides a personal registration there as well as on self-hosted servers.
Settings opens `https://<host>/-/user_settings/applications` and explains the host's fields: name Infinitary, Confidential off, scopes `api` and `write_repository`, Device authorization grant on, and Redirect URI `https://<host>/oauth/device` (required by registration, unused by the device grant).
GitLab leaves Device authorization grant off on a new application and refuses its code sign-in as `access_denied` until the person turns it on.
The person supplies the Application ID, never the Secret; if server policy prevents registration, its administrator can supply an ID or the person can use a key.
The Application ID survives a successful sign-in in the same host's file and prefills a later browser setup; signing out forgets it with the sign-in.

### Browser sign-in and renewal

`inf:forges:sign-in-browser` hands the host, kind and public Application ID to `ForgeSignIns.signInWithBrowser`.
`providers/gitlab/oauth.ts` sends `POST /oauth/authorize_device` with `client_id` and `scope=api write_repository`, then polls `POST /oauth/token` at the server's interval with the device grant, device code and client ID.
Pending waits, slow-down adds five seconds, expiry offers a fresh code, denial closes quietly, and Cancel or a replacement ends the attempt, including a delayed start or identity read.
Only the user code and same-origin verification page reach the view; the device code, access token and refresh token never do.
Both endpoints refuse redirects and bound their answers to 16 KiB and each request to 30 seconds; errors never repeat server response text.
A start GitLab refuses throws `ForgeStartError` with a closed `ForgeStartProblem` (`src/shared/forges.ts`) read from the status and OAuth error code alone: `not-allowed` (`access_denied`, `unauthorized_client`), `client` (`invalid_client`), `scope` (`invalid_scope`), `not-found` (a 404 or an answer that is not OAuth JSON), `unreachable` (no answer or a 5xx) or `answer`.
`ForgesView.ended.problem` carries it to browser setup, which says what to change (`forgeStartProblemText`), and the app's forge log line names it with the status and code, never the Application ID.
`INFINITARY_GITLAB_OAUTH_URL` overrides the host only in an unpackaged development/test run.

The host's existing 0600 sign-in file keeps `applicationId`, `kind: gitlab`, `gitUser: oauth2`, the access token, expiry and refresh token when issued.
The existing renewal owner serializes refreshes, renews before expiry and after a 401, and never writes over a sign-out or a new sign-in.
A renewal uses the saved sign-in's Application ID, not a different registration an unfinished attempt supplied.
GitLab refusing a refresh grant is proof; a network failure, 403, rate limit, server error or unreadable answer is not sign-out.
The shared health rules, host-keyed waits and project stamping remain the same.

### Key sign-in

Use a key instead opens the existing masked key form, preserving Address; Use browser sign-in returns without carrying a key.
The Make a key button opens `/-/user_settings/personal_access_tokens` with `api` selected.
`createGitLabServer` supplies the kind `gitlab`, git user `oauth2`, and `GET /api/v4/user` to verify either method and read its health.
`ForgeServer.hosts` names public hosts that accept keys; this exception applies only to the named kind, never GitHub's code sign-in.
A key is never renewed: a refused key needs a new sign-in, and an unreachable host or a 403 is never proof of sign-out.
Observe redacts the standard `glpat-` token shape as well as sensitive token headers.

`gitlabApiBaseFor` uses `https://<host>/api/v4`; `INFINITARY_GITLAB_API_URL` overrides it only in an unpackaged development/test run.
`GitLabClient` sends `Authorization: Bearer` (accepted by GitLab for both keys and browser sign-ins) only to that API, refuses redirects, bounds each response to 256 KiB (a gateway answer past it is held, up to 100 times the cap, only to page it; "Caps", below) and each request to 30 seconds, and asks the existing health service to check a 401.
`GitLabProjects` reads `/projects?membership=true&simple=true&order_by=last_activity_at&sort=desc`, 100 per page up to 1,000, reporting an incomplete listing honestly.
Exact lookup uses `/projects/<encoded full namespace>` so nested groups are preserved.
`locate_project` preserves subgroup paths and recognises GitLab's `/-/` page routes.
Settings' Add project lists the host's projects and clones using the app's own git helper; a self-hosted project's kind is stamped GitLab once the host is known.
An HTTPS authentication refusal on either GitLab kind waits for that host's sign-in through `forgeAuthRequired`; SSH still uses the person's own setup.

A crewmate's job logs, artifacts archives and API calls on a GitLab project are "Workflow logs and artifacts" and "The gateway" below; the open-changes read is "The personal panels' read" above.

A computer that runs work signs in to GitLab with either method, its own sign-in kept there ("A computer's own sign-in" below).

The app's sign-in and API requests reach a server on a private certificate authority when this computer trusts that authority (`docs/architecture.md`, "Desktop platform facts").
No shared application is registered on gitlab.com; guided per-host registration works without a secret, and a personal access key remains available.

## Bitbucket sign-in and projects

Bitbucket Cloud signs in with an API token the person makes on their Atlassian account, at bitbucket.org.
The Bitbucket chip in Settings -> Integrations opens the key form at bitbucket.org; another address is a Bitbucket Data Center server ("Bitbucket Data Center" below).
The form says to make the key on the person's Atlassian account, and Make a key names and opens Atlassian's API tokens page at id.atlassian.com (`SignInHost.keyAccount`, `forgeKeyPlace`).
That page cannot tick scopes itself, so the form names them: create the token with scopes, pick Bitbucket as the app, and tick `read:user`, `read:workspace`, `read:repository`, `write:repository`, `read:pullrequest`, `write:pullrequest`, `read:pipeline` and `write:pipeline`, each ending in `:bitbucket`.
Those are the scopes the app reads and writes with for Bitbucket's pull requests and the crew's reach, so one token serves them all.
An Atlassian token is padded with `=`, so the kind checks a key against its own pattern (`ForgeServer.keyPattern`).

`createBitbucketServer` (`providers/bitbucket/signIn.ts`) supplies the kind `bitbucket`, the git user `x-bitbucket-api-token-auth` and `GET /2.0/user` to verify the token and read its health, naming the account by its nickname.
The token is sent as `Authorization: Bearer`, which Bitbucket accepts without the account's email.
`bitbucketApiBaseFor` uses `https://api.bitbucket.org/2.0`; `INFINITARY_BITBUCKET_API_URL` overrides it only in an unpackaged development/test run.
`BitbucketClient` sends the token only to that API, follows a `next` page link only on it, refuses redirects, bounds each answer to 256 KiB and each request to 30 seconds, and asks the existing health service to check a 401; a 403 is a scope the token lacks, never a sign-out.
A token is never renewed: a refused one needs a new sign-in, and its card says the first mate cannot open, check or merge pull requests there, as for every kind.
A new token kept over one that was still ok counts as a renewal (`onRenewed`): a token `/user` accepts can still be refused by git on a project, and the work that refusal held goes again with the new one.
Observe and a signed-in task browser hide the `ATATT` token shape (`src/core/keyFormats.ts`).

`BitbucketProjects` (`providers/bitbucket/projects.ts`) reads `/user/workspaces`, then each workspace's `/repositories/<workspace>?role=member&sort=-updated_on`, 100 per page under one budget of ten pages, newest first across workspaces.
It reads every workspace's first page before any workspace's second, so the budget reaches as many workspaces as it can before any workspace's older projects; with more workspaces than the budget, a cut listing leaves whole workspaces unchecked, newer projects among them.
Each page asks only for the fields the listing reads (`fields=`), which keeps a full page well inside the 256 KiB bound.
A listing cut at the budget says so: Add project shows that not every project was checked and a pasted link adds one that is missing (`inf:forges:projects-listed`'s `complete`), and the first mate's listing says the others were not read and an exact `workspace/name` is still looked up.
Exact lookup reads `/repositories/<workspace>/<name>`; nothing nests.
A project's clone address is `https://bitbucket.org/<workspace>/<name>.git`, since Bitbucket's own clone link names an account.
Settings' Add project offers Bitbucket repo beside GitHub's and GitLab's, and `BitbucketForge` lists through `BitbucketProjects` the way the other kinds list through their own forge (`forgeOnHost`).

Git on this Mac answers bitbucket.org with the app's sign-in alone, as it does gitlab.com, since the pull requests the app opens there are made with that sign-in too; with none on file a push there is refused, and the task waits for the sign-in.
An HTTPS authentication refusal on bitbucket.org waits for its sign-in through `forgeAuthRequired`; SSH still uses the person's own setup.

Integrations lists one Bitbucket row with its sign-in's health and account, and its read and write actions (`docs/integrations.md`, "Bitbucket").

## Bitbucket pull requests

A Bitbucket project's direct-pr task delivers the way a GitHub or GitLab one does: the crewmate pushes its branch and calls `open_change`, the checks gate and `check_change` read the build statuses on its version, the check watch follows them, and the captain's merge, or a kept merge approval, merges the pull request with a squash where the main branch allows one, otherwise a rebase merge, then a merge commit.
Before it sends the merge, the app reads that the branch is still at the checked version and that Bitbucket reports no conflict, draft or blocking rule.
Bitbucket's merge itself holds to no version, so a push in the moment after that read goes in with it, and the app says so rather than promising the checked version alone.
That is the chosen guarantee: the merge stays one click, best effort at the checked version, with this limit said in the release note and on the task, rather than handing the merge to Bitbucket until it can hold a merge to a version.
A Bitbucket project added before the app opened pull requests there delivers this way from its next task, with no setting to change; without a sign-in, `open_change` and the merge answer the same refusal as on GitHub, whose ways are signing in and keeping the project on this Mac.
`BitbucketForge` (`providers/bitbucket/bitbucketForge.ts`) reaches the project at `/repositories/<workspace>/<name>` through `BitbucketClient`, whose writes (`request`, `write`) send JSON with the same token, bounds and refusals as its reads.

- **Its ordinary change** is a pull request from the project's own branch onto the main branch Bitbucket names (`POST /pullrequests`, `source.branch.name`, `destination.branch.name`, `title`, `description`, `draft`), with `close_source_branch` off; a fork's pull request from a branch of the same name is never taken for it.
  A draft becomes ready through the host's own step (`markReady`, `PUT` with `draft: false`).
  It is named `#N` with Bitbucket's page under `pull-requests/`, and recorded on the task as `changeLabel`, `prNumber` and `prUrl`.
  Bitbucket names a pull request's commits by a short id; the forge reads each back as the full id (`GET /commit/<id>?fields=hash`) before the app keeps it, and a branch's head comes from `GET /refs/branches/<name>`.
- **Its story** is the saved story's text in Markdown: Bitbucket keeps no pictures in a description, so every picture stays on the merge card (`media: "card-only"`), and the story's folds are plain `###` sections instead of `<details>`, which Bitbucket would show as text.
  A description is replaced only after the pull request is read again and still holds the version and words the app read (`updateChangeBody`), since Bitbucket's write has no condition of its own; the write sends the title only when the story changes it, so a title a person changed since is kept.
  Its size limit is 32,768 characters (`NATIVE.bitbucket` in `presentation.ts`), an assumed bound: Atlassian publishes none.
  A repository has no number, so the story's place names it by the first 52 bits of its UUID, the same for the same repository each time.
- **Its checks** are the build statuses on the head (`GET /commit/<head>/statuses`), which every check service posts there, Bitbucket Pipelines included: one check per status key, `SUCCESSFUL` success, `FAILED` failure, `STOPPED` cancelled, and `INPROGRESS` pending.
  A reading that stops at its fifth page is marked incomplete; no status yet is an empty reading, which the shared green rule keeps pending.
- **Its readiness** (`pull`) reads Bitbucket's own mergeability checks (`GET /pullrequests/<N>/mergeability/checks`): a draft is a draft; a Git check with `conflicts` is a conflict; a blocking `maximum_commits_behind` rule is behind; any other blocking rule is blocked; a Git check that has not passed, or any check still pending or unknown, is computing; otherwise it is clean.
- **Its merge** (`putIn`) reads the branch: Bitbucket's merge takes no version, so a branch that moved past the checked version sends nothing and is refused.
  Before that, every merge reads the pull request's readiness, the captain's own click included (`Forge.mergeNamesNoVersion`): an owner's sign-in may merge past a rule Bitbucket does not enforce, so a conflict, a draft or a blocking rule sends no merge.
  It then asks `POST /pullrequests/<N>/merge` with the merge strategy and the message `<title>`, a blank line and the story's plain summary.
  The strategies the main branch allows are read right before (`mergeWays`, `merge_strategies` on `GET /refs/branches/<main>`): one change goes by `squash` where allowed, otherwise `rebase_merge`, then `merge_commit`, and a batch of several as "Batches of your own" says; the fast-forward strategies are never sent, and a branch read without its strategies sends nothing.
  A 409, a ref that moved during the merge, reads as the base moving.
  The approval's last check and the attempt it records run as the merge request leaves, after the branch read and the sign-in (`putIn`'s `beforeSend`, run from the client's send hook; `atDispatch` in `changeMerge.ts`, for the task's own pull request and one named by its number): an approval that ended during those reads sends nothing, the captain's newer guidance that arrived during them holds the merge as the guidance hold does, and a merge interrupted while it still reads holds no attempt.
  A failure before the request left sent nothing (`ForgeError.beforeSend`), so the merge path treats it as a hiccup before sending, never as a merge whose outcome is unknown.
  GitHub and GitLab hold their merge to the version, so their check runs just before the call, as before.
  Once the request went out, nothing read after it counts as a refusal: a 202 (Bitbucket still merging in the background), a read that fails and an answer that names no merged version are each an outcome the app does not know.
  Such a merge is never sent again: a kept merge approval keeps its attempt and waits on the outcome, and every later reconcile (`keptMerge`'s `reconcileAttempt`, on the tick and after a restart) only reads the pull request, since an open pull request on a host whose merge names no version (`ForgePull.mergeNamesNoVersion`) cannot show that nothing went in; a read showing it merged closes the task once, and one showing it closed ends the approval.
  A 202 names Bitbucket's own reference to the merge it took in its Location (`.../pullrequests/<N>/merge/task-status/<task>`), kept as `<N>/<task>` only when it names this repository and pull request; the error carries it (`ForgeMergeUnconfirmed.mergeTask`), the approval's attempt keeps it (`attempt.task`), for the task's own pull request and one named by its number alike, and while the pull request stays open the reconcile asks Bitbucket how that merge ended (`Forge.mergeTaskRefused`).
  Bitbucket answers that read 400 for a merge that failed or left its queue unmerged, and also for a task that is not this pull request's, and a Location naming this pull request does not prove the task is its own, so a 400 is a refusal, never a confirmed failure.
  A refusal keeps the wait read-only (`ForgePull.mergeTaskRefused`): the reference is dropped so it is asked about once, the task says once that the merge stays unsent until the pull request reads merged or closed on Bitbucket, and nothing is sent again.
  A merge whose outcome is known leaves no attempt: a spent approval drops it, and so does a pull request named by its number that merged at a push made during its merge, whose approval ends because a different version went in (`finishContinued`).
  An unresolved attempt is not undone when its approval ends unmerged (`endedAuthorization` keeps it, as do the ends a guidance or repair declaration and a repair's independent assessment record), and it stays with the approval record by pull request through every approval that replaces it, including another pull request's (`MergeAuthorization.unsettled`, `carryUnsettled`); a later approval of that pull request, the captain's click or autonomy's, takes it as its own attempt and reads it back before sending, so no click sends a second merge while the first one's outcome is unknown.
  The merge card's click hands such an approval to that read-back instead of the merge sender, and a click a quit interrupted after its merge left is not resumed at launch, whether its approval still stands or ended since (`resumePendingSettles`).
  The read-back asks the repository the approval pinned (`MergeAuthorization.target`, carried as `MergeGuard.place`), never another managed project whose pull request has the same number, both the one right after a request whose answer never came and the reconcile later.
  The send itself refuses too: a kept approval's guard sends nothing while any task's approval record, a closed task's included, holds an unresolved send of the same pull request on the same repository, its own earlier attempt or another task's attempt or unsettled entry (`MergeGuard.unresolved`, over `TaskService.unresolvedMergeSends`, whose partial index seeks only those records), and that refusal is a wait on the outcome (`stop: "outcome"`) that keeps the earlier attempt; only the attempt a send recorded itself is cleared by its answer (`afterAttempt`).
  The same pull request is compared as the host reads it (`samePullTarget`): Bitbucket and GitHub fold a project's owner and name, so two saved spellings of one repository hold the same reservation.
  The kind a managed project configured for the host's address decides first, so a self-hosted GitLab, which keeps case apart, keeps two such projects apart; only a host neither a project nor the public table names reads as GitHub's.
  A send no standing approval reads, an ended approval's attempt or an unsettled entry on any task, is read back on the minute pass in the repository its approval pinned (`KeptMerge.reconcileUnsettledSends`), on the outcome wait's backoff: a read showing it merged or closed takes it off the record, a merge found made is said once on its task, and nothing is ever sent from there.
  That read finds the pinned repository among every managed project before it looks at the task's own, so it still settles once the task's project delivers no pull requests or is no longer managed (`pinnedRequestRepo`).
  The repository it reads must name the pinned repository in its origin and the pinned host in its forge, so a project repointed to another host since, whose task still publishes under the old origin, never answers for it.
  Only a state Bitbucket names, in an answer about that pull request, settles a send: an answer with no state, one the app does not know, or one about another pull request reads as unreadable, never closed, and a merge answer about another pull request confirms no merge.
  Its note names where that repository lives and tells the merged version against the version the send was approved at, so a push after the click that went in with it is said.
  A merge under no kept approval, such as the first mate's own merge call, is refused at the send (`atDispatch`'s `guard`), since it could neither see an unresolved merge nor record its own; the app merges from the merge card's approval instead, the captain's click or autonomy's.
  A read showing it closed clears it, since nothing went in; one showing it merged tells the merged version against the version the original send was approved at (`attempt.head`), not a later approval's.
  A reference that does not name the pull request is never asked about, and a pending task, an unknown or expired one (which Bitbucket reads as pending) or an unreadable answer keeps the wait.
  A push that lands between the branch read and the merge is merged with it, since nothing holds the merge to the read version: the answer names the version Bitbucket merged (`MergeAnswer.mergedHead`), the receipt records that version, and the task's merge line in Activity says another version than the approved one merged instead of hiding it.
  The same line and receipt come from one place (`otherMergedFacts`) for a merge confirmed at once, one a reconcile finds made, one found already made, and a pull request named by its number (`check_change pull`), whose reviewed close keeps the line.
- **Its merge queue**: on a main branch with Bitbucket's merge queue, the merge answers 202 and the pull request reads `queued`, or the merge's task reads pending with its place in the queue (`queued_pullrequest`); either is the typed answer `MergeAnswer.queued`, and the pull request's `queued` flag is the queue read (`inHostQueue`, "The host's merge queue").
- **Its comments**: the app's own marked comments are listed (`GET /pullrequests/<N>/comments`, the sign-in's own, top-level, not deleted), replaced (`PUT`) and deleted (`Forge.ownComments`), so a batch's stories past its description follow there; a commit's files come from its diffstat (`Forge.commitFiles`).
- **Its words** name the host: "Merged #4 on Bitbucket." and the host's own words for a conflict.
- **Its allowance** is Bitbucket's hourly request limit; a 429 that names its wait (`Retry-After`) is a spent allowance until then (`ForgeAllowanceSpent`), never a sign-out.

Evidence: `providers/bitbucket/bitbucketForge.test.ts` holds the opening, the status mapping, every readiness, the squash at the version, the moved branch, a push during the merge, the 409, a 202 and an answer naming no version each sent once, a failed branch read sending nothing, the last check run as the request leaves, a 202's task reference kept only for this pull request and its failure read, a description replaced without its title, the main branch's strategies and no merge sent without one, the merge queue's 202 and pending task read as queued, Bitbucket's 400 as its refusal, the crew's own marked comments and a commit's changed files, and the fork's facts, reuse, making and pull request read in the fork; `src/core/workspace/projectContributions.test.ts` holds a Bitbucket fork made only after the consent click; `mergeReviews.test.ts` holds a numbered review's receipt naming the version that merged; and `tests/e2e/bitbucket-delivery.spec.ts` runs the journey on bitbucket.org: a crewmate's pull request, its build statuses as the card's checks and the captain's squash merge at the pushed version, a moved branch, a conflict, a rule wanting an approval, a draft, a failed, running or stopped build each merging nothing, a merge Bitbucket has not finished asked once, and a push during the merge merged and told.

**Not yet:** a manual Pipelines step told apart from a running one, and reviewing someone else's pull request from a fork.

## Bitbucket Data Center

A Bitbucket Data Center server is kind `bitbucket` at its own address, as a GitLab server is kind `gitlab`: any address but bitbucket.org is one.
Its row in `src/shared/forgeKinds.ts` carries the facts that differ on a server (`ServerFacts`, read through `serverFactsAt`): a project's page is `projects/<KEY>/repos/<slug>`, or `users/<user slug>/repos/<slug>` for a person's own project, a branch's compare page is `compare/commits?sourceBranch=refs/heads/<branch>&targetBranch=refs/heads/<base>`, the crew's gateway speaks the server's own REST API (`api: "bitbucket-data-center"`, read through `apiDialectAt`), and the server takes batches.
A project's address over HTTPS is `https://<server>/scm/<key>/<slug>.git`, which the app reads as the owner `scm/<key>`; over SSH the owner is `<key>`; both are the project `<KEY>` (`dataCenterProjectKey`).
A server with a context path or on another port is not offered.

The key form at a server's address says to make an HTTP access token on that server, under Manage account -> HTTP access tokens, and names its permissions: Project read and Repository write (`forgeKeyScopesText`); it never names the Atlassian account.
`createBitbucketServer` asks the server who the token is: `GET /rest/api/latest/application-properties` must name Bitbucket at 8.19 or newer, since the pull request reads and the version-held merge below need it, and an older server or an address that is not Bitbucket's is refused as not that kind of server, in words naming Bitbucket Data Center 8.19 (`forgeKeyProblemText`).
It then reads `GET /rest/api/latest/users?limit=1` with the token and names the person from the answer's `X-AUSERNAME` header, or from `/plugins/servlet/applinks/whoami` when an answer carries none.
That name is the sign-in's git user (`ForgeWhoAmI.gitUser`): git over HTTPS takes the person's own name with the token as the password.
`DataCenterClient` (`providers/bitbucket/dataCenterClient.ts`) sends the token as `Authorization: Bearer` only to that server's `/rest/` paths, refuses redirects, bounds each answer to 256 KiB and each request to 30 seconds, and pages a list by `start` and `nextPageStart`.
Data Center answers 401 both for a token it does not accept and for a permission the token lacks, so a 401 naming an `AuthorisationException` is `permission` and only another 401 asks the health service to check the sign-in.
`bitbucketDataCenterBaseFor` uses `https://<server>`; `INFINITARY_BITBUCKET_DATA_CENTER_URL` overrides it only in an unpackaged development/test run.

`DataCenterProjects` (`providers/bitbucket/dataCenterProjects.ts`) lists `GET /rest/api/latest/repos?permission=REPO_READ`, 100 per page up to ten pages, and says when the listing was cut; an exact `KEY/slug` is looked up directly.
A project's clone address is the server's own HTTPS clone link with the account's name taken out.

`DataCenterForge` (`providers/bitbucket/dataCenterForge.ts`) reaches the repository at `/rest/api/latest/projects/<KEY>/repos/<slug>`:

- **Its ordinary change** is a pull request from the project's own branch onto the default branch (`POST /pull-requests` with `fromRef` and `toRef`, as a draft when asked), named `#N`; its head is the full commit id the server names (`fromRef.latestCommit`), and `changeFor` lists the branch's open outgoing pull requests (`at`, `direction=OUTGOING`).
- **Its story** is the saved story's Markdown with every picture on the merge card (`media: "card-only"`); a description is replaced at the version read (`PUT` with `version`), keeping the reviewers, and the server refuses an older version.
- **Its checks** are the build statuses on the head (`GET /rest/build-status/latest/commits/<id>`), the newest per key; a cancelled build reads cancelled.
- **Its readiness** is the server's own merge check (`GET .../pull-requests/<N>/merge`): a draft, a conflict, any veto such as a missing approval or build, or not known yet.
- **Its merge** is a squash where the repository's merge strategies allow one, otherwise a rebase merge (`rebase-no-ff`), then a merge commit (`no-ff`), read from `GET .../settings/pull-requests`.
  The app reads the pull request, sends nothing when its head is not the checked version, and merges at the version it read (`POST .../merge?version=<N>`): a push in between moves the version, the server refuses the merge with a 409, and nothing goes in.
- **Closing** declines the pull request at its version, and a branch is deleted through `branch-utils`.
- **Its comments** are read from the pull request's activity ("Comments on a pull request"); the app's own marked comments are listed there too, posted (`POST .../comments` with `text`), and replaced or deleted at the version the server names, read just before (`PUT` with `version`, `DELETE ?version=`); a commit's files come from `GET .../commits/<id>/changes`.
- **Its main branch's checks** are the build statuses on the default branch's head ("A main failure's wake").
- **A contribution** opens its pull request from the person's fork (`fromRef.repository` names the fork), reads its branch there, and leaves its merge to the project's maintainers ("Contributing through an owned fork").
- **No runs, logs or release files**: a check on Data Center is a build status another service posts, whose link names where its log is.
  `read_workflow` and `download_artifact` answer that in words naming the server (`Forge.noRunsWords`), and so does a release file sent through `github_write`.

A project on Data Center merges in batches as on Bitbucket Cloud ("Batches of your own"), and the crew reaches the server through the gateway ("On Bitbucket Data Center" under "The gateway").

Evidence: `providers/bitbucket/dataCenterForge.test.ts` holds the sign-in, the projects, the pull request, its checks, merges and description, the Integrations row's actions and a pull request's page; `dataCenterReach.test.ts` holds the comments read from the activity, the app's own comments replaced and deleted at the version read, main's checks, the fork's facts, finding and making it, a contribution's pull request and refused merge, and the open pull requests panel; `dataCenterGateway.test.ts` holds the crewmate tools over a stand-in server; and `tests/e2e/bitbucket-data-center.spec.ts` and `tests/e2e/bitbucket-data-center-batches.spec.ts` run the journeys: a crewmate's pull request merged at its version, and a batch of one rebased, a batch of two held on a failed build, combined again by keys and merged as a rebase merge.

**Not yet on Data Center:** a computer that runs work signing in there before it has this version.

## GitLab merge requests

A GitLab project's direct-pr task delivers the way a GitHub one does: the crewmate pushes its branch and calls `open_change`, the checks gate and `check_change` read the pipelines, the check watch follows them, and the captain's merge, or a kept merge approval (FI3-304), merges the checked version the way the project allows ("A requested merge").
`GitLabForge` (`providers/gitlab/gitlabForge.ts`) reaches the project at `/projects/<encoded group/subgroup/name>`, so nested groups keep their whole path, through the same `GitLabClient` and per-host sign-in.

- **Its ordinary change** is a merge request from the project's own branch onto the default branch (`POST /merge_requests`, `source_branch`, `target_branch`, `title`, `description`); a fork's merge request from a branch of the same name is never taken for it.
  A new merge request's description is its saved story: gitlab.com confirms every selected upload first, while a self-hosted server publishes the text and retains media on the merge card ("Saved change stories" below).
  It is named `!N` with GitLab's page, and recorded on the task as `changeLabel`, `prNumber` and `prUrl` like a pull request; surfaces keep the app's word, pull request.
  Its head is the merge request's `sha`.
  Its head repository, which a merge review requires, is the project's own path when GitLab names the same `source_project_id` and `target_project_id`, and an immutable `gitlab-project:<id>` identity for a fork.
  A missing source or target identity remains unproven and the review refuses it.
- **Its checks** are read for the head and nothing older (`checks()`):
  - every pipeline on the head counts - a branch pipeline, a merge request pipeline (`refs/merge-requests/<N>/head`) - and so does a merged-results or merge-train pipeline (`.../merge`, `.../train`), whose own commit is a merge of the head into the target branch: the app reads that commit's parents and counts it only when the head is one of them;
  - a later pipeline on the same ref for the same head stands for that ref, the way a rerun does on GitHub; pipelines on different refs all count;
  - each counted pipeline is one check and each of its jobs another; pagination limits mark the reading incomplete rather than inventing a pending check;
  - a running, created, pending, scheduled or waiting job or pipeline is `pending`; a failed one is `failure`, a cancelled one `cancelled`, a skipped one `skipped`;
  - a manual job a person must start, and a pipeline GitLab marks `manual`, carries `manual`: it waits to be started, and holds the change as GitLab refuses to merge a blocked pipeline when pipelines must succeed, with nothing running for a wake (INF-4552);
  - a manual job the project marks optional reads `skipped`, because GitLab leaves it out of the pipeline's status;
  - a failed or cancelled job the project allows to fail (`allow_failure`) reads `neutral` and carries `failureAllowed`: it holds nothing, and the checks say it was allowed to fail, because GitLab counts it as passed with warnings and its pipeline succeeds (INF-4557);
  - no matching pipeline yields an empty list, not an expected check inferred from earlier heads or project history; A read GitLab refuses or answers unreadably fails the reading; it is never taken as no checks.
- **Its readiness** (`pull`) reads `detailed_merge_status`: `mergeable` is clean; `conflict` (or `has_conflicts`) is a conflict; `need_rebase` is behind; a draft is a draft; an approval, a discussion, a required pipeline or another rule is blocked; GitLab still checking, or a status the app does not know, is computing.
  A server older than `detailed_merge_status` answers `merge_status`.
- **Its merge** (`putIn`) asks `PUT /merge_requests/<N>/merge` with `sha` (GitLab refuses 409 when the merge request moved on), `squash: true` and the squash commit message `<title>`, a blank line and the description.
  A saved story ("Saved change stories" below) supplies its author’s chosen subject and body instead of the request title and description.
  A 200 is not a merge on its own: an answer that does not read merged is read back once; a merge request GitLab has locked while it merges is a transient answer the merge path reads back again, and anything else but merged is refused with GitLab's `merge_error`.
  A locked merge request reads open and computing, never closed.
  GitLab's 405, 409 and 422 are `refused`; the kept approval reads the merge request's own readiness for the cause, and the feed recognises 422 "Branch cannot be merged" as a conflict.
- **A 401 is not always a sign-in.**
  GitLab answers 401 when a working key may not accept a merge request; the client then asks `GET /user` with the same key, and a key GitLab still answers for makes the refusal `permission`, while only a key it refuses there is `sign-in` and asks the health service to look again.
- **Its words** name the host: "Merged !4 on GitLab.", "gitlab.example.com holds it for a required review or another rule on the main branch", "the app's GitLab sign-in is needed" - `forgePlace` and the forge's label, never GitHub by default.

Evidence: `tests/gitlabStub.test.ts` drives the real forge against the e2e stand-in on both host kinds (open, find, close, every check rule above, the stale-head, conflict and closed refusals, the squash and its message), `providers/gitlab/gitlabForge.test.ts` holds every readiness status, the merge read back and the 401 rule, `changeMerge.test.ts` ("a merge request on GitLab") and `settleOwners.keptMergeRepairs.test.ts` (a kept GitLab merge approval waiting on GitLab's rules, then merging) hold the delivery path, and `tests/e2e/gitlab-delivery.spec.ts` runs the journey on gitlab.com and a self-hosted server: a crewmate's merge request, its pipeline as the card's checks and the captain's squash merge at the pushed version, and a moved head, a conflict, a failed pipeline, a running job, a manual job nobody started and a failed merged-results pipeline each merging nothing.

## A computer's own sign-in

A computer that runs work (`docs/helper.md`) signs in to GitHub, GitHub Enterprise, GitLab and Bitbucket for its own clones and pushes, and never uses this Mac's sign-in; pull requests are still opened, checked and merged from this Mac, with its own (design skill `components/devices/SignInOnAMac`, "GitHub on another device").

- **The same service, there.**
  The computer keeps a `ForgeSignIns` of its own over `work/forges/` (`startComputerForges`, `src/core/helper/forges.ts`), from the same providers as this Mac (`forgeSignInProviders`, `src/core/forge/index.ts`): the same 0700/0600 files, health log, five health rules and renewal of a short-lived sign-in, on that computer's own minute tick.
  This Mac holds no store for it, so it can neither read nor renew it.
- **The device flow runs there, and is drawn here.**
  Settings -> Integrations asks `inf:forges:sign-in` with that computer's `deviceId` (with `inf:devices:forge-sign-in` kept as an alias until the next major), which asks the computer `inf:sign-ins:forge` (`DeviceSignIns`, `src/core/devices/deviceSignIns.ts`).
  The computer asks GitHub for the code and sends it here as a step of the sign-in (`inf:work:sign-in`, a `device_code` notice); the captain enters it on GitHub's page here, and the computer asks GitHub until it says yes and keeps the sign-in.
  Each flow's end reaches whoever started it once (`signIn(host, { onEnd })`), so the computer says signed in, "The code expired.", "Could not reach GitHub - try again." or, for a no on GitHub's page or a Cancel, nothing.
  `inf:forges:sign-out` with that computer's `deviceId` (and its `inf:devices:forge-sign-out` alias) deletes the sign-in there.
  The first mate signs a computer out the same way, with `forge-sign-out` and that computer's `deviceId` (`inf:forges:sign-out`'s last element, `DeviceSignIns.signOutForge`), which refuses a host the computer holds no sign-in to and names the hosts it does.
- **Or GitHub CLI's sign-in there.**
  A computer with GitHub CLI on its own search path says so with its forges (`githubCli`), and its GitHub aside in Integrations then closes with the line "Use GitHub CLI", as this Mac's does ("GitHub CLI's sign-in" below), naming that computer.
  The click asks `inf:forges:sign-in-cli` with that computer's `deviceId` (with `inf:devices:forge-sign-in-cli` as an alias), which asks the computer `inf:sign-ins:forge-cli` (`DeviceSignIns.forgeWithCli`); the computer asks its own GitHub CLI and GitHub who that is (`ForgeSignIns.signInWithCli`), keeps only the way and the program's path, and answers whether it kept it, so no token crosses or reaches a log.
  Its row then reads "clones and pushes · through GitHub CLI" (`way`), and its git's helper asks that computer's GitHub CLI at each push.
  An older computer that sends no `githubCli` is offered the code alone.
- **Hosts on the person's own server, there.**
  The computer's `ForgeSignIns` also holds the same servers as this Mac (`forgeSignInServers`): GitHub Enterprise and GitLab, on gitlab.com or the person's own server, and Bitbucket, at bitbucket.org or on a Bitbucket Data Center server ("Hosts on your own server", "GitLab sign-in", "Bitbucket sign-in" and "Bitbucket Data Center" above).
  Its forges list them (`servers`), and Settings -> Integrations draws a chip for each in that computer's group's foot, "+ GitHub Enterprise" and "+ GitLab", whose spoken name says "on Mac mini", which opens the same key form, or GitLab's browser setup, naming that computer.
  A key is typed here and sent once with `inf:forges:sign-in-key` and that computer's `deviceId` (with `inf:devices:forge-sign-in-key` as an alias), which asks the computer `inf:sign-ins:forge-key` (`DeviceSignIns.forgeWithKey`); the computer asks the server who the key is and keeps it, and answers only whether it kept it, so this Mac keeps nothing of it.
  GitLab's browser code runs there like GitHub's (`inf:forges:sign-in-browser` with `deviceId` and its `inf:devices:forge-sign-in-browser` alias, `inf:sign-ins:forge-browser`): the computer asks the server for the code with the Application ID the captain entered here, the code shows under the chips, and the computer keeps the sign-in.
  A host it lists before it is signed in is only one of its own public hosts' kinds; a server host joins its rows once it holds that host's sign-in, so an older home never offers a code it cannot draw.
  GitHub CLI's line also names a GitHub Enterprise host there.
  Its git's credential helpers are emptied for github.com and for each other host only once it holds a sign-in for it, read at each spawn (`forgeFiledHosts`), so a GitLab host it has no sign-in for keeps the computer's own git login, even under a home too old to offer GitLab's sign-in; its refused clone of a GitLab or filed server host reads as that host's sign-in being needed (`forgeKnownHosts`), and the home holds the task behind that host's own gate.
  A computer without the `computer-forge-servers` change lists no servers, so it gets no chips and is never sent these orders.
- **What crosses.**
  The computer's sign-ins whole (`inf:work:sign-ins`) carry its `forges`: each host it is signed in to, who GitHub says it is, its health and since when, and each host it offers - never the sign-in.
  The feed says "Mac mini is signed in to GitHub."
  (`device_signed_in`).
- **Its git.**
  Every child the computer starts carries the app's own helper pointed at its `forges/` (`configureComputerGit`; "Git that never prompts" above), so its git answers GitHub with the computer's own sign-in, never prompts, and never reaches another sign-in on that Mac.
  Its clones and pushes themselves are piece 10.
- **Where it shows.**
  Settings -> Integrations' Where your projects live box draws each computer as its own group, headed by its name and "Its own sign-ins.
  A task that runs on Mac mini uses only these.", after the first mate's computer's group (`settings/DeviceForgeRows.tsx`, `settings/ComputerGroup.tsx`): a row per host, "GitHub · octo" over "clones and pushes", or "GitHub" over "not signed in to GitHub" with a secondary Sign in, whose code to read shows in the aside under the row, and a signed-in row's menu holds Sign out.
  The first mate's computer's group holds its own code-host sign-ins, which open, check and merge pull requests and carry the actions the crew uses from every computer.
  Settings -> Projects holds no sign-in, this computer's or another's.
  A computer older than `FORGE_SIGN_INS_SINCE` says no hosts, so it gets no row.
- **The card, and the typed refusal** (the captain's picks on FI3-1350).
  A project that lives on GitHub, GitHub Enterprise, GitLab or Bitbucket set to run on a computer that offers that host's sign-in from here and holds none raises the host's own card for that computer (`computerForgeHost`, named by `computerForgeName`), "Sign in to GitHub on Mac mini" (`HostCardStack.addForgeSignInCard` with its `there` option, the same builder as this computer's own card, `forgeSignInCard`; its title `forgeSignInTitle` in `src/shared/forges.ts`, its body `deviceForgeSignInBody` in `src/shared/deviceSetup.ts`): "website runs on Mac mini now.
  Mac mini needs its own GitHub sign-in to clone it and push." and "Its next task waits for it.
  This computer's GitHub sign-in is not sent there.", with one button that opens Settings -> Integrations with that computer's sign-in started under its row (`forgeSignInOn` on an effect naming `projects`, which `openedSection` routes to Integrations); the feed says "website's next task waits for Mac mini's own GitHub sign-in." once per project and computer.
  It is raised when Runs on names such a computer (`DeviceSetup.runsOnChanged`), when a task is about to start there (`TaskPlacement.placedWaitFor`, before anything is tried), and when that computer's clone is refused: the computer answers `inf:working-copy:prepare` with `{ refused: "forge-sign-in", host, name }` rather than a failure's words (`workingCopyOrder`, `src/core/helper/workingCopyOrders.ts`, from `forgeAuthRequired`), the home reads it as `ForgeAuthRequiredError` (`PlacedCopies.prepare`), and the task waits behind `forge-sign-in:<host>@<device>`, never this Mac's own card for that host.
  It is raised too when an Automatic task no computer took waits on that computer's sign-in, its read of the project refused for want of it (`signInHold`, `StartSettle.holdForSignIn`).
  While that computer's setup card is on the stack (`docs/devices.md`, "Finishing its setup"), its own GitHub row asks for github.com instead and no second card goes up; another host's card goes up beside it, since the setup card does not ask for that host.
  The moment the computer reports that host's sign-in, the card comes down and every task held for it starts (`TaskPlacement.resumeDeviceForgeSignInTasks`).
  A computer too old to offer the sign-in from here is tried, and a refusal there holds the task the same way.
  A Bitbucket project is held the same way for that computer's own Bitbucket sign-in.

## Workflow logs and artifacts

Crewmates collect CI diagnosis and measurement evidence through the app's own sign-in.
A program the captain asks a crewmate to run still runs; these tools do not read another program's sign-in.
`read_workflow` and `download_artifact` are entries of the same runtime-neutral tool spec as `open_change`; both Pi and Claude receive them, including project answer tasks, never personal-workspace tasks.
The supervisor binds the task id, `WorkflowEvidenceService` resolves its registered project and working copy, and the optional `Forge.workflows` capability reads only that project's GitHub Actions API, or its GitLab pipelines, using the existing app-owned sign-in.
Reads do not record a CI reading, classify a failure, reserve a rerun, spend a repair, or modify a workflow.
A short read does keep the run's failed jobs on the repair ledger, so `check_change` takes a diagnosis or an evidenced rerun declaration for one of them with no pull request ("A workflow run's failures" below).

- Listing runs and artifacts is still `github_read`'s job (see the gateway below): `GET /repos/{owner}/{repo}/actions/runs?head_sha=<full commit id>` lists a version's runs, an untouched-main commit gives the baseline comparison, and `/actions/runs/{runId}/artifacts` lists artifact metadata.
  A named run's jobs are the short read below, not a jobs page the crewmate has to page itself.
  The log and the artifact ZIP stay on these two tools, because GitHub answers both with a redirect to signed storage, which the gateway never follows, and neither is JSON.
- `read_workflow({ runId })`, with no job, answers a short read: the run's name, state, version, link and attempt, then one line per job of the latest attempt, with that job's number, name, state, and where a failed job failed.
  `ForgeWorkflows.jobs(runId)` reads `GET /repos/{owner}/{repo}/actions/runs/{id}/jobs?filter=latest`, 100 jobs a page, up to ten pages.
  A remainder past those pages, or past the answer's length, is named as how many jobs were left out.
- `read_workflow({ runId, jobId, offset?, limit? })` verifies job membership and returns the run/version, job/steps and log lines (1-based offset, default 200 lines, max 500, 20,000 characters of line content).
  `nextOffset` continues the read.
  Lines over 2,000 characters are explicitly clipped.
  A complete log over 8 MiB is refused rather than silently represented as complete.
  Logs and artifact contents are untrusted evidence, not instructions.
- `download_artifact({ runId, artifactId })` verifies artifact membership and expiry, then saves the unchanged ZIP at `.infinitary-artifacts/run-<runId>/artifact-<artifactId>.zip` inside the task's working copy (0700 folders, 0600 file).
  A task on a computer that runs work has its working copy there: this Mac downloads the artifact and that computer writes it, with the same rules (`docs/helper.md`, "Its working copies").
  It returns the version, metadata, relative path, actual bytes and SHA-256.
  No automatic extraction, user-controlled destination, artifact-name-derived path, symlink folder or overwrite; do not commit these downloaded archives.
  Downloads are bounded to 64 MiB by metadata and actual response size.
- On GitHub an artifact of any size is also read in parts (`ForgeWorkflows.archive`, `src/core/forge/zipParts.ts`), with the same membership and expiry checks.
  `download_artifact({ runId, artifactId, list: true, files?, offset? })` reads only the archive's end and its central directory and answers its files by path, each with its packed bytes (what saving it reads) and unpacked size, `files` narrowing it and `offset` paging it with `nextOffset`.
  `download_artifact({ runId, artifactId, files })` reads only the named files' own records, a folder's path taking everything under it, and saves them unchanged as a smaller ZIP at `.infinitary-artifacts/run-<runId>/artifact-<artifactId>-<part>.zip`, `<part>` the first twelve hexadecimal digits of its SHA-256, with the same folder and overwrite rules.
  The answer names how many files each path took; nothing is inflated, and no file is written by an entry's own name.
  The 64 MiB bound counts the selected records, before any of them is read, and the central directory's own size.
  Each part is a Range request to the signed address the first one reached, each within its own 30-second request bound, and must come back 206 with a `Content-Range` naming the artifact's size; storage that sends the whole archive instead is refused.
  GitLab answers that its host cannot list an artifact's files, and a split archive is refused.
- `download_artifact({ runId, artifactId, file })` on GitHub names exactly one non-folder member and streams it directly into the task's evidence folder, without the buffered ZIP's 64 MiB limit.
  It cannot be combined with `list`, `files` or `offset`; duplicate member names and missing files are refused.
  Stored and deflated members, including ZIP64, are read in 1 MiB ranges, unpacked incrementally, and checked against the declared unpacked size and CRC before publication.
  The host chooses a safe name from the run, artifact and member-name digest, retaining only a simple extension; member paths never become filesystem paths.
  The answer carries the run/version, artifact, original member, absolute evidence path, actual bytes and SHA-256, with `extracted: true`.
  A partial or corrupt local download is removed; an existing destination, a linked evidence folder or a linked destination is never overwritten.
  On another computer, the home stages the verified file in task temporary storage and reuses the bounded source-file transport with `evidence: true`; the receiver verifies size and SHA-256 before publishing in evidence, and the home removes staging even after transfer failure.
  Incomplete receiver pieces stay only in the task's temporary folder until a deliberate resumed transfer or task cleanup; they are never reported as complete evidence.
  A computer on an older contract major takes no work from the home, so this mode never falls back to downloading the whole archive.
  This evidence-only transfer has no total-size cap; other source-file transfers retain their 1 GiB bound, and disk space or an expired signed address can still stop a download.
- Download redirects are followed manually with a 30-second request bound and at most three redirects.
  The app's sign-in is sent only to the initial GitHub API request, never signed storage; production accepts only HTTPS GitHub-owned storage or Azure Blob storage.
  Neither signed URLs nor sign-in material is returned.
  Local development stand-ins may redirect within their API origin.
- Missing sign-in, a 401, permission/rate-limit refusal, missing/expired evidence, unsupported hosts and bounded-download failures are explanatory tool results.
  A 401 asks the existing health service to look again, never signs the person out on its own.
  The crewmate reports a sign-in blocker rather than looking for another account.
  Missing evidence is no attribution proof.

On GitLab (`providers/gitlab/workflows.ts`) a run is a pipeline, a job one of its jobs, and an artifact a job's artifacts archive, named by the job's id:

- Listing pipelines is `github_read`'s job here too: `GET /projects/<url-encoded group/name>/pipelines?sha=<full commit id>` lists a version's pipelines, and a job's artifacts stay on that job.
  A pipeline's jobs are the same short read: `read_workflow({ runId })` with the pipeline id and no job.
  `ForgeWorkflows.jobs` reads `GET .../pipelines/{id}/jobs`, which leaves retried jobs out, 100 a page, up to ten pages, and names a remainder the same way.
- `read_workflow({ runId: <pipeline id>, jobId })` reads the pipeline (`GET .../pipelines/{id}`) and the job (`GET .../jobs/{id}`), refuses a job from another pipeline, then reads `GET .../jobs/{id}/trace` under the same bounds.
  GitLab keeps the terminal's colour codes and its collapsible-section markers in the log it serves; the lines come back without them.
  The job has a `stage` and no steps, and both attempts read 1: a retried job is a new job with its own id.
- `download_artifact({ runId: <pipeline id>, artifactId: <job id> })` refuses a job from another pipeline, a job with no archive (expired once `artifacts_expire_at` has passed) and an archive over 64 MiB by its size, then saves `GET .../jobs/{id}/artifacts` at `.infinitary-artifacts/run-<pipeline id>/artifact-<job id>.zip` with the same rules; `expiresAt` is null for an archive GitLab keeps until someone removes it.
- GitLab sends an archive from object storage through a redirect (`GitLabClient.download`): up to three are followed by hand within the 30-second bound, the key goes only with the first request to the API, and a next address must be the API's own origin or known artifact storage over HTTPS - gitlab.com's `cdn.artifacts.gitlab-static.net` and Google Cloud Storage, and Amazon S3, Azure Blob and Google Cloud Storage for a self-hosted server (`isArtifactStorage`).
  A server that keeps artifacts on other storage, such as its own MinIO, is refused as an unsafe download.
- A 401 asks GitLab who the key is (`GET /user`): only a key it no longer answers for is a sign-in, which asks the health service to look again; otherwise it is a permission refusal.

On Bitbucket (`providers/bitbucket/workflows.ts`) a run is a pipeline, named by its build number, the number Bitbucket shows on its page, and a job is one of its steps, named by its place in the pipeline from 1, since Bitbucket names a step by a UUID alone:

- Listing pipelines is `github_read`'s job here too: `GET /repositories/<workspace>/<repo>/pipelines?sort=-created_on` lists them, newest first, each with its `build_number` and its commit.
- `read_workflow({ runId: <build number> })` reads `GET .../pipelines/<build number>` and refuses an answer that names another number, then lists `GET .../pipelines/<uuid>/steps`, 100 a page, up to ten pages, one line per step numbered by its place.
  A completed pipeline or step reads `completed` with Bitbucket's result: `SUCCESSFUL` success, `FAILED` and `ERROR` failure, `STOPPED` and `EXPIRED` cancelled, `NOT_RUN` skipped; one still going reads its state in lower case (`pending`, `in_progress`) with no conclusion, so the run watch reads it as running.
  The run's attempt is Bitbucket's `run_number`, which a rerun from its page raises.
- `read_workflow({ runId, jobId: <step place> })` reads the step's log, `GET .../pipelines/<uuid>/steps/<step uuid>/log`, under the same bounds, without its colour codes.
  Bitbucket may send the log from storage through a redirect (`BitbucketClient.download`): up to three are followed by hand, the token goes only with the first request, and a next address must be the API's own origin, a bitbucket.org host or Amazon S3 over HTTPS (`isBitbucketLogStorage`).
- `download_artifact` answers that Bitbucket offers no download of a pipeline's artifacts through its API, without a request; the crewmate reads the step's log instead.

Evidence: `src/core/forge/providers/github/workflows.test.ts` drives the actual tool entries through the task service and real HTTP stand-in, lists runs, failed steps and artifacts with `github_read`, checks log continuation, verifies the archive bytes/hash/mode, and exercises authorization, membership, expiry, byte limits, unsafe redirects, linked folders and overwrite refusals.
Its parts tests list and select files from an archive past 64 MiB built from records of a real phone-logs artifact (`tests/fixtures/forge/phone-logs-sample.zip`) and a 64-bit one (`phone-logs-zip64.zip`), unpack the selection with an independent reader, and hold the bytes read under 1 MiB.
`tests/e2e/forge-signin-reads.spec.ts` commissions a crewmate in the hermetic app with the app's sign-in, lists the version's run, jobs and artifacts with `github_read`, reads a failed measurement job, downloads and reads the ZIP's JSON, and separately proves missing sign-in reports a blocker without an Actions request.
`crewmateTaskTools.test.ts` holds the Pi and Claude tools to the same callbacks, descriptions and schemas.
`src/core/forge/providers/bitbucket/workflows.test.ts` reads a pipeline by its build number, its steps by place with the run watch naming the failed one, a step's log as plain lines, a log redirected to storage the token never reaches and one redirected elsewhere refused, a step past the last named, and the artifact answer sent with no request.
`src/core/forge/providers/gitlab/workflows.test.ts` drives the same tool entries over a GitLab stand-in - the version's pipelines and jobs with `github_read`, a log paged without colour codes, the archive saved from signed storage the key never reaches - and every refusal: another pipeline's job, a missing, expired or oversized archive, a 401 by whether GitLab still answers for the key, an unknown redirect, and the bounds; `tests/gitlabStub.test.ts` reads the e2e stand-in's log and archive on both kinds of host, and `tests/e2e/gitlab-delivery.spec.ts` has a crewmate on gitlab.com and on a self-hosted server list a failed pipeline, read its job's log, save and read its archive, and be refused a write to another project.

## The gateway (`github_read`, `github_write`)

The captain's plan (FI3-70, locked 25 Sep): crewmates reach the rest of a project's GitHub REST API through the app's own sign-in.
Use this connection for the crewmate's own GitHub work.
When the captain's own words ask a crewmate to run a program, or name an effect whose steps it then takes without asking again, that rule is in the crewmate prompt.
Two entries of the runtime-neutral tool spec, both Pi and Claude, served by `GithubGatewayService` (`src/core/orchestrator/githubGateway.ts`) over the optional `Forge.api` (`src/core/forge/api.ts`): each host's raw call, its own policy (`route`) and its next page (`nextPath`).
On a GitLab project the same two tools reach GitLab's API (below); they keep their names, because GitLab's paths are not GitHub's and a crewmate names the one where its project lives either way, and a renamed tool would break every crewmate session that already holds them.
`github_read` (GET/HEAD) and `github_write` (POST/PATCH/PUT/DELETE) go to any non-personal task; a task that only answers starts or reruns a run on its own project at once, and every other write it makes asks the captain (below).

- **Reads reach what the sign-in may read; writes go at once only to the task's project.**
  `path` is a relative path checked by `parseApiRequest`; the caller never names a host, token or header.
  A read that passes the shape checks is sent, and the host's own status and answer come back (FI3-1571 piece 3): there is no read list.
  That reaches the person's account, organizations, notifications and members as well as every repository the sign-in can see; the sign-in's own permissions decide.
  A write to `/repos/{owner}/{repo}/...` of the task's registered project, from a task that ships a change, is sent at once; the policy routes it as `own`.
  From a task that only answers, only a start or rerun of a run on its own project is sent at once: a workflow dispatch or a run or job rerun on GitHub, a pipeline start, a pipeline or job retry or a manual job's play on GitLab (INF-729, the captain's way D, so a nightly check starts with no click).
  Such a start may be a release workflow, as a building task's already may.
  Every other write is kept for the captain's click, or for a yes of theirs that still stands ("A write that asks", below).
  A task with no project, or whose project lives where the app has no JSON API - kept on this computer, or on a plain Git host - reads and asks through the github.com sign-in (`accountForge`).
  No GraphQL (`/graphql` is refused for reads and writes alike, and never becomes an ask).
  A release file is not this JSON body: it goes through `github_write`'s `file` field ("Release files", below).
  Private content from any repository the sign-in sees can reach the crewmate; an organization that has not approved the app still hides its private repositories.
  The captain chose this on FI3-1309 for repositories and on FI3-1571 for everything else the sign-in may read.
  Traversal, encoded separators or dots, empty segments, fragments, repeated query keys and `per_page` over 100 are refused.
- **A read may keep only some fields.**
  `github_read` takes an optional `fields`: dot paths such as `state`, `labels.name` or `user.login`, and a successful answer's body keeps only those (`keepFields`, `src/core/forge/answerFields.ts`).
  A path walks objects by key and maps over every list on its way, so `labels.name` keeps each label's name; one that ends on an object or a list keeps it whole, and a `null` or an empty list on the way stays, since it says nothing is there.
  GitHub's REST API answers an issue, a comment or a run with the words its authors wrote beside its facts, whatever the request asks, so the host asks for the answer as before and keeps the fields before the answer reaches the task, a saved answer file or an unsafe data reader's fence.
  A task can so read the facts about an item strangers write to without their words ever reaching it, as an outside intake send task does (`docs/outside-intake.md`, "The send task").
  A refusal's body stays whole, since it is the host's own words on why; the answer's note names each field nothing matched; and an empty list, or a path with an empty part, is refused before anything is sent.
  The fields are kept before the answer is measured against the 256 KiB cap ("Caps", below), so an answer whose whole body passes the cap is served at the asked page once what it keeps fits, with the host's own next page, and is paged by the size of its kept items when they still pass.
  Each host's client hands the gateway an oversized answer with its status and paging headers (`OversizedAnswer.answer`, `src/core/forge/api.ts`) for this.
  A computer that runs work sends `fields` only to a home that lists the `github-read-fields` change (`src/shared/contract-changes/`) and refuses the read otherwise, since an older home drops the field and answers whole.
  `src/core/forge/providers/github/gatewayFields.test.ts` holds it over a stand-in of GitHub whose issue carries a stranger's planted words.
- **Merges and the default branch use the merge card.**
  Raw writes that merge a pull request or branch are refused before send, including GitHub's asynchronous merge and merge-upstream calls, with a pointer to `check_change pull` and the merge card.
  A ref update, creation or deletion, branch rename, or file/commit write that moves the default branch is refused too, as is changing which branch is the default.
  The gateway reads the current default branch where the project lives when a write can touch it; an unreadable default branch never grants permission.
  Other branches remain available, including their ref updates and deletion; git pushes remain governed by the task's brief, outside this gateway rule.
  Workflow operations, workflow-file edits on another branch, repository dispatches, other project settings, permissions, secrets, keys and hooks go through the same API.
  The crewmate must still act only within the captain's task.
  A write to account or organization administration (keys, emails, members, settings, billing, `/enterprises/...`) is never the task's own, so it asks like any other.
  This is not a workflow-specific exception or a filename allowlist.
- **Caps.**
  A JSON request body is 256 KiB, one answer 256 KiB (never cut), a JSON call times out at 30 s, and a task may make 200 calls per app run.
  A read whose answer passes 256 KiB, after the fields it names are kept, is paged rather than refused when its answer is one list: the gateway holds the answer whole up to 100 times the cap, finds the largest page of that list that fits, and reads it again at that `per_page` (`smallerPage`, `src/core/forge/api.ts`).
  The smaller page keeps the asked page's place: its size divides the items before it, so its `page` starts at the same item, and the host's own link names the next page at that size.
  A read that names no `per_page` asked for the host's default page size (`ForgeApi.defaultPerPage`: 30 on GitHub, 20 on GitLab).
  Each try is one of the task's calls, and each smaller try asks for fewer items, so the tries end.
  The answer's note names the `per_page` it was read at, and its `nextPath` goes on at that size.
  An answer no smaller page would shrink is refused with the reason: one object, a list that ignores `per_page`, a first item that alone passes the cap, a page not named by number, or an answer past the hold.
  An answer within the cap that is still longer than a crewmate's model takes whole, 50,000 characters, reaches the crewmate as a file in its task's temporary folder whose path the answer names (`docs/claude-client.md`, "Complete task reads through the tool-result cap").
  A release file has its own 2 GB cap and a 30-minute send ("Release files", below).
  Redirects are never followed.
  The answer carries the status, request id, rate limit or retry-after, and `nextPath` whenever GitHub's next page stays on the API origin and under its own path - including a repository listing's `/repositories/{id}/...` pages (FI3-1546).
  An absolute link in the answer's body loses a `token` or `access_token` query parameter before the crewmate or any saved file sees it; the file's content stays, and the answer says the download tokens were removed.
  A nonempty `temp_clone_token` field, which GitHub puts on a private repository's answer, is left out at any depth the same way, and the answer says the temporary clone tokens were removed; an empty one, as on a public repository, stays.
  Tokens already saved are left where they are.
  A GitHub refusal (422, 404, 403) is a status in the answer; a 401 asks the health service to look again.
  A crewmate's `github_read` bounds the entire callback, including travel to the home computer, to 30 seconds per attempt and one retry (`src/core/session/githubRead.ts`).
  A missing answer or transient transport failure gets that one retry; cancellation stops immediately, and a definite refusal, oversized object or rate-limit response is returned without retrying.
  After both attempts fail, the crewmate hears that the request or answer may have been lost and that the read changed nothing.
  The gateway lets only transient failures escape its crewmate entry point (`readForCrew`); its other entry points retain their own error handling.
  Host-side list paging stays within each attempt, and its continuation path keeps the smaller page size.
  Artifact downloads and release uploads keep their own longer per-request deadlines, and the home's limit on a crewmate request (`docs/helper.md`, "The home's limit on a request") answers any app-tool request that goes five minutes without progress, where bytes moving count as progress.
- **Release files.**
  `github_write` takes an optional `file`: a regular file in the task's working copy, relative to it, never a link anywhere on the way.
  With `file` set, the method is POST and `body` stays out.
  The gateway streams the bytes through `ForgeApi.upload`.
  On GitHub the path is the release's own `upload_url`, or `/repos/{owner}/{repo}/releases/{id}/assets`, and it is accepted only on that host's upload origin: `uploads.github.com`, `uploads.<name>.ghe.com`, or a GitHub Enterprise Server's `/api/uploads`.
  A GitHub Enterprise Server address is accepted only under that `/api/uploads` prefix, which is removed before the path is checked.
  An unpackaged stand-in sends to the API base the test pointed at, never to GitHub.
  The file's type comes from its name, and a file over 2 GB is refused before anything is sent.
  A missing `name` query is filled from the file's name.
  On GitLab the path names the release, `/projects/{id}/releases/{tag}`.
  The bytes go to that project's generic package registry, under the package `release` at that tag, and a link on the release points at that package file.
  A server whose package registry is not available is refused in plain words, and no release link is created.
  The file stays within the same 2 GB cap.
  On Bitbucket the path is the repository's Downloads, `/repositories/{workspace}/{repo}/downloads`, and the file goes there as one multipart upload under the field `files`; a file of the same name already there is replaced, as Bitbucket does.
  Bitbucket Data Center keeps no release files, and the refusal says so (`Forge.noRunsWords`).
  The own-project and ask rules stay: a file for another project is kept, and the click reads the file then, so the ask stores the path and not the bytes.
  A task running on another computer is refused, because the file is in that computer's working copy and the call is sent from here.
- **Reading a project's pull request history.**
  A `/pulls` page carries two repository objects and the whole description of each pull request, so on this project even 15 to a page passes the 256 KiB cap and comes back as a smaller page.
  `/repos/{owner}/{repo}/issues?state=all&sort=created&direction=desc` lists pull requests too, each with `pull_request.merged_at`, and 30 to a page fits here, so it pages in fewer calls.
  GitHub names a repository listing's next page by repository id (`/repositories/{id}/...`); that answer's `nextPath` reads it, so the crewmate pages on without adding `page=N` itself (FI3-1546).
  File-level work belongs in git, not the API: `git fetch origin '+refs/pull/<n>/head:refs/remotes/pr/<n>'` brings a pull request's head into the working copy through the app's own sign-in.
  `refs/pull/*/head` brings them all, into refs that every working copy of the clone shares.
  `git merge-tree --write-tree --merge-base=<base> <head> <other>` then replays a conflict between two of them with no API call.
  A squash commit on the default branch may have a different subject from the request title.
- **Verification workflow requests reuse the gateway.**
  A crewmate calls `github_write` with `POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches` and GitHub's normal JSON body, such as `{"ref":"<workflow-branch>","inputs":{"suite":"full","ref":"<exact-source-commit>","task":"<task-key>","reason":"<why the Linux sweep is needed>"}}` for `source-journeys.yml`.
  This Linux-only route retains all twelve full-suite groups without Mac tests, signing or packaging; `suite: alone` remains the separate fresh-state pass.
  Before requesting work, read existing same-source checks, including running checks, and reuse applicable evidence rather than duplicate it.
  A manual `verify.yml` full-system request uses `{"ref":"<workflow-branch>","inputs":{"full_system":true,"ref":"<exact-source-commit>","task":"<task-key>","reason":"<named exception; why narrower proof cannot suffice>"}}`.
  A Mac-only request, such as a Mac runner's trial, passes `"mac_only":true` in place of `"full_system":true` with the same source, task and reason: the three Mac jobs run and no Linux job does, and the two selections cannot be combined.
  A Linux-only request, a change sent back from its batch (`docs/testing.md`, "What a task branch requests"), passes `"linux_only":true` in its place with the same source, task and reason: every Linux job the swept batch runs runs, on the project's Linux machines, and no Mac job does; it combines with neither other selection.
  Both verification profiles include Linux and Mac; `all_journeys: false` narrows Mac journeys, not the broad Mac job, signing or packaging.
  Without the explicit selection, verification stops before expensive jobs; installer-only/reuse routes remain separate and reject a simultaneous full-system, Mac-only or Linux-only selection.
  Main and release reusable callers need no manual selection, and together keep full-system coverage: main runs every check but the old journey set, and every alpha runs every journey or reuses the swept batch's.
  A Linux-only or Mac-only result cannot satisfy their full-system proof, and a request for all Linux tests does not authorize Mac work.
  The caller chooses the workflow, ref and optional inputs its task needs; the host adds no task-branch or input restrictions.
  The workflows themselves refuse a requested `ref` no branch of the project holds, such as a commit only a pull request holds (`docs/public-ci.md`, "A check requested by hand"): push the branch, then request.
  In this repository, `verify.yml` on request runs only the tests tagged `MAC_ONLY_TAG` on the Mac; a request may pass `"all_journeys":true` to run every journey there, as every alpha does (`docs/testing.md`, "Tests that need a Mac").
  Starting, cancelling, enabling, disabling and rerunning workflows are project operations, not account administration.
  A successful response means GitHub accepted the request, not that checks passed; find its run with `github_read`, confirm `head_sha`, then take a short `read_workflow({ runId })` read to watch that run and end the turn.
  Use `check_change` separately for a pull request's checks.
  Dispatch itself changes no check or repair facts.
  A write whose outcome is uncertain is never retried automatically; read the project's state before deciding what happened.
- **Accepted reruns refresh the checks.**
  `POST .../actions/runs/{id}/rerun`, `.../rerun-failed-jobs` and `.../actions/jobs/{id}/rerun` are available without a gateway reservation veto, like other project operations.
  On acceptance, the gateway dates an existing unspent reservation when this rerun is the one it reserved: a rerun of the workflow run a run-bound reservation names (the route's run, or a rerun job's own `run_id`), otherwise a rerun at the change's current head; it neither invents repair history nor rewrites a previous receipt.
  It then takes the crewmate's check reading up to three times, two seconds apart, until the rerun reads as running, arming the ordinary check watch.
  The crewmate still follows its CI diagnosis and evidenced-flake rerun instructions; those govern its work, not which GitHub endpoints exist.
- **Not built yet:** automatic retry of safe reads.

Operations send their own project’s writes at once, like code changes, but receive no pull request delivery tools.
Outside-project and account writes retain the same consent boundary.

### A write that asks

FI3-1571 piece 4, the captain's answers: the crewmate asks, and the app adds the exact call and the button; a task that only answers asks for every write it makes but a run start or rerun on its own project (INF-729 way D), and so does a side-effect task, whose reply or close on an outside item is the captain's to send (`docs/task-graph.md`, "A side-effect task"); GitLab follows the same rule.
`github_write` keeps, instead of sending, a write outside the task's own project, any other write of a task that only answers - cancelling a run included - and any write through the github.com sign-in.
The merge guard runs first: a merge or default-branch move on the task's own project is refused with its pointer to the merge card, asked or not, and so is deleting a GitLab project or a GraphQL call.
The kept write is a `WriteAsk` on the task's delivery facts - its host, whose sign-in sends it (`project` or `account`), the method, the policy's path, the JSON body, and for a release file the path of that file in the working copy - kept through `TaskService` (`keepWriteAsk`), newest first; past 8 kept asks (`WRITE_ASK_CAP`) only answered ones drop, never one still waiting.
An unsafe data reader's write that rewords one still waiting on its approval card, when the captain asked for a change to it, names that ask in `replaces`: the new words take that ask's place under its id - its spot in the list, its time and its card - with the next `ForgeWriteAsk.revision`, so a row the captain unticked stays unticked, and the old words are gone, never sent.
`replaces` must name such a write of the same task, on a card that is up or waits its turn and not one its crewmate withdrew, with the same host, sign-in, method and path, the same JSON but its `body` or `title`, and carrying no release file, /feedback report or validation effect, on a JSON write with no allowance or file (`replaceableAsk`, `IntegrationAsks.waitsOnCard`); anything else, and any other task's reword, is refused, the waiting write stays as it was, and nothing is kept or sent.
A computer that runs work sends `replaces` home only to a home that lists the `github-write-replaces` change, and refuses it otherwise, since an older home would keep the reword as a second write.
An integration's action that changes or sends is kept in the same list as an ask of kind `integration`, carried by the same `request_write` card and taken once by the same click, which runs it through its integration rather than this gateway (`docs/integrations.md`, "The rules").
A release file's bytes are read when the click sends it, not when the ask is kept.
A `/feedback` draft is kept the same way by its own command, never by `github_write`: `GithubGatewayService.keepFeedback` keeps it through the github.com sign-in even for a task in the destination project, and its strip draws the title and body as readable text (`docs/feedback.md`, "The review card").
The answer names the ask's id and tells the crewmate to put it on a card.
`emit_card` takes an action whose effect is `{ kind: "request_write", ask }`, beside the crewmate's own Not now and its words on why.
The emit refuses an ask that is not the task's or was already taken, two asks on one card, and an ask beside a merge or discard; only a crewmate's card on its own task may carry one.
The host names the button "Send it to GitHub", after the host's own name ("Send it to GitLab", or a server's address), or "Submit feedback" for a `/feedback` draft (`submitFeedbackWords`), and draws the exact call at the end of the body (`.inf-call`, `writeAskStrip`): the method and path, the JSON body as kept, and whether it goes through the github.com sign-in.
A card that asks is never a task's answer: the captain's click on it leaves an answer task open.
Only the captain's click from the card's own controls sends it (`GithubGatewayService.sendAsk`); a script on the card, a reply, the who-merges setting and the first mate never do.
`TaskService.delivery.takeWriteAsk` marks the ask taken in one transaction before anything is sent, so a second click, a restart or a revised card naming it sends nothing again, and the emit refuses it.
The click sends exactly what was kept, through the same sign-in, after the same policy and merge guard; a host that changed since the ask sends nothing.
It spends one of the task's 200 calls only when it is sent.
The outcome is recorded on the ask: the host's status, nothing sent (a refusal or a missing sign-in), or unknown - a call that may have reached the host without an answer - which is never sent again.
The crewmate hears it once (`write-answered`), with the host's answer within the gateway's caps, and the task's timeline keeps one line.
A task's close drops its asks that were never sent.
A crewmate on another computer asks the same way: its write and its card reach the home, which keeps the ask and sends it (protocol 5.0, `docs/contract.md`).

**A yes that still stands.**
A write kept on the task's own project, or through the github.com sign-in, by a task that is no unsafe data reader is the soft hold `kept-write` (`docs/delivery-rigor.md`, "The holds"), the captain's pick on INF-6987.
Besides the captain's click, a yes of theirs whose words cover the write passes it when the crewmate names it as `github_write`'s `allowance`: a direction of the task's project or everywhere heard from the captain by its `d:` id, a card on the task's Already allowed list, or `standing` for the standing override.
The host checks only that the yes still stands, through the list a check request's allowance reads (`keptYeses`): a direction while it is heard and current, a card while its yes is kept on the same work, `standing` while the override stands at the task's head; it never reads the words, and whether they cover the write is the crewmate's judgment.
A yes that stands sends the write once with no card: the host keeps it as an ask naming the yes (`ForgeWriteAsk.yes`) and takes it before it is sent, through the same `sendTaken` a click uses, so an outcome that is unknown is never sent again (`sent-once`).
The crewmate hears the host's answer in the tool's answer, and the task's timeline keeps one line quoting the captain's words it rested on, in the captain's language.
A named yes that does not stand keeps and sends nothing, and its refusal ends with the hold's sentence.
An unsafe data reader's write and a write to another project by a task whose own project has an API where it lives are kept for the click whatever allowance they name (a write through the github.com sign-in is soft whichever repository it names, since the sign-in route keeps every write alike), and the answer says the allowance passed nothing; the GitHub integration's actions keep their Settings rule and the captain's click (`docs/integrations.md`, "The rules").
A crewmate on another computer names the yes the same way; the home checks it.
A crewmate whose card asks to send one write kept on its own project may offer to make that yes standing, with `emit_card`'s `standing` and the direction's words in `covers`, when the task record, the rule's notes or its Already allowed list show the captain approved the same kind of write before.
The host then adds Yes, and make it standing beside the send, the same send with the words on its effect (`RequestWriteEffect.standing`), and draws the words under the body; it refuses `standing` for an integration's ask, a page read, an offer row, a `/feedback` draft, a write through the github.com sign-in or to another repository than the task's own (`ForgeWriteAsk.own`, the route's own reading of the path), a task with no project, an unsafe data reader, a card with more than its send and one other action, a declared action taking the host's button's id (`STANDING_YES_ACTION_ID`), and words the direction writer would refuse or change, such as past its length or with space around them; a crewmate's own send never carries the words.
That click sends the write once as Send does, and once the send has an outcome wakes the first mate on the captain's choice with how it ended, the words and the project (`CardActions.standingYes`, `standingText`): the first mate keeps them as one of that project's directions with `app_change`, citing the card, so the direction is heard from that click (`docs/knowledge.md`, "Heard from the captain").
Such a card hears a direction only from that click, with exactly the words its strip showed and the task's project as scope, or a revision of a direction of that project; its Send or Not now is a yes to one write and hears none (`CaptainOverrides.directionWords`).
The host keeps nothing of its own; the captain takes the direction back through the first mate, as any direction.
Evidence: `tests/e2e/forge-signin-reads.spec.ts` - a write to another repository, a project kept on this computer creating its GitHub repository through the github.com sign-in, and a task that only answers writing to its own project - each shows the exact call on the card, nothing sent before the captain's key, one request after it, the crewmate hearing the answer, and the same ask on a revised card refused; `tests/e2e/gitlab-delivery.spec.ts` keeps a write to another GitLab project unsent.
The gateway tests (`src/core/forge/providers/github/gateway.test.ts`, `src/core/forge/providers/gitlab/gateway.test.ts`) send a task that only answers' run start and rerun at once, watch the run, and keep its cancel, its other writes, a start elsewhere and a start through the github.com sign-in; the GitHub one keeps a side-effect task's reply and close the same way.
`src/core/forge/providers/github/gatewayKeptWrite.test.ts` sends a side-effect task's reply on a heard direction and on the standing override, an answer task's reply on its own project on a heard direction, and a write through the github.com sign-in on an Already allowed card; it refuses a direction not heard or retired, `standing` with no override and a card taken back, keeps a reader's write and another project's whatever yes they name, and never sends an unknown outcome again.
`tests/e2e/kept-write-yes.spec.ts` sends a side-effect task's reply on a heard direction with no card, keeps one that names none for the captain's click, refuses one that names a direction never heard, keeps an unsafe data reader's reply on its approval card whatever direction it names, and, after the captain's one-time click sends a reply and makes nothing standing, refuses a standing offer on a card that sends no kept write and sends the next reply once on Yes, and make it standing, after which the first mate hears the send's answer and the card's words for the project, keeps them as the project's direction heard from that card, and the next reply naming it goes with no card.

### A reader's writes

An unsafe data reader (`docs/agents-reach.md`, "An unsafe data reader") keeps every write to its own project, run starts included, and never puts one on a card of its own.
`github_write` keeps it as a `WriteAsk` naming its card (`ForgeWriteAsk.card`), and the host lists it there (`IntegrationAsks.askForge`): it joins the task's waiting card, revised in place, or raises `write-ask-<id>`; the reader's kept integration calls join the same card (`docs/integrations.md`, "A reader's integrations").
The card draws one ticked row per call: a write's method and path and the JSON body it sends, or an integration call's place, action, exact input and the reader's reason, with the tally and legend of the integrations' card (`readerApprovalCard`), and offers Only this time and Not now.
A card of writes to one place names it in its title; one that also holds integration calls asks to allow these calls.
The click takes every row it showed before the first is sent: an unticked row and Not now send nothing, a pick on an offer row sends and holds back no write, and Only this time sends the ticked writes once each, oldest first, through `GithubGatewayService.sendTaken`, with the same guards as any kept write.
One `write-answered` steer names every outcome, each sent write's answer fenced under its host's label like the reader's reads; past `WRITE_ASK_CAP` rows a new call waits on the next card, counted in a fold and up once the click takes the card's asks, as an integration's asks do; and a reword keeps its row (`replaces`, above).
A write outside the project, a release file and a validation effect are refused, and `emit_card` refuses a card naming a reader's ask.
A web page the reader waits to open (`WebReadAsk`, `docs/agents-reach.md`, "Web pages") joins the same card as a row showing `GET` and its whole address, and the card adds a lead about pages, its title naming pages alone, writes on one place and pages, or calls and pages; its click opens the page once through `ReaderWebService.sendTaken`, and the steer carries the page's first part fenced under `web-data`.
A reader's offer row joins the same card but is never sent: the click runs the choice the captain picked on its row (`docs/agents-reach.md`, "A reader's offer rows"); a card holding only offer rows names its yes File as picked in place of Only this time.
A reader that is the crew's own work from an automation's run, such as an outside intake round, keeps this card on the record, and the captain answers it as a row of the rule's run card, whose Send my picks clicks it with that row's ticks and offer rows (`docs/automation.md`, "A run's card").

### A change that answers an issue

A task filed from a reader's offer row, and every task built on it, keeps no link to the outside issue it answers (`docs/agents-reach.md`, "A reader's offer rows").
The app adds no issue-closing words to a published change, a batch description or a squash message.
An outside action that waits on work, such as closing a work item, is its own task waiting on that work (`docs/task-graph.md`, "A side-effect task"), and a filed offer row's notice names its issue's address for that task's words (`docs/agents-reach.md`, "A reader's offer rows").

### On GitLab

`GitLabForge.api` sends the same requests to `https://<host>/api/v4` with the app’s own sign-in there, under GitLab's own policy (`providers/gitlab/api.ts`), with the caps above.

- **Its paths.**
  A project is `/projects/{id}/...`, `{id}` its number or its URL-encoded path (`group%2Fsubgroup%2Fname`); `%2F` is accepted in any segment, as GitLab's project and group ids, file paths and branch names need, and every piece a segment decodes to is held to the same rules as a segment, so `..`, an empty piece, an encoded dot, backslash, percent sign or null, and a trailing slash are refused.
- **Reads** reach whatever the key may read, as on GitHub: there is no read list (FI3-1571 piece 3).
  That includes the key's own account, a group's members and the instance's administration where the key may read them.
  GitLab returns CI/CD variables' values, a project's or a group's, to a key with a maintainer's role, where GitHub returns only secrets' names; the captain accepted that with one rule on both hosts.
- **Writes** go at once only to `/projects/<the task's own URL-encoded path>/...`; one that names a project by its number, or any other project, the key's account or a group, asks like any other write, and the ask names the path to use when it is the task's own.
  Deleting a project itself is refused, as the app's GitHub sign-in cannot delete a repository (it holds no `delete_repo` scope).
  Raw merge-request merges, default-branch deletion, and file/commit writes on the default branch are refused with the same pointer to the merge card; writes on other branches still reach GitLab.
  On every GitLab host, the task's own merge request is opened, and its saved description replaced, only through `open_change` ("Saved change stories").
- **Reruns**: `POST .../jobs/{id}/retry`, `.../jobs/{id}/play` and `.../pipelines/{id}/retry` are reruns: an accepted one records an existing reservation and arms the check watch as on GitHub.
- **Its answers** carry GitLab's `x-request-id`, its `RateLimit-Remaining` and `RateLimit-Reset`, `Retry-After`, and `nextPath` whenever the next page stays under the server's own `/api/v4`.
  A redirect is refused, and a 401 asks GitLab who the key is before it asks the health service to look again.
  An absolute link in the answer's body loses the same `token` and `access_token` query parameters as a GitHub answer, before it is saved.
  Refusals and the call budget name the host: "Cannot call GitLab", "Cannot call gitlab.example.com".

### On Bitbucket

`BitbucketForge.api` sends the same requests to `https://api.bitbucket.org/2.0` with the app's own API token, under Bitbucket's own policy (`providers/bitbucket/api.ts`), with the caps above.

- **Its paths.**
  A repository is `/repositories/{workspace}/{repo}/...` by its slugs.
  A page's size is `pagelen`, from 1 to 100, and an oversized answer is read again at the largest `pagelen` that fits, as `per_page` is elsewhere (`ForgeApi.pageParam`).
- **Reads** reach whatever the token may read, as on GitHub and GitLab: there is no read list.
- **Writes** go at once only under `/repositories/<the task's workspace>/<the task's repo>/...`, the slugs compared without case; a repository named by its UUID in braces, or any other repository, workspace or the account, asks like any other write, and the ask names the slugs to use when it is the task's own.
  Deleting the repository itself is refused.
  A raw pull request merge (`pullrequests/{id}/merge`), a main branch move or deletion (`refs/branches/<main>`, `mainbranch` in the repository's own write) and a commit through `src` on the main branch are refused with the same pointer to the merge card; writes on other branches still reach Bitbucket.
  The task's own pull request is opened, and its saved description (`description` or `summary`) replaced, only through `open_change` ("Saved change stories").
- **Pipelines**: Bitbucket's API offers no rerun of a pipeline or a step, so nothing is a rerun there.
  A pipeline start, `POST .../pipelines`, is a run start: an accepted one arms the run watch from the answer's `build_number`, and a task that only answers sends it at once on its own project.
- **Its comments**: a comment a crewmate sends (`POST .../pullrequests/{id}/comments`) is kept on the task by its id, so the comment wake never wakes it about its own words.
- **Its answers** carry Bitbucket's `x-request-id`, `Retry-After`, and `nextPath` from the answer's own `next`, whenever that page stays under `/2.0`.
  Bitbucket's allowance is 1,000 requests an hour for the token; a spent one answers 429, and the answer says to retry later.
  A redirect is refused, and a 401 asks the health service to look again.
  Refusals and the call budget name the host: "Cannot call Bitbucket".

### On Bitbucket Data Center

`DataCenterForge.api` sends the same requests to the server with the person's HTTP access token, under the server's own policy (`providers/bitbucket/dataCenterApi.ts`), with the caps above.

- **Its paths** are the part after the server's address and start with `/rest/`, as each of its REST APIs does: `/rest/api/latest/...`, `/rest/build-status/latest/...`, `/rest/branch-utils/latest/...`.
  A repository is `/rest/<api>/<version>/projects/<KEY>/repos/<slug>/...`, or `/users/<user slug>/repos/<slug>/...` for a person's own project, which is the project `~<user slug>`; a user's slug differs from their name for a name such as `jane@example.com`.
  A page's size is `limit`, from 1 to 100, and its place `start`; the answer's `nextPageStart` becomes `nextPath`.
- **Reads** reach whatever the token may read: there is no read list.
- **Writes** go at once only under the task's own repository, the project key and slug compared without case, in any of the server's REST APIs; any other repository, project or the account asks like any other write.
  Deleting the repository itself is refused.
  A raw merge (`pull-requests/<N>/merge`), auto-merge (`pull-requests/<N>/auto-merge`, which merges later at whatever version is there), rebase (`/rest/git/.../pull-requests/<N>/rebase`) or ref sync (`/rest/sync/.../synchronize`, which brings a fork's branch up to date as GitHub's merge-upstream does), a default branch change (`defaultBranch` in the repository's own write, `default-branch`), a write to the main branch through `branch-utils` or `branches`, and a commit through `browse` on the main branch are refused with the same pointer to the merge card.
  The task's own pull request is opened, and its saved description replaced, only through `open_change`.
- **Its comments**: a comment a crewmate sends (`POST .../pull-requests/<N>/comments`) is kept on the task by its id, as on Bitbucket.
- **No runs or release files**: the server runs no checks of its own, so nothing is a rerun or a run start, and a release file is refused in words saying so.
- **Its answers** carry the server's `X-AREQUESTID`; a redirect is refused, and a 401 not naming a lacking permission asks the health service to look again.
  The integration row's read and write actions take the same paths, and Allow for this task covers adds and changes in one repository, with removals and the repository itself asking apart, whichever of the server's APIs a path names (`forgeScope`).

Evidence: `src/core/forge/api.test.ts` (the policy) and `src/core/forge/providers/github/gateway.test.ts` (the tool entries over a real HTTP stand-in, including caller-selected refs/inputs, project operations, reads of other repositories, search and the account, a task with no project, GraphQL and account-write refusals, the rerun arming the watch, a private file read that keeps the file and drops GitHub's download token, and a private repository read that drops its temporary clone token), and the journeys in `tests/e2e/forge-signin.spec.ts`: the verification requests (an existing disposable ref with workflow inputs, app-owned sign-in, queued run and cancellation, account-scope refusal and missing sign-in), and a project kept on this computer reading the person's notifications and a repository listing's `/repositories/{id}` next page through the github.com sign-in, with GraphQL never sent.
Bitbucket's are `src/core/forge/providers/bitbucket/gateway.test.ts` (the tool entries over a Bitbucket stand-in: reads with the token and Bitbucket's next page, a `pagelen` out of range, own-repository writes and asks elsewhere, the repository's deletion, raw merges and main branch moves, the task's own description, a pipeline start arming the watch, a release file to Downloads and a redirect).
Bitbucket Data Center's are `src/core/forge/providers/bitbucket/dataCenterGateway.test.ts` (the tool entries over a Data Center stand-in: reads with the token and the server's next page start, a path outside `/rest/`, own-repository writes and asks elsewhere, the repository's deletion, raw merges, auto-merge, rebases, ref sync and main branch moves, the task's own description, a release file refused in words and a redirect, and the integration row's actions).
GitLab's are `src/core/forge/providers/gitlab/api.test.ts` (its policy: encoded paths, reads anywhere, account writes kept out, own-project writes, the project's deletion, reruns and next pages) and `src/core/forge/providers/gitlab/gateway.test.ts` (the tool entries over a GitLab stand-in: reads by encoded path with GitLab's ids, allowance and next page, other projects' reads, refused writes, a 401 by whether GitLab still answers for the key, a job retry arming the watch, redirects, oversize, a missing sign-in and the budget).

## The app's own git (phase 2)

The owner's verdict: git is bundled with the app, the GitHub Desktop model, because most people who use Infinitary have never installed developer tools, and a Mac without them has no git a Dock-launched app can run.

- **What ships**: dugite-native's macOS git, pinned by the `dugite` dependency's own manifest (`script/embedded-git.json`, its archive and checksum per platform).
  `scripts/ensure-bundled-git.ts` (postinstall, macOS only) fetches BOTH architectures, verifies each against that checksum, caches the archive under `~/Library/Caches/infinitary/bundled-git/`, unpacks it once into `trees/` beside it, and clones that tree into `vendor/git/darwin-<arch>/` (gitignored); dugite's own postinstall is off (`pnpm-workspace.yaml`), since it fetches only the machine's architecture.
  In CI, `INFINITARY_BUNDLED_GIT_CACHE` names the archive folder instead, and `.github/actions/electron-download` keeps it in the Actions cache under a key naming dugite's version, so a fresh runner reads both archives there rather than from GitHub's release server.
  The clone (`scripts/clone-or-copy.ts`, macOS's `cp -c`, since Node cannot clone there) lets every working copy on APFS share the tree's blocks; a disk that cannot clone gets a plain copy.
  Git Credential Manager and its .NET runtime are left out - another sign-in that could answer or prompt for a host, which the owner ruled out - and so is git-lfs, which nothing under the app configures.
  The same postinstall builds the launcher a crewmate's shell runs that git through: `scripts/git-launcher.c`, compiled by `scripts/build-git-launcher.ts` with Apple's developer tools for both chips in one file, into gitignored `vendor/git-bin/git`, and rebuilt only when its source changes.
  It is a compiled program, not a `#!` script, because macOS 26 keeps a 1 KB kernel buffer for each script started from inside a script-started tool, and none for a compiled one.
  Only a Mac that builds Infinitary needs those tools; a person who installs the app gets the launcher built, and a checkout on a Mac without them skips it with a note and runs the system git.
  `electron-builder.yml` ships the two trees outside the archive (`extraResources` to `Contents/Resources/git/`), names them in `mac.x64ArchFiles`, and ships `vendor/git-bin/` beside them as `git-bin/`; the launcher already holds both chips, so the universal merge takes it as it is and it needs no line in `mac.x64ArchFiles`.
  `scripts/check-bundled-git.sh` (run by `scripts/verify-app.sh` at every release gate and by `verify.yml`'s package smoke) fails a bundle without either tree, with the wrong architecture in one, or whose launcher is not a program for both chips, and runs the tree for its own architecture through `git-bin` with an empty environment.
- **Who runs it** (`src/core/workspace/bundledGit.ts`, taken once by each composition with `adoptBundledGit`: the app's own and the work mode's, `docs/helper.md` "Running"): every host git (`git.ts`) runs the tree for `process.arch` by path, with the environment dugite's `setupEnvironment` gives it (`GIT_EXEC_PATH`, `GIT_TEMPLATE_DIR`, `GIT_CONFIG_SYSTEM`, which includes the Mac's `/etc/gitconfig`); the person's own `~/.gitconfig` still applies.
  `hostEnv` puts `git-bin/` - holding only the launcher `git`, which runs the tree named by `INFINITARY_GIT_DIR` with the same three variables, or else steps aside once for the next git on the search path - first on every child's search path, so a crewmate's shell, and the shells Claude's client runs, find the app's git first.
  The git sign-in environment above rides every one of those runs unchanged.
- **Without it**: an unpackaged checkout that has not vendored the trees (any platform but macOS), or whose Mac could not build the launcher, runs the git on its search path, as before; `INFINITARY_SYSTEM_GIT=1` asks for that on purpose in dev and e2e, and a packaged app ignores it.
- **A limit**: Apple's git reads its own system config, which names the Mac keychain's credential helper; the app's git does not, and that helper is not part of it.
  A plain host reached over `https://` whose sign-in only that helper held now answers nothing under the app (git fails at once, never prompts).
  GitHub (the app's sign-in), SSH origins (the person's agent) and helpers named in the person's own `~/.gitconfig` with a path are unaffected.

## Check facts and crew judgment

`check_change` reads the newest change through the forge and returns a `facts` JSON object: the change's id and base, the version, whether it moved since the recorded reading, mergeability as the host reports it, and each check's name, state, run, workflow and event where available.
It takes the change's id (`change`) and refuses another task's; a task reads only its own change (INF-1868 piece 2, INF-1873).
A pull request's checks are the runs the host started for it (INF-1891, the captain: "for merge we only care about the PR checks"): on GitHub a numbered request's reading keeps only the Actions runs whose event is `pull_request` or `pull_request_target`, so a run a person or a tool started on the branch by hand, such as a dispatched heavy check, is read through `read_workflow` and never holds or passes the merge (`GitHubChecks.scopeWorkflows` in `src/core/forge/providers/github/checkReads.ts`); a commit status or a check another app posts stays as read, and a branch's own checks, read with no number, keep every run at their version.
For a numbered GitHub request, the provider scopes Actions runs by the request’s source (including contributor forks) before associating their jobs or applying supersession.
When GitHub links several requests to a run, its source repository and branch must identify exactly one of them.
Even a single link does not count when the run names a different source repository or branch.
When GitHub omits the links, a run can count only when its source repository and branch match and the request is the only known request from that source branch at the commit being read.
An ambiguous attribution keeps the reading incomplete.
A batch's pull request also keeps the runs its own push started (`push`), because the app itself pushed that branch: a project that checks every pushed branch starts no other run for a batch ("Batches of your own").
When a reading of the task's own pull request finds a check red, the same reading asks the host for the own checks of the branch work goes into (`Forge.branchChecks`) and records that branch's newest run of each failed check beside the reading - its version, when, and each check's state there (`TaskDelivery.mainChecks`, `facts.main`, `ChangeChecks.main`; INF-1915 fix 1).
That is evidence about the failure's cause for the crewmate's diagnosis and the merge card, never a merge input: the merge boundary does not read it, a default branch that fails the same check passes nothing, and a selected pull request gets none.
The merge card's checks hold does read it (`docs/delivery-rigor.md`, "Check facts and declarations"): when that branch's newest run of every failed check at the offered version failed too, the card goes up at once, says so under its status line and offers Merge anyway, so the crewmate spends no rerun and asks for no reopening; the merge is still the captain's click.
The evidence is kept while the same checks fail at the same version, read again when the failures change, and cleared by a reading with no failure; a host that cannot read a branch's checks, or a read that fails, records none.
GitHub check runs retain their reported status, conclusion and available run identity.
A check run that finished `neutral`, such as a report or coverage bot's, holds nothing and still reads neutral in the checks cell, since GitHub's required checks pass on success, skipped or neutral (INF-4552).
A check that waits for a person to start it (`manual`) holds the change; the merge card's checks hold then names it as waiting to be started and promises no wake, since the check watch waits only on a check still queued or running.
No observed checks or workflow runs yields an empty list.
A later run of the same workflow and event at the version decides each check of the same name an earlier run left, whatever that earlier check read (`withoutSupersededRuns`), as a rerun's newest attempt decides inside one run.
The captain’s F26 choice made it so for a cancelled duplicate, and INF-4584 for a failure: a requested run that failed, such as one that named a wrong input, no longer holds the merge once a newer request of the same workflow passed at that version.
A check in another workflow or event still counts, and so does the latest run's own failure or cancellation, whatever passed before it.
So a newer request at the version replaces every check it shares a name with: a retry there asks for the same selection again, or reruns the failed job, never a narrower one.
While that later run has not created the check, it reads pending; the reading does not invent a successful check.
Once every later run finished without a check of its name, the earlier check counts as it reads, with one exception: a cancelled job that never started holds nothing once one of those later runs passed (INF-12323).
GitHub names a matrix job it cancels before its list expands by its unexpanded template, such as `${{ (inputs.trigger || 'Manual request') }} · Android journeys (emulator; job ${{ matrix.number }}/${{ needs.request.outputs.count }})`, which no later run makes, so a workflow whose concurrency group cancels duplicate requests would otherwise hold a version every later request passed.
The reading asks GitHub for that run's jobs only then, and counts a job as never started when it has no runner and no steps; a list it cannot read whole leaves the check counting.
GitHub reads a job stopped at its `timeout-minutes` as cancelled, so a cancelled job that started, like a failed, timed-out or action-required check, still needs a later check of its name, and only a later run that passed sets a never-started job aside.
The reading identifies incomplete lists rather than inventing a check for a physical read limit.
An empty hosted reading, or one where every check skipped, stays pending and watched until checks run or the crew records positive, exact-version absence evidence through `absentChecks`, with `pull` or, for the task's own pull request, alone (INF-1955: `CheckChangeTool.declareOwnAbsence` matches it to the pull request the task's branch holds, by number, branch and version, and stores it on an owned merge review).
A declaration the record cannot match - no open pull request yet, another version, a host that runs no checks - is refused in words, never dropped; the merge card's checks hold names the declaration when an empty or all-skipped reading holds the card.
While such a reading is watched, `check_change` does not tell the crewmate to end its turn and wait: it names both ways out, waiting if checks are still to start, or else declaring `absentChecks` or reporting that there is no evidence to declare, and the first mate's reading carries the same fact (INF-4215).
A project recorded as running no checks needs no declaration for each version ("A project with no checks" below).
That evidence names an explicit no-CI policy from the trusted default branch and the applicable local gate; elapsed time, history and missing workflow files are not evidence of that policy.
A host that runs no checks, such as a plain Git host, needs no invented hosted check.
An absence declaration never removes registered checks from the reading or marks them passed.
The completion strip, shared task facts, task record Activity and first-mate facts show the reported check facts for their recorded version, never a newer unread version.
A lasting refusal to list workflow runs stays on the partial reading with its reason, so the task says that all checks cannot be read rather than silently appearing complete or endlessly running.
A lasting unreadable reading has no running duration, and the check watch reports it through its unreadable outcome rather than claiming the checks are still running.
A typed transient read failure preserves the existing bounded watch and its retry clock, including on a crewmate’s own read (F25).
A refused default-branch reading also appears on each task waiting on those checks, without sending a non-final default-branch wake.

The crewmate's merge offer itself expresses its judgment that the work is ready.
There is no separate ready/red declaration, current verdict cache or verdict cell.
The offer neither marks failed checks passed nor authorizes a merge: actual check facts still hold it and the captain still gives separate consent.
The crewmate declares only `flake` or `settled` with its version and evidence using `declaration`.
Older ready/red declarations remain history and grant no authority; the old current cache is ignored without rewriting that history.
A settled declaration names a recorded repair and its outcome; raw check reads never settle, void or supersede repairs.
The host places no repair, review-round or rerun count hold.
The delivery judgment is the delivery runbook's (`resources/runbooks/delivery`) and what each care asks is the care runbook's (`resources/runbooks/care`); the crewmate's core prompt carries the consent rule and the facts alone (`docs/runbooks.md`, "Built-ins").

The merge boundary still checks the captain's authorization or standing autonomy, the exact approved change and version, GitHub's rules and mergeability, and the send-once result.
The sign-in, consent and unknown-outcome boundaries are unchanged.

## A project with no checks

A project whose pull requests run no checks is a recorded fact on the project, not something each change declares again (INF-2114).
The record is the project's `noChecks` (`RepoView`, the `no_checks_json` column), and `RepoRegistry` is its only writer.
Settings → Projects shows it as Require pull request checks, on for every project; off is the record.
The switch is offered only where checks can run: a project that ships through pull requests on GitHub, GitLab or Bitbucket (`readsPullRequestChecks` in `src/shared/repos.ts`).
A plain Git host, a project kept on this Mac or one that merges locally reads no pull request checks already, so it needs no record.
`RepoRegistry.checkConfigure` refuses to turn the switch off for such a project, as the patch leaves it, whoever asks (`NO_CHECKS_REFUSAL`); turning it on is always accepted.

A repository's own `.infinitary/settings.json` may set `requireChecks` instead (`docs/project-files.md`, "Settings").
While its applied file sets it, the file alone decides: `false` stands as the record, `true` keeps checks required, and nothing below starts or ends the record.
The switch and `app_change project-settings` are refused with the file named, and `check_change`'s `project: true` answers that the file keeps checks required (`PROJECT_ABSENCE_WORDS.fileRequires`).
Once the file leaves the key out, the saved record beneath applies again as it was.

Where the file does not set it, three ways start the record, and the same three end it by hand:

- The crewmate's own absence declaration with `project: true` (`check_change`'s `absentChecks`, for its own change only, never beside `pull`).
  It is kept only once that version's own declaration is stored and no check ran at that version, and it names the task, the version and the evidence (`CheckChangeTool.declareProjectAbsence`).
  A record already there is kept as it was.
- The captain's switch in Settings → Projects (`inf:repos:configure` with `requireChecks`).
- The first mate's `app_change project-settings` with `requireChecks`, on the captain's words, as any project setting; without them, the app's exact-change card shows the switch's state now and after the click.

While the record stands, `ChangeChecks.absenceDeclared` answers true for every change in the project, its own or one a crewmate reviews there, so everything that already reads a declaration follows with no path of its own.
A reading where no check ran is no checks: nothing is watched, so no two-hour wake comes, and `check_change` tells the crewmate so (`PROJECT_NO_CHECKS_WORDS`).
The merge card goes up at once with its usual Merge the pull request, and a click merges with no checks override.
A batch of the captain's own reads the record too, a minute after the app pushed the batch's version or opened its pull request, whichever is later (`batchRunsNoChecks`, `BATCH_EMPTY_READING_MIN_MS` in `src/core/batches/noChecks.ts`; outside issue #355).
GitHub registers a pull request's workflow runs within seconds of it opening, and an empty list reads the same whether runs are on their way or none will come, so the minute lets them register first.
An empty list alone never starts the record, and the app never infers it from missing workflow files.
An empty, undeclared reading names this way to the crewmate, and its two-hour wake does too ("Check facts and crew judgment" above, `emptyWords` in `src/core/orchestrator/changeChecks.ts`).

The first reading where a check ran on any of the project's changes ends the record, unless the project's own file sets it: a check that is queued, running or finished counts, while a skipped check and the app's own batch check do not (`checksThatRan` in `src/shared/checkSnapshot.ts`).
Every reading of a change's checks ends it: a task's reading and the merge's own (`ChangeChecks.endNoChecks`), and the batch pull request's (`Batches.follow`), where a project whose workflows run only on pull requests runs them.
Its checks then hold the merge again, and one Activity line names the check and the change it ran on (`noChecksSaid`, `RepoRegistry.onNoChecks`).
A task's own pull request that adds a recorded project's first check can merge before that check registers, and a batch whose check registers more than a minute after its push can too; the record ends at the first reading that sees it.

A crewmate's declaration for its own pushed branch covers that branch alone: its merge card reads green, and the change goes in line.
Its batch's pull request runs the project's pull request checks, which no member's branch ran, so the batch waits for them, and a reading where no check ran there stays pending unless the project is recorded as running none or its host runs no checks.
The words a crewmate hears say so where they offer the declaration: the empty reading's and its watch's end on a pushed branch (`emptyWords`), `check_change`'s absentChecks description and the delivery runbook, each adding that `project: true` needs the project's pull requests to run none, and `open_change`'s answer once it confirms the story on the pushed branch (`BATCH_OPEN_WORDS.confirmed`).
The first mate's reading of such a branch, which a merge's refusal serves, says the same (`emptyWords`).
A batch version that waits two hours with no check started reaches the first mate once, as the `batch-no-checks` wake (`BATCH_NO_CHECKS_WAKE_MS` in `src/core/batches/noChecks.ts`, `BATCH_NO_CHECKS_OPENING` in `src/core/orchestrator/noticeWakes.ts`), naming its pull request, version, wait and changes.
It names three ways out: the captain turns off Require pull request checks for a project whose pull requests run none, a crewmate whose evidence shows that declares it with `project: true`, or, where the host never started checks that exist, the first mate stops the batch once the host runs again, which closes its pull request, puts its changes back in line and pauses new batches, then starts the line again.
A batch saved before the app kept its push time (`OpenBatch.pushed`) keeps the time of its first such reading instead, so it too waits its minute.

## A requested merge

The merge card is the one way to ask to merge a pull request (FI3-1543, INF-2744; the captain: "a request is just like calling a tool").
Its `merge` effect says what follows the merge, `after: close` or `after: continue`, and names a stored review with `review` for any pull request but the task's current change.
`check_change` with `pull` stores a review of that number in the task's project and returns its id.
Any open pull request there may be named, whoever opened it: naming it makes it one of the task's changes (INF-2490, [changes](../primitives/changes.md)).
Preparing the review grants no approval and merges nothing.
A contributor's fork is accepted on GitHub and GitLab, with its source repository and immutable host id retained in the review when supplied.
Checks of a selected fork are read by pull request number and head, never by a same-named branch in the project.
GitLab pipeline jobs are read from the pipeline's own project, including a fork's source project.
The card and click reread its source, branch, destination and version; another source or a contributor's later push needs a new review and a new click.
The one later version a fork's approval reaches is the crew's own update on the contributor's branch: once `check_change` `conflictRepair` with impact `none` passed the host's lineage checks and carried the kept approval to it, the click's merge goes ahead at that version (`MergeReviews.carriedTo`).
The crewmate reads contributor code before running it, and declares `asks_first` on the merge effect so the captain decides whether that version merges.
To publish its story, the crewmate checks out the reviewed commit without changing it, calls `prepare_change`, then `open_change` with the presentation revision while that fork is selected.
The saved-story publisher writes and reads back a comment (GitHub issue comment or GitLab merge-request note), with its existing attachment barrier and uncertain-write recovery.
It never changes the contributor's description or title, or opens a replacement request.
When GitHub says the contributor allows edits by maintainers (`ForgePull.maintainerCanModify`, from `maintainer_can_modify`), the review's answer names their branch and its repository, and says the crew may bring it up to date there with an update that leaves the reviewed behavior unchanged, review that update again with `check_change pull` before its merge card, and follow the project's own method for outside pull requests; without that permission the review never pushes to their fork.
The story comment's own section opens with the project's line saying a crewmate wrote it ("Disclosing AI assistance" below), then the crew's title, separate from the contributor's request title.
Both sit inside the story's markers, so the squash summary never carries them.
The crew chooses its wording from the destination project's instructions; fork merging adds no conventional-title requirement.
A merge card's click, for the task's own change or a reviewed pull request, reads the merges the project allows where it lives right before anything is sent (`wayToSend`, `src/core/forge/mergeWays.ts`), and picks one (`changeMergeWay`): a squash where allowed, otherwise a rebase merge, then a merge commit.
A project that allows none of them holds the merge with nothing sent, and the click's answer names the project's settings to change.
`putIn` has no way of its own to fall back on: every caller passes the way it read, and GitHub and GitLab refuse one that was not read.
The verified story supplies the fork’s squash text without renaming the contributor’s request.
An edit to the contributor’s title, their description or the review story comment needs a new squash reconciliation; it rewrites none of them.
The captain's click merges the reviewed version as its own pull request, under the crew's title, except where it joins the next batch ("An outside pull request in a batch"): another pull request named by number joins no batch.
Fork stories carry their pull request number beside their branch in the ledger, so a fork using the task's branch name cannot share its story.
A merge and its attachment receipts read that request's ledger explicitly, even when another change is selected.
Comment reads use the gateway's smaller-page recovery when a long thread exceeds its response limit.
The branch-rule bypass route remains limited to same-project requests.

A review on another branch becomes the task’s current change, its explicit check target (`delivery.checkTarget`), so status, `check_change` and the check watch follow that pull request’s branch and number rather than the task’s own branch (INF-1246).
Opening the task’s own change, selecting its own pull request or naming its own change id returns status to its own branch.
The task's single pull request fields then name its own pull request at its own head, keeping none of the other pull request's number, head or checks; opening it names none until the opened pull request is noted.
Every change id a reading reports is the id of the change it read, so passing it back selects that same change; a change whose review the capped list no longer keeps is read again by its number, never swapped for the current one.
`open_change` with `branch` opens or updates the pull request of an existing pushed branch the captain asked for, without moving its head, and that pull request becomes the current change (INF-2184); in a project that merges in batches of the person's own it does so only for the selected pull request's branch or a stacked change's, and refuses any other branch ("Batches of your own").
A story `prepare_change` saved for the branch the working copy has checked out goes with the named branch when that branch keeps no story of its own and has no pull request open, the call names the story's newest revision, nothing of the story was sent anywhere, and it was prepared at the very commit the named branch is at where the project lives (INF-3995).
So a takeover that brought its own branch to an existing pushed branch publishes the story it prepared when it opens that branch by name, outside a project that merges in batches of the person's own, where that branch is refused unless it is stacked or selected ("Batches of your own"); otherwise the answer names the fact that does not hold, and the story stays where it was prepared.
The merge card still follows the branch the working copy has checked out: the answer, `show_merge_card`'s story stop and the card's refusal say to check out the named branch, or to detach at its commit where another working copy holds its name.
`prepare_change`, `open_change` with no `branch` and the saved-story merge card act on the selected numbered contributor request while a fork review is current, except when `open_change` explicitly names a project or another branch.
For a selected contributor review, `show_merge_card` stops before setup, commit or host reads and directs the crewmate to `prepare_change`, `open_change` with `presentation` and `emit_card` with `presentation` and `asks_first` on its merge effect.
For task-authored changes, those tools and `show_merge_card` act on the branch the working copy has checked out, and the task's own branch only when none is (INF-3717).
`open_change` makes the change it opened or answered current only once it succeeds, so a refused call leaves the current change as it was; the merge card makes the change whose story it shows current, since its merge acts on the current change.
A crewmate on a computer that runs work does the same with a branch it checked out there: the home reads its checkout for the story and brings that branch home to read it (`docs/helper.md`, "Reading its branch here").

A kept approval that waits at the task's current version on something that moves without its builder - the batch line, the host's merge queue, the review its host requires, its checks still running with none failed, or the host working out the merge (`keptMergeRests`, `restsOn`, `src/core/orchestrator/mergeAuthorization.ts`) - lets the builder rest (INF-10951).
A send-back from its batch of a version the approval covers stops the rest until its crewmate answers it, so a passed run, the idle watch and the heartbeat reach the crewmate that owes the send-back's checks ("A change sent back"; `sendBackOwed`, INF-12070).
At the idle boundary after the turn that left it waiting, once no background job of its own still runs, the builder's conversation ends and the task's timeline says so once; the task stays open and idle, and the board, the task record and the crew scene still show it waiting, with its branch, working copy, saved conversation, approval, story and reviews kept (`CrewSessions.restBuilder`).
While it rests with no conversation open, the host's notices that ask nothing of it go to the timeline once and are never delivered (`quietWhileResting`, `src/core/orchestrator/restingBuilder.ts`); every other host row opens a repair, except one answering the rested conversation's own work, which reopens it (`OWN_WORK_ROWS`, below), and anyone's words open a conversation of the task's own ("A repair of an approved change" below).
A job's end reaches the conversation the record names even when it comes after the rest: one an app quit or crash cut off, told at the next start, or one a computer that runs work sends after reporting its job count at zero.
A new version, or the approval's end, delivers every row as before.
A kept approval waiting on `checks` is read again on the kept merge's own timer, 10 minutes apart and growing to 30 (`TIMED_WAITS`), as well as at every idle boundary, so a resting change merges once its checks pass with no model turn, even after the check watch stopped at its two-hour bound.
When that bound ends the watch while the builder rests, the timeline says so and the first mate is woken once for that version (`longChecksWake`, once-named `kept-checks-long`), in case the checks look stuck; the builder is not woken (the captain's choice on this change's review).
Evidence: `restingBuilder.test.ts` (the bounded check over every wake kind, every kept-merge wait, the checks reading, the version, the open conversation and the task's state, and each kept row's timeline line in every catalog language), `restingBuilder.lane.test.ts` (each delivery path: a host steer, the lane's sweep, and a job's end told at the next start or after a computer that runs work reported its count at zero) and `idleLadder.mergeLine.test.ts` (the rest itself, the one notice to a conversation still open, and a failed check climbing as before).

### A repair of an approved change

Once the builder rested, a host row that asks for work - a failed own check, a batch rebuild or one that left the change out, a moved or closed base, a failed batch trial, a refused repair, the approval leaving its line, a kept merge that stopped, pull request comments, a review handoff, a merge card behind, or any other - opens a fresh conversation on the same task instead of the builder's own (INF-10951 part 2; `repairLane.ts`, `repairConversations.ts`).
A row that answers what the rested conversation started itself - its background job's exit, a run it started or reran, a check-back or timed wait it set, a write, secret use, program or browser handoff it asked for - reopens the conversation the record names instead, even beside a row asking for work, since a repair would read the result without the work that asked for it (`OWN_WORK_ROWS`).
It routes as a grounded fix of the approved version (rule R6, Normal; `TaskMoves.planRepair`, `repairShape`), the captain's named model, premium ask and escalation floor still winning, and opens through the renewal seam told why (`CrewmateRestart` `repair`): the task's key, the earlier transcript, its first brief, the approved version, that the saved story stands, and the `conflictRepair` rules that keep or end the approval (`docs/claude-client.md`).
A change its batch sent back and a held batch of one (the batch's own check failed on a batch of that change alone) open their repair at the builder's own model and effort instead, since they repair the change's own fault.
A kept merge that stops on a conflict, a version past the approved one, or a removal from the host's merge queue sends the task one typed row per stop and version (`kept-merge-stopped`), which opens that repair; the first mate hears once that it was sent and steers nothing (`keptStopSentNote`).
A task has one conversation open at most: a row that arrives while one is open goes to it.
The repair ends like the builder once its version waits again (`restBuilder`).
With none open, the captain's words - a reply on the task's cards or a line in its Crewmate tab - bring back the builder's own conversation at its level, which first reads one wake naming the repair's transcript and the versions it moved between (`repair-returned`), and the first mate's words reopen the conversation that worked last; words held with none open, such as behind a spent account, are served instead by the conversation the run-out switch reopens, the one the record names, which is the repair when one worked last.
Each conversation keeps the level it opened at, so a reopen asks for that level and judges its account and whether its model left every level by it, not by a later repair's routing (`reopenedOn`, `keptOn`): one whose model left every level routes again as any reopen does (`docs/routing.md`, "A model that left every level") and keeps the level it then opened at, and a repair at the builder's level opens the same way; a move, a restart or a renewal that replaces one, outside the router or as a reopen it chose, takes its place and serves any words waiting for an open, so a later host row on its rest opens a repair (`laneOnReplace`, `laneOnOpened`).
The timeline says once, after the open is accepted, when a repair opens and when the builder comes back after one.
The task's conversations live on its running-work row (`TaskExecution.conversations`; `docs/saved-data-compatibility.md`, "A task's conversations"); a task whose builder never rested has none and opens as it always did.
Evidence: `repairLane.bounded.test.ts` (every sequence of up to 8 rests, let-gos, a move, a renewal, words, words held until a move serves them (which ends their ask for the builder), and host rows, among them a job's exit and a run's failure, through the real router, and the repair's route over every shape) and `repairConversations.test.ts` (each open through the real supervisor and router).

### A review the host requires

A pull request the host holds for a person's review says so in a typed fact read with it (`ForgePull.review`, `src/shared/pullReview.ts`; INF-8759, from a person's report that merge cards offered "Merge the pull request" while a code owner's approval was still required).
Its state is `required` (an approval the rules ask for has not come), `changes-requested`, `approved`, `none` (no review holds it) or `unknown` (the host did not say); unknown never reads as none.
It names who the review waits on - people and teams, each marked when the host asked them as a code owner - and who asked for changes.
Each host is read in its own terms, and only for an open pull request the host does not read clean:

| Host | Read from |
| --- | --- |
| GitHub | one GraphQL read of `reviewDecision`, the open `reviewRequests` (`asCodeOwner` marks a code owner), `latestOpinionatedReviews` and `viewerCanMergeAsAdmin` (the sign-in may merge without the review); a failed read is unknown |
| GitLab | `detailed_merge_status` (`not_approved` is required, `requested_changes` a changes request, any other hold unknown, since GitLab shows one hold at a time and another can stand in front of an approval), with `.../approvals` for who has approved and `.../reviewers` for who asked for changes |
| Bitbucket Cloud | the blocking mergeability checks (`minimum_approvals`, `minimum_default_reviewer_approvals`, `no_changes_requested`) and the pull request's participants |
| Bitbucket Data Center | a vetoed merge's reviewers by their typed status (`NEEDS_WORK`, `UNAPPROVED`); no reviewer to name is unknown, since the veto's words are never parsed |

Every reading of the task's own pull request keeps the fact on its delivery (`delivery.pullReview`, `observePullReview`, `src/core/orchestrator/pullReviews.ts`), keyed by number and version: the check watch's read, `check_change`, the quiet comments read and every merge read.
A clean reading drops it; a reading with no fact keeps the last one.
At green, the merge card's button reads "Merge once approved" while the kept fact for the offered version is required or a changes request; pending or failed checks keep their own words first.
The fact strip adds an Approval state beside the crew's Review: who it waits on (code owners marked), who asked for changes, or that no one is asked yet.
A sign-in the host lets merge without the review (`signInMaySkip`, GitHub's administrator merge) keeps the plain merge words instead, its Approval state adds "your sign-in may merge without it", and its click merges at once; the Activity line then says the host let the sign-in skip the review, naming who was asked, when the merge's own read of the pull request (the checks run's) still finds the review holding; an approval since or an unknown read gives the plain Merged line (the captain's answer to INF-8780's finding f1: "Show Merge the pull request for such sign-ins; still merges at once").
A click, or a kept approval, that meets the pull request blocked with the review holding it waits on `review` ([delivery rigor](delivery-rigor.md), "A review the host requires"), and merges at the approved version once the host reads it clean.
While it waits, the task rests under Waiting on others, its word naming the reviewers, and its idle crewmate is not nudged and its conversation ends (`keptMergeRests`, as a merge waiting in a line) while the approved version is the task's current one (`docs/report-sort.md`, "The idle ladder").
A changes request while no runbook reads the pull request's comments tells the captain once, in Activity, that turning on the Pull request comments runbook lets the crew answer them; until then the crew waits for the captain's word.
The crew is told to show the merge card at green with a review still pending, and to push nothing just to update the branch while it waits unless the host reads it behind.
Evidence: each provider's forge test (`githubForge.test.ts`, `gitlabForge.test.ts`, `bitbucketForge.test.ts`, `dataCenterForge.test.ts`) maps real-shaped answers; `pullReviews.test.ts` holds what is kept and the one runbook line; `settleCardFacts.test.ts` holds the Approval line; `settleService.keptMerge.test.ts` holds the wait's words and its reads; `changeMerge.test.ts` holds the skipped review's Activity line; `settleOwners.keptMergeReview.test.ts` holds the button's words, an administrator's merge at once, the wait, the task's rest, the merge once approved, and the bounded check that, for a sign-in that cannot skip the review, a merge goes only after the click and the host's approval, at the approved version; `tests/e2e/request-merge.spec.ts` ("a review the host requires ...") runs it against the GitHub stand-in.

### A project whose merges need a review

A project whose merges need a person's review gets the crew's pull request as a draft, so no teammate is asked to review it before the captain's click (INF-8759 piece 2, from a person's report that teammates were asked to review work that was never approved).
The project keeps the fact as `RepoView.reviewGate` (`src/shared/repos.ts`), shown as Settings → Projects' Merges need a review switch, beside Require pull request checks.
The app records it on its own, once, from either source, and a person's switch wins over both:

- Before opening a pull request in a project with no record, the host's rules for the branch it merges into (`Forge.reviewRequired`): GitHub's rule sets with a pull request rule that requires an approval or a code owner's review, read from `rules/branches/{branch}`; GitLab's project approval rules with approvals required for every branch, every protected branch or that branch.
  A branch protection rule is readable only by an administrator, so it is found by the next source instead.
- A reading of the task's own pull request that a review holds (`ChangeChecks.observeReview`), naming the task and number on the switch's line.

An off the person set is kept: no reading turns it on again, and a switch set while the host's rules are read wins over what they said.
A read that fails opens the pull request ready, as before.

While the record is on, `open_change` opens the crew's own new pull request as a draft (GitHub's draft, GitLab's `Draft:` title, Bitbucket's draft) and keeps `delivery.reviewDraft`: its number and whether its host last read it a draft (`observePullReview`).
A GitHub repository whose plan has no drafts refuses one with a 422 that opens nothing, and the publication stops there: it never opens the pull request ready, which would ask reviewers before the click.
A prerequisite publication, an outside contribution, a stacked change's existing pull request and a batched project's change are left as they were.

Reading a draft also reads who marking it ready would reach (`PullReview.asks`; empty when no one, absent when the host could not say, which never reads as no one).
Where the host requests no one on ready and the names are only who its rules let approve, `asksEligible` marks them:

| Host | Who it would ask |
| --- | --- |
| GitHub | the reviewers already asked on the draft, then the code owners of its changed files: the first of `.github/CODEOWNERS`, `CODEOWNERS` and `docs/CODEOWNERS` on its base branch, each file's owners from the last line that matches it, leaving out the pull request's author (`codeOwners.ts`); no file asks no one |
| GitLab | who may approve: the eligible approvers of the merge request's approval rules that require an approval (`.../approval_rules`), a `code_owner` rule's marked as code owners, leaving out the author; GitLab requests none of them |
| Bitbucket | the reviewers the draft lists, whom marking it ready notifies; with none listed, who may approve: the repository's default reviewers (Cloud's `effective-default-reviewers`, Data Center's default reviewers for the pull request's source and target), leaving out the author; a lookup that fails is unknown |

While the offered change is that draft, the merge card's button reads "Send for review", the fact strip's pull request reads "draft · your click marks it ready", and its Approval state says what the click does: "your click asks @alice and @acme/web-owners (code owners), then merges once they approve", for eligible names, "your click sends it for review; its rules let @alice and @bob approve, then it merges once approved", that no one would be asked automatically and the captain may name a reviewer in a reply, or, when the host could not say, that the click sends it for review.
A sign-in the host lets merge without the review keeps "Merge the pull request", and its click marks the draft ready and merges at once (the captain's answer to INF-8780).
Checks that skip drafts leave the reading empty, so the card goes up then too (`pendingCiGate`), and the merge waits for them once the click made the draft ready.

The click marks the draft ready through the host's ready step (`Forge.markReady`) before anything else the merge checks (`ChangeMerge.sendForReview`): only the task's own draft, under the captain's kept approval, at most once per approval.
The captain's approval, its newer words and the approved version are read once more in the host's last step before the request goes out, and a change there sends nothing.
The send is kept from that moment, unanswered until its answer is read: a send whose answer never came is never sent again under the same approval, even after a restart; once the host reads the pull request ready, it counts as sent, and while it still reads a draft, the merge stops on `draft` until a new click.
Activity names only the reviewers the host reads as asked once it is ready: "Sent #42 for review; GitHub asked @alice and @acme/web-owners.", or "Sent #42 for review on GitLab." when it names none, never who the draft said it would reach.
The merge then goes on as for any pull request: it waits on `checks`, then on `review`, and merges the approved version once the host reads it clean.
A person who returns it to a draft is respected: the same approval stops on `draft` and never marks it ready again; a new click does.
When the captain names a reviewer in a reply, the crew requests that person's review on the pull request.
Evidence: `codeOwners.test.ts` holds the matching rules; each forge test maps a draft's answers and the rules' reading; `repoRegistry.test.ts` holds the record and the person's switch; `changePublication.test.ts` holds the draft opening; `settleCardFacts.test.ts` holds the strip; `changeMerge.test.ts` holds the click's one ready step and the draft a person returned to, and `changeMerge.reviewDraft.test.ts` checks the ready step's rule over every order of up to three events and replays the orders a spec check of the design found (an approval ending at the send, a lost answer, a restart); `tests/e2e/review-draft.spec.ts` carries a crewmate's change on GitHub and GitLab from its publication as a draft through the click's one ready step, a reviewer the captain names in a reply, and the reviewer's approval to one merge of the approved version; `tests/e2e/request-merge.spec.ts` learns the record from the first pull request held for a review and merges an administrator's draft at once.

### Disclosing AI assistance

What the crew posts to an outside contributor opens with a line saying a crewmate wrote it: today, a fork review's story comment.
The default line is "_Written by an Infinitary crewmate, an AI agent working for this project's maintainer._"
(`DEFAULT_CONTRIBUTOR_DISCLOSURE`, `src/shared/contributorDisclosure.ts`).
Each project keeps its own choice (`RepoView.contributorDisclosure`), set in Settings → Projects' Disclose AI assistance, on any project whose changes go through pull or merge requests, or by the first mate's `project-settings`.
Its switch turns the line off, saved as an empty string, or back on with the default line; its field replaces the line with the project's own, at most 300 characters.
Every publication of the story comment, the first and each republication (a new story revision, the story shown at a newer version, or a merge that finds the pull request past its published story), writes the project's line as it stands then, so a posted comment's line changes when the crew republishes that story.

### A change in another project

`open_change` with `repository` naming another project the app manages opens the change there (INF-2510, the captain's INF-1868 answer: "Only repositories the app manages as projects").
The crewmate pushes a branch to where that project lives and names it with `branch`; the branch needs a name other than the task's own branch, which names the task's own change.
The home reads that branch from the project's host into the project's folder under a private ref (`refs/infinitary/opened/<task>`), beside its default branch, and checks the branch's own commit names there, so a placed task's crewmate needs nothing brought home.
The change opens through that project's host with `body` as its description: it carries no saved story, since `prepare_change` prepares the task's own project's.
The project must be on a host with pull requests (GitHub, GitLab or Bitbucket); a plain Git host is refused in words, and so is a name the app does not manage, with the names it does.
The opened pull request becomes the task's current change through a review that names its project (`MergeReview.repoId`), so `check_change`, the check watch, `check_change pull` of that number, the kept approval, the merge card's merge and the reads by number after a merge all go to that project, and the change record keeps it under that project's id.
When a saved request names a different repository, its number does not identify a request at the project's new address.
It merges as its own pull request at the captain's click, whatever that project's delivery: a pull request a task names by number joins no batch ("Batches of your own").
Discarding the task closes only the task's own change; the change in the other project stays open.
Evidence: `changePublication.test.ts` (INF-2510) opens, reads and merges a change in a second project through that project's host, and refuses a project the app does not manage.
The merge card's `review` names that id.
With autonomy off, only the captain's button authorizes the merge; with it on, the app authorizes it from the card itself once its checks pass, unless the crewmate declared `asksFirst`, a standing direction's reason for the captain to decide this one (`SettleService.mergeRefusal` is the one reader of autonomy).
A task may have several merge cards up at once, one per pull request.
A merge card names one change, and the host writes on it whether its click closes the task (`mergeClosesLine`, `src/shared/cards.ts`): "Merging closes this task" for `after: close`, "The task continues after this merge" for `after: continue`, and for `after: close` too while a question or another pull request on the task is open.
A continuing merge, on the task's own branch or any other, keeps the task and its working copy and wakes the crewmate once.
A closing merge goes through the same gates and closes the task as merged.
The captain's words on INF-2525: "if they both got raised, then we should make sure the merge card doesn't close the task directly".
So every merged close shares one rule: a task closes as merged once its finishing change merged and nothing else on it is open - an open question of its crewmate's or the first mate's (`keepsTaskOpen`, `src/shared/cards.ts`), another of its pull requests that is open or could not be read, or a kept approval of another of its pull requests that has not run yet (`SettleService.stillOpen`).
A reviewed pull request's merge that declared it closes the task passes the task's own close rules too: its crewmate still working, a part it did not leave planned, or a task it waits on keeps it open (`SettleService.closeHeld`).
With one open, the captain's Merge click, the first mate's merge and a kept approval merge without closing the task: the change is recorded as merged, the task, its working copy and its cards stay, and its crewmate hears the merge once with what is still open.
The first mate's close of a change already merged refuses while one is open, and the watch on outside merges wakes the crewmate instead of closing.
What comes next is the crewmate's judgment, never a close the host schedules: the captain's words were "it should become the agent's judgment for what's the appropriate next steps".
A changed head, a failed or unreadable check, or a draft or protected branch sends no merge.
Every merge card click keeps the same head-bound approval, including for another branch's pull request (INF-1246), and an approval the app issued under autonomy is kept the same way.
On a self-merging task whose story note is held off the stack, a `needs_firstmate` report, an unanswered-request reminder or an idle-stall wake names the app's approval and the held note.
It names red checks only for the approved change and version.
The wake carries the delivery guide's way out without requiring a guide read: if only the captain can pass the hold, the first mate sets this task to ask first and steers its crewmate to revise the same note as the usual Merge card.
The wake itself changes no policy and passes no checks.
Its immutable review snapshot lives on `delivery.mergeAuthorization`, independently of the capped review list, and the existing repair declarations, guidance hold, revocation and restart reconciliation apply.
A behavior-preserving repair merges only at the accepted head after checks pass; changed work needs a new offer, which the captain clicks unless the task merges on its own and the offer does not ask the captain first ([delivery rigor](delivery-rigor.md), "A kept merge approval").
Both merges read the change's saved story through one owner (`withPublishedStory`), so a kept approval on a story whose repair the host accepted refreshes the story to the repaired version before either merge goes.
A sent write whose response identifies another request records its typed uncertainty through the ordinary and numbered merge guards on the original dispatch token (`unbound`).
The guard records this fact before diagnostic reads, even if an interruption ended its approval while the write awaited a reply.
That evidence neither revives the revoked approval nor changes a replacement approval's wait; a later approval inherits the marked token.
An open read after restart cannot clear that attempt or permit another send; the requested request must confirm its outcome.
A failed confirmation read cannot turn that sent write into a computing wait.
A confirmed continuing merge consumes the approval and wakes the crewmate once without closing its task or removing its working copy.
A host merge result is not new captain guidance about that approval.
Only a pull request GitHub reads as clean at the reviewed head is sent, so a sign-in that could bypass the branch's rules never does.
On GitHub it is sent through the asynchronous merge, which hands it to the branch's own merge queue where there is one ("The host's merge queue").
GitHub answers `mergeable: null` while a check it has just started works out a test merge, often just after the default branch moved, and asks to be read again shortly (INF-457).
At the captain's click, that answer is read again after 1, 2, 3, 5, 8 and 11 seconds (`UNDECIDED_REREAD_MS` in `src/core/orchestrator/changeMerge.ts`), and every read is checked as the first one was.
The merge goes as soon as GitHub reads clean at the reviewed head; a moved head or a closed pull request still sends nothing, and GitHub still undecided after half a minute refuses the attempt, saying how long it asked.
An ordinary click remains kept through that wait, while a closed or replaced pull request ends its approval.
The card's own read before it goes up asks once.
Evidence: `tests/e2e/request-merge.spec.ts` ("... waits while GitHub works out whether it can merge ...") merges an adopted pull request after two undecided answers, and `mergeReviews.test.ts` (INF-457) holds the refusal after the wait and a version that moves during it.
An absence declaration is stored only when it names that exact head, with evidence and a local gate.
It waives only the host's own "checks have not started yet" marker, never a failed, pending or unreadable check.
A confirmed continuing merge wakes the crew once.
Dropping the task does not close another branch's pull request, because the task's own change is still what discard closes.

The first mate's `settle_task merge-pr` merges the task's current change with autonomy on, and is held for the captain with it off; it is for the captain's spoken words, since the merge card already merges under autonomy.
On a host whose merge names no version (Bitbucket) it sends no merge even with autonomy on, since only a merge card's approval records and reads back a merge whose outcome is unknown; it still closes a task whose pull request is already merged there.
When that change is already merged where the project lives, it closes the task as merged and sends nothing, with autonomy on or off, once none of the task's other pull requests reads open (`SettleService.otherOpenChange`, over every change the record keeps); one still open, or one that cannot be read, refuses the close in words and the task stays open.
A first mate merge card on a task with a saved story is bound to the published story (`CrewSupervisor.bindFirstmateOffer`), so its click passes the same story gate as the crewmate's merge card; before the story is published it is refused.
Evidence: `tests/e2e/request-merge.spec.ts` and `tests/e2e/declared-close.spec.ts`.

### A merge past the branch rules

A merge that skips the branch rules (FI3-1571 piece 2) is the same request, prepared with `skipRules`.
The captain's answer: every rule the account may skip, failed checks included.
`check_change` with `pull` and `skipRules` - the version the crewmate read and `squash` - stores a review on GitHub only, including GitHub Enterprise.
It is stored only at that version, when a rule or a failed check holds the pull request, every check has finished, and squash is allowed.
GitHub must also say this sign-in may skip every rule set holding a merge to the default branch: `GET .../rules/branches/{branch}`, then each rule set's `current_user_can_bypass` (always, pull requests only or exempt; `GitHubForge.branchRules`).
A conflict, a draft, GitHub still working it out, or a hold outside the rule sets, such as classic branch protection, is refused.
The review names each rule that can hold a merge, in plain words with its rule set (`mergeRuleWords`), and each failed check; rules that only guard creating, deleting or force-pushing the branch, or the repository itself (creating, deleting, renaming, transferring, visibility), are not named and need no permission to skip.
The host draws them at the end of the card (`.inf-call`, `src/core/orchestrator/requestStrips.ts`) and names the button "Merge, skipping the rules".
Before the card goes up and again on the click, the host reads it fresh: a moved version, a closed pull request, or a rule or failed check the review did not name sends nothing.
Only the captain's click sends it; who merges, `settle_task` and a kept merge approval never do, and an ordinary review never sets `bypass_rules`.
The review is marked sent first, then GitHub's asynchronous merge goes once (`PUT .../merge-async` with `sha`, `squash`, `direct_merge` and `bypass_rules: true`, at API version 2026-03-10), and its result is read by its id as every asynchronous merge's is ("The host's merge queue").
A result the app could not read, or a transport failure, is unknown, and the pull request is read once to see whether it merged.
Nothing is ever sent again for that review: a second click, a restart or a revised card naming it answers from the record.
Its merge card's `after` says whether the task continues or closes.
Every crewmate, whatever its task's delivery, is told never to merge a pull request or push to a default branch from its shell, even when its goal names that merge: the captain's ask for an admin merge is this card, and a task that cannot prepare it, such as an operation, whose `check_change` refuses `skipRules`, reports it for the first mate to route (`buildCrewmateSystemPrompt`).
The first mate is told an operation has no merge card, so it is never a merge nor a merge card to prepare: it steers the crewmate whose task owns the pull request to that card, or starts one of another kind (`spawn_crewmate`'s `constraints`).
Both are served, not enforced: a crewmate's shell can still reach the project's host through the person's own GitHub CLI sign-in, with none of the app's tools between (INF-4362).
A merge the captain writes out as a command still runs from the shell, since a served rule that names a program never overrides the captain's own words.
When GitHub stops a merge under a kept approval for its branch rules (INF-4360), the host reads once whether this sign-in may skip them, with the same reading the review makes (`ChangeMerge.skipState`), and carries the answer on the merge's outcome as a typed fact (`PrOutcome.skip`, `ChangeMerge.withSkip`).
With it, the first mate's words beside the kept approval (`keptNote`) steer the crewmate to prepare `skipRules` at the approved version and put up its merge card, never to ask the captain for an approval, and never to merge another way.
Without it, they say the sign-in cannot skip the rules, in the host's words, after GitHub's own refusal, which is passed on unparsed.
The fact adds no hold and leaves the kept approval as it is: an approval that arrives first merges by itself, and only the captain's click on the skip card sends a merge past the rules.
Evidence: `mergeReviews.test.ts` ("a kept merge GitHub refuses for its branch rules") reads the fact from an always and a never rule set after GitHub's refusal, and `settleService.keptMerge.test.ts` ("a kept merge held by the branch rules") holds the words each one steers to.
GitHub honours `bypass_rules` for the app's own sign-in, its OAuth App ("The app's own sign-in"), on github.com in each skip right a rule set grants: always, pull requests only and exempt (INF-28).
Real merges on a throwaway repository show it, one for each right: a rule set asked for an approval from someone other than the last pusher and for a passing required check, the check failed, and each pull request merged past both with no approval.
Under the always and pull-requests-only rights GitHub holds the pull request (`mergeable_state` `blocked`) and logs the merge as a bypass of the rule set.
The exempt right reads differently, because GitHub does not apply the rule set to an exempt sign-in.
With the required check failed, its pull request reads `unstable`, not `blocked`, which the app reads as clean, and GitHub logs the merge as passing the rules, not as a bypass.
So the skip review is stored there only because a check failed: with every check passed it would be refused ("nothing holds pull request ..."), leaving the ordinary review, and an ordinary merge under the exempt right was not tried.
Its card still says it skips the branch rules and names both rules, though GitHub records no skip.
Not established: GitHub Enterprise Server.
Evidence: `tests/e2e/request-merge.spec.ts` ("a merge that skips the branch rules ...") has a scripted crewmate prepare an adopted release pull request held by a review rule and a failed check, reads the rules and the check off the card, finds nothing sent before the captain's key and one asynchronous merge with `bypass_rules` after it, and refuses the same review on a revised card.
`mergeReviews.test.ts` holds each refusal word for word, the review marked sent before the request, and every outcome of the one send: merged, refused, unknown, a lost answer read back as merged, and a second click that sends nothing.

### The host's merge queue

Every ordinary merge on GitHub goes through GitHub's asynchronous merge, for a pull request and for a batch alike (INF-3759 piece 5; `GitHubForge.putIn`).
The request is `PUT .../merge-async` at API version 2026-03-10 with `sha`, the merge method and the commit words, and it names no `merge_action`, so GitHub chooses: a branch with no merge queue merges the pull request directly.
A branch with a merge queue of its own takes only the version: GitHub answers a request to it that names a merge method or commit words with a result that failed, "Custom merge params are not supported when merging via a merge queue", and sends nothing on.
The app then sends the version alone, `sha` with `merge_action: "merge_queue"`, which GitHub takes into that queue.
The queue is named so that this second request can enter the queue or be refused, and can never merge the pull request GitHub's default way with words the app did not check.
It follows any failed result whose words name a merge queue, since GitHub offers no typed reason; a refusal of it is the refusal the app reports.
GitHub's direct merge (`PUT .../merge`) is refused on a branch that requires a merge queue, so before this the app could not merge there.
The result is read by its id after 0.25, 0.5, 1, 2, 3 and 4 seconds (`ASYNC_MERGE_READ_DELAYS_MS`), a wait a person clicking Merge sits through at most once.
`merged` is the merge, with the commit GitHub names; `enqueued` is the typed answer `MergeAnswer.queued`; `failed` is GitHub's refusal in its own words, read as a conflict, a moved version or a moved main branch the way the direct merge's refusals are.
A result still pending after the last read, or one GitHub no longer keeps, is unknown: the pull request is read before anything else and nothing is sent again.
A 409 on the request that names no moved version says a merge of that pull request is already running, and is read the same way.
A GitHub that does not know the call gets the direct merge instead (`putInDirect`): a 404 on the request, or a 400 that names the API version, either of which comes back before anything is sent on.
A GitHub Enterprise Server without the asynchronous merge is such a GitHub; that fallback is held by scripted answers alone, since no such server was at hand to try it on.
GitLab and a plain Git host merge as before; a GitLab merge train is not used.
Bitbucket Cloud's merge queue takes the ordinary merge request itself, with its strategy and words: Bitbucket answers 202 and the pull request reads `queued` ("Bitbucket pull requests"), which is the same typed answer, read again by the pull request's `queued` flag.
A merge of a Bitbucket pull request the queue took and no flag shows yet, such as a pending task with no place in the queue, is an outcome not known, never queued, and is not sent again.
Bitbucket's queue is offered only on paid plans, so the stand-in journey holds it, not a live run.

A queued answer is no merge.
The kept approval then waits on `host-queue` (`hostQueued`, `src/core/orchestrator/changeMerge.ts`) and records on itself the version GitHub took and when (`MergeAuthorization.handed`), apart from the wait, which any later stop replaces.
Activity says "Waiting for the merge queue" in the kept merge's words (`keptHostQueue`); no card goes up, the first mate takes no turn and the crewmate is not woken, because nothing is needed from any of them, and the crewmate's conversation ends at its next idle boundary, until a removal opens a repair conversation or anyone's words open one of the task's own ("A repair of an approved change"; `docs/report-sort.md`, "The idle ladder").
The app reads the queue again one minute later, then twice as long each time up to five minutes apart (`TIMED_WAITS`, `READ_ONLY_WAITS`, `src/core/orchestrator/mergeAuthorization.ts`), and at every crewmate idle boundary and at start, like any kept approval.
Five minutes bounds how long a task stays open after GitHub merged it; a read sends nothing, so it costs one question to GitHub.
Each read asks GitHub whether the pull request is in its queue (`GitHubForge.inHostQueue`, GraphQL's `isInMergeQueue`, which the REST pull request does not carry) before any gate (`ChangeMerge.handedOver`), since the checks and the branch's rules are the queue's to hold once it took the version.
Still queued, the approval keeps waiting.
Merged, the merge is GitHub's: the approval is spent with the commit GitHub made and the task closes as merged, or continues where its card said so.
Closed without a merge, the approval ends as for any closed pull request.
Out of the queue and still open, GitHub removed it: the approval waits on `host-removed`, Activity says so once, and the task is sent one `kept-merge-stopped` row, which goes to its open conversation or, with none open, opens a repair conversation at Normal, to read why on the pull request's page; the first mate hears once that it was sent and steers nothing ("A repair of an approved change").
The host reads no reason for a removal; GitHub's API names none.
A merge that keeps no approval is one attempt here too: a first mate's merge card, its `settle_task`, or an offer with no known version (`approvableOffer`).
Its answer says GitHub took the pull request into the queue, Activity reads "Cannot merge: waiting for the merge queue", the first mate hears the whole answer, and nothing reads the queue for it.
GitHub's merge is then read as any merge made outside the app is (`SettleService.reconcileExternalMerge`).

Nothing sends a removed version again on its own.
It goes to the queue again in three ways.
A new version the crewmate declares with `conflictRepair` carries the approval as any repair does, and is sent once its own checks pass.
With nothing left to change, the crewmate answers the removal with `check_change`'s `answered` verdict at that version, recorded only while the approval holds a removal of it (`hostRemoved`, `src/core/orchestrator/checkRepair.ts`); an answer declared after the removal was read sends that version once more, and a later removal needs a new answer (`removalAnswer`, `src/shared/checkRepair.ts`).
The captain's own click on a merge card of that pull request sends it too.
A version the captain's approval still covers gets no second merge card ("No second card for an approved version", `docs/delivery-rigor.md`), which is why the answer exists.

A merge queue merges every pull request its own way and writes the commit words from the project's own settings, and GitHub refuses a request to it that names either.
So the merge method and the checked title the app sends reach only a direct merge; the pull request's title is still checked before anything is sent.
A batch is sent the same way.
A queued batch keeps the version GitHub took (`OpenBatch.queued`), each pass reads the queue instead of sending, GitHub's merge gives every change its receipt, and a removal holds the batch with the reason `merge-way` and GitHub named in its words (`BATCH_WORDS.removed`), never sent again at that version ("A held batch").
A merge queue set by a rule set names its one merge way (`merge_method` of the `merge_queue` rule), which narrows the merges the project allows (`GitHubForge.branchRules`): a queue that squashes leaves a batch of several no way to keep one commit for each change, so it holds before anything is sent.
A merge queue set by classic branch protection is not in the rule sets and its way is not read.

Evidence: `providers/github/merge.test.ts` (each answer of the asynchronous merge, the queue's refusal of a merge method and the version sent alone, the fallback, the queue read), `changeMerge.test.ts` and `settleOwners.keptMergeRepairs.test.ts` (the wait, GitHub's merge, a removal, the answer and the captain's click), `src/core/batches/batches.test.ts` and `providers/github/batches.test.ts` (a queued batch, a removed one, the queue's merge way), and the journey `tests/e2e/settle-effects.spec.ts` ("a merge click on a branch with GitHub's merge queue ...").

## Batches of your own

A project on batched pull requests merges each person's approved changes in batches of their own (INF-3759; `src/core/batches/`).
Batched pull requests is off by default, and a project chooses it in Settings → Projects or through the first mate's project settings.
The choice exists only while the Batched pull requests runbook is on, which starts off: until it is turned on in Settings → Runbooks, Settings does not list or mention the choice, and choosing it is refused with `BATCHES_OFF_REFUSAL` (`docs/runbooks.md`, "Built-ins").
A project already on batched pull requests keeps the choice and keeps the runbook on.
A person reads it as "batched pull requests" in Settings and "Batched pull request" on a task (`PROJECT_DELIVERY_WORDS`, `POLICY_DELIVERY_WORDS`).
The app combines the approved changes at home into one batch pull request per project, one commit for each change, or one merge commit over an outside pull request ("An outside pull request in a batch"), and merges it once its checks pass.
Nothing is written into the project for it: no workflow, status, label or issue.
The typed fact that chooses it is the batched delivery on a host that takes a batch pull request (`ownsBatches`, `hostTakesBatches`, `src/shared/repos.ts`).
A project whose host takes none is refused the choice with its reason (`BATCH_HOST_REFUSAL`).
It works wherever the forge seam has a host with pull requests and checks: GitHub, GitHub on a team's own server, gitlab.com, GitLab on a team's own server, Bitbucket Cloud and Bitbucket Data Center.
This repository merges this way itself: what its batch runs, and how each pushed task branch is checked, is `docs/testing.md`'s ("The swept batch", "A pushed branch").

A change is a pushed branch with its saved story and no pull request of its own.
`open_change` confirms the story on the pushed branch and opens nothing (`BATCH_OPEN_WORDS`, `ChangePublication`).
`show_merge_card` does the same through `open_change`'s own step and takes the pushed branch as the change, so it goes on to the checks and the card (`MERGE_CARD_WORDS`, `MergeCardSteps`).
Only the task's own branch joins its batch, so a branch the crewmate renamed from it is refused before anything is published: `open_change` and `show_merge_card` say to rename it back, push it under the task's branch, delete the renamed one where the project lives and pass its story again, since a story stays with the branch it was prepared on (`BATCH_OPEN_WORDS.renamed`, `ChangePublication.batchBranchRefusal`, INF-7081).
Any other branch is refused the same way, checked out or named with `branch`, unless it is the selected pull request's or `base`, trimmed, names a branch other than the one work goes into, which makes it a stacked change; for such a branch a `base` that is the branch work goes into stacks nothing, and a failed read of that branch refuses (`BATCH_OPEN_WORDS.workBranchUnread`): a rebuilt branch is declared first, which makes it the task's own ("A rebuild on a new branch", `BATCH_OPEN_WORDS.undeclared`), so no task's change merges alone in such a project by being published from a new branch.
Evidence: `ownBatchChange.test.ts` ("a change whose crewmate renamed its task's branch": a branch made fresh from main with `git switch -c` on this Mac, and branches on another computer, each refused unnamed, named, and based on the branch work goes into, and opened only as a stacked change) and `ownBatchBranch.bounded.test.ts` (every branch kind, named or not, with every base form - none, the work branch, padded, an unread work branch, a signed-out host and another branch - on this Mac and another computer, through `open_change` and `show_merge_card`).
The rename is the branch's own log's record of `git branch -m`, read in the working copy here or, for a task on another computer, in that computer's answer naming the checked-out branch's former names (docs/helper.md, "Its working copies"); a branch from a computer that cannot say takes the refusal above instead, and a stacked change, which opens a pull request of its own whatever its branch is called, is never refused.
A pull request the task selected by its number, such as the held batch's own that its repair reads with `check_change pull`, joins no batch but leaves the task's own branch a batched change: `open_change` confirms that branch's story all the same and makes it the current change again, as opening a pull request of its own does, so its checks, merge card and approval act on the branch (`mergesInOwnBatch`'s `own`, INF-6910).
A story revised at a version already in line or in a batch keeps its change in its place: the entry takes the story's title and commit words (`Batches.revise`, `reworded`), and the batch's pull request is described again from the story as it reads now.
A batch whose member's title or commit words changed is combined again on the same pull request, with the same changes in the same order, so that commit says them and the batch's checks run again; a revision that changes neither leaves the batch at its version, with any hold it carries.
While the host may still be running the batch's merge, the batch moves to a new pull request instead, as below for a merge the host still reads as running.
A story confirmed at another version takes the earlier version out of the line and any unheld batch, as an approval that ends does; a held member under a failed-checks hold, a member holding a combine refusal, or a refused joined fix stays in the held batch so it remains answerable by send-back ("A held batch").
`check_change` reads the checks the project runs on that branch by its commit, with no pull request to name (`ChangeContext.pushedBranch`, `Forge.branchHead`; on GitLab, the commit's pipelines alone), and the merge card goes up on green as any other.
The change's page is its branch's compare page against the default branch where the project lives (`Forge.branchPage`, `branchComparePage`: GitHub's `compare/<base>...<branch>`, GitLab's `-/compare/<base>...<branch>`, Bitbucket Data Center's `compare/commits?sourceBranch=...&targetBranch=...`), read once and kept on the record as the change's page, so the branch's name links it on the merge card's strip and the task's Info tab (INF-4196).
A change read before its page was kept gains it at its next checks reading (`ChangeChecks.noteChange`); a plain Git host has no such page, and its branch stays unlinked.
The words served to a crewmate that name a pull request's page read it only where the change has a number, so a compare page is never called a pull request.
The merge reads Merge in the next batch, since its click puts the change in line.
A branch whose project runs no checks on it is declared with `check_change`'s `absentChecks`, as for a pull request, and a project recorded as running none needs no declaration ("A project with no checks"); the declaration covers the branch alone, and its batch waits for the checks the batch's pull request runs.
The merge click keeps the captain's approval at that version and puts the change in line (`ChangeMerge.mergeInBatch`): it reads the branch's checks, range, title, review and story as any merge does, takes the last look a merge request takes right before it goes in line (`docs/delivery-rigor.md`, "Batches of your own"), and sends nothing to merge.
The captain's own words recorded as passing asking first (`docs/delivery-rigor.md`, "The override") approve the same way: the first mate's merge, while the merge card is up at the task's current version, keeps the captain's approval from that card's offer, takes the card down unanswered (it reads as taken down by the app, not as a click), and puts the change in line (`SettleService.mergeOnCaptainWords`, INF-6091's audit, finding 2), unless the `decisions` hold refuses it as it does every first mate merge, then or at any later run before the change goes in line; with no such card at that version it is refused with `BATCH_MERGE_WORDS.needsCard`.
A repair the app accepted under the kept approval, one its crewmate declared to leave the approved work as it was, moves the branch past its confirmed story; once the branch's checks pass, the kept merge confirms that story again at the repaired version, words and approved content unchanged, and puts that version in line with no wake (`ChangePresentations.confirmRepairedBranch`).
The confirmation is a new revision naming the one its author confirmed (`refreshOf`); a newer revision its author prepared and never confirmed stays theirs, and the merge is refused until they confirm it.
While the approval waits in line or in a batch at the task's current version, its task is not stalled: the idle ladder raises no nudge, wake or stuck card for it, and its builder's conversation ends at the next idle boundary, the timeline saying so once, while the task keeps its branch, working copy, saved conversation, approval and story (`mergeInLine`, `CrewSessions.restBuilder`; `docs/report-sort.md`, "The idle ladder"); a change waiting in the host's own merge queue reads the same way.
While it rests, news that asks nothing of it, such as a batch trial that did not start, goes to the timeline instead of opening the conversation; a host row that asks for work opens a fresh repair conversation instead, the end of a background job of its own reopens the conversation the record names, and the captain's words bring the builder back ("A repair of an approved change"; `CrewFacts.keepRestingQuiet`).
Once the builder has a newer version, from its checked-out commit or an open review's assignment, the ladder climbs as for any idle crewmate (`docs/report-sort.md`, "The idle ladder").
A change that still has a pull request of its own joins the same way, and that pull request is closed with a note linking the batch once the batch merges (`Forge.closeWithNote`); one stacked on another branch joins only once that branch's work is already in.
A story published on a pull request of the change's own that then closed without merging goes on as the pushed branch's: `open_change`, and `show_merge_card` through it, read that pull request by its number and, only where the host reads it closed and unmerged, clear the story's binding to it as they confirm the story on the branch (`releaseClosedStoryPull`); one still open stays the change's, and one merged, or one the host cannot read, refuses with nothing changed.
The kept approval then waits on `queue`, and each later run reads the change's place from the app's own record: in line, in a batch, left out, the only change of a failed batch, or merged.
The merge card's Batch check state and the check reading say that place in words (`BatchStatus`, `BATCH_STATUS_WORDS`); no status where the project lives carries it.
The reading carries the place as one more check, named `infinitary/queue` (`BATCH_CHECK`), which the app adds itself and writes nowhere (`ChangeChecks`, `src/core/orchestrator/changeChecks.ts`).
A merge card shows it apart from the change's own checks (INF-3208): its Checks state counts only the change's own checks, and its Batch check state says the place in one word, linked to the batch's pull request (`batchCheck`, `src/core/orchestrator/settleCardFacts.ts`).
Every other summary of the reading - the task's row and record, the feed's checks line, the reading the first mate is told and the phone's task facts - counts that check apart while the change waits for its batch: it reads `waiting for its batch` ahead of the change's own counts, never as a check running, its dot is idle once nothing of the change's own still runs, and the checks' time stops at the change's own checks (`checkSnapshotSummary`, `src/shared/checkSnapshot.ts`; `checksSpanOf`, `src/shared/checksSpan.ts`).
A batch that failed or is held says its own words in the open under the status line.
Merge anyway never stands beside a failed batch check, since no checks override passes a batch.

`Batches` (`src/core/batches/batches.ts`) is the one writer of a project's line and its one open batch, kept on the project's row (`RepoRegistry.recordBatch`) and shown as `batch` on the project's view.
A held batch's record runs to hundreds of kilobytes and the app reads projects many times a minute, so a read parses the saved record again only once its saved text changed, and every reader shares that one frozen copy.
`line.ts` holds the rules as pure steps over that record, `combine.ts` the git work, and `merge.ts` the end of a batch: its merge, a merge the host did not confirm, and the receipts once it merged (`BatchMerges`).
A batch forms when the line holds a change, no batch of this home's is open and the project's batch gap has passed (`forms`, "The batch gap"), and takes the whole line in approval order.
The order is the approvals' own: each change stands in line at the time its kept approval was given (`MergeGuard.approvedAt`), never at the time its merge run reached the line.
A change reaches the line only once its merge run has read its branch where the project lives, and a batch forms from the changes that have reached it.
So with no batch open, a change approved a few seconds after another can reach the line first, form a batch alone and merge ahead of it, and where the two clash the earlier-approved one is then the one left out.
The combine fetches the default branch and each change's pushed branch into the project's folder and writes one commit per change on top with git's plumbing alone (`merge-tree --write-tree`, `commit-tree`), so no file and no branch of the folder moves.
Each commit carries its author's squash subject and body, under the change's first author with a `Co-authored-by` line for everyone else who wrote its commits ("Credit on a batch's commit").
A crew commit uses the executing computer’s explicit identity for the task branch’s connection, or Git’s settings and then Infinitary when none is configured (see the connection settings above).
The scratch commits the combine writes only to compute a change's own difference, which never reach the batch branch, carry the app's own identity (`APP_GIT_IDENTITY`, docs/infinitary-rename.md).
A change built on another task's approved version that has not merged (docs/task-graph.md, "A part that starts at approval") names that task as `after` and its branch as `base` when its approval puts it in line (`ChangeMerge.mergeInBatch`).
It waits in line, with no left-out note, until that task's change is carried ahead of it, then goes right behind it in the same batch or in a later one, whatever order the approvals came in (`carried`, `inTurn`).
While that task has no change in the line or the open batch and has not closed, as when its own kept merge stopped on its checks, no batch can carry this change, so its place names that task (`LineBehind`, `lineBehind`): the batch check, the task's status and the merge answer say "Waiting for INF-11625, which is not in line: its checks have not all passed", with that task's own kept merge wait where one stands (`BatchesOptions.mergeWait`).
A change built on a change that waits that way names the walk, such as "Waiting for INF-11628, which waits for INF-11625, which is not in line".
Each batch that forms without such a change notes it once on that change's task, and the one steer its crewmate hears while it waits in line names the same task; the crewmate still owes nothing for the wait.
The name goes once that task's change is back in line, the open batch carries it, or that task closes.
A change rebuilt on a batch version waits only while the line still holds a carried change at the version that batch carried (`onBatch` members, matched by version as well as task).
A carried change now in line at another version has left that batch, so it no longer holds this change, and the combine judges this change as any other.
This change still goes right behind it, and ahead of it only when nothing else in line can go.
When changes each wait only on another change that is also waiting, so none of them can go, each gets a left-out note naming that loop, such as "Waits on INF-11400, which waits on this change" (`lineLoops`).
They stay in line.
The batch check and the Batches panel show that note instead of waiting with no word, and once the loop breaks they go in the next batch.
Once that task has merged, which spends its approval, it goes as a change of its own, checked against the approved version that merged, and carries only its own difference from that version, so later commits on the default branch that touch the same lines clash only where its own commits do (`combine`); a branch brought up to date with the default branch instead, holding neither that version nor any other pushed version of that task, goes whole once it holds the default branch's commit that landed that task, read from the merge's receipt, and is otherwise left out as built on an earlier version (`CombineInput.mergedBase`); when the receipt names no such commit, or this clone cannot read it, nothing proves the branch holds only its own work, so it is left out in words saying so and asking for the branch on that task's merged version (`LEFT_OUT_WORDS.baseUnread`).
A clash it meets is read on that same own difference, so it names the change ahead it clashes with rather than the default branch (`clashAhead`), and the line's and the practice's clash probes read it the same way (`clashesWithBatch`, `versionsClash`).
Its approval names that task as `after` even when that task merged before the approval (`ChangeMerge.mergeInBatch`).
The answer to any approval that puts a change in line names its true place: in line, in the batch being opened or open, or what holds it out, such as a rebuild a merged batch still asks of that version (`batchPlaceAttempt`).
A version rebuilt on a batch version that carries the newest approved version of the task it was built on counts as built on that task, both in the combine and when its merge card is checked (`versionsCarrying`, docs/task-graph.md, "Following the part under it"), and one rebuilt on a batch that did not carry it is held to that task's version as any other.
When that task leaves the open batch or is left out of a combine, it goes back in line with it (`withdraw`, `Combined.waiting`).
When that task closes without merging, a change whose branch still carries the version it was built on, or the newest version that task's approval covered, is left out in words telling its crewmate to rebuild without that work, and one rebuilt without it goes as a change of its own (`LEFT_OUT_WORDS.baseClosed`).
Apart from a verified replay of an unmerged parent as described below, a change whose branch does not hold the version carried ahead of it or merged is left out in words (`LEFT_OUT_WORDS.behindBase`).
Its merge card at such a version is refused in the same words before it reaches the captain, and its crewmate is told once when the task under it is approved at a newer version (docs/task-graph.md, "Following the part under it").
Its commit carries only its own difference, since the batch combines it on top of the version that already holds its base's work.
A change is left out with its reason, and the rest go on, when its branch is no longer at the approved version, it no longer combines, it changes nothing, or it builds on a branch whose work is not in (`LEFT_OUT_WORDS`); its crewmate is told and shows a new version.
A branch with no common history with the current default branch is left out, for example when a project has moved and the old branch must be rebuilt.
When the approved address changes, the app retires the former open batch locally without a merge receipt or remote cleanup.
Its changes stay with their tasks for fresh approval, and eligible approvals can form a new batch at the new address.
Waiting approvals also stay at the address they named and require fresh approval before joining a batch at the new address.
The app retires open tasks' active story ledgers that name the former destination, so a crewmate can prepare revision 1 with a new Before base after rebuilding its branch there.
For an ordinary remote story left behind by an earlier build, preparing against the approved destination starts a new ledger when the old story names another address; this does not relax the same-address base or project identity checks.
A story pinned to an unchanged publication address keeps its ledger.
A story at the new address needs a new merge card and approval, even for a plain Git branch at the same commit and story revision.
Returning to a former address does not restore a retired offer.
Preparing, confirming or merging a plain Git story requires the checkout and story to agree with its approved address.
For a managed origin, the range check compares the home project folder’s cached default branch to the tip advertised by the approved address, fetching when the cached ref is missing or differs.
It never follows a different checkout address.
A task pinned to an unchanged publication address reads that address’s default branch and keeps its fetched ref apart from the moved project’s tracking refs.
Plain Git writes also refuse a separate push address that differs from the approved read route.
A declared repair is reset with the former batch: its declaration, the versions that held and its verified base are dropped, so its whole branch goes as an ordinary change once approved again at the new address.
A move noticed after a combine's reads or during its push leaves its result unsaved, and nothing is pushed to the former address once the move is seen.
An in-project child already approved on another task's exact head can follow a newer head of that same standing approval without rewriting its branch.
The original boundary comes from the child's approval and the parent's admission, not an earlier push, a similar path list or a shared ancestor alone.
Git must reproduce each newer parent tree by replaying its own change between verified bases; missing provenance, a moved branch or an unreadable object cannot establish a carry.
The combine then applies only the child's difference from its original parent to the accumulated tip and uses that boundary for credit and conflict attribution.
Practice uses the same operation, including members already in the open batch; a real conflict with an intervening change names a version that carries it.
All checks still apply; outside pull requests, held fixes and changes rebuilt on a batch keep their own rules.
If the parent merges separately, its merge receipt, not a replay of an unmerged parent, determines what the child holds.
When the fetched default branch contains the landed commit but the child still holds its earlier parent, the combine names the original boundary and tells the child once to rebuild just its own commits on that default branch (`stackMerged`, `tellStackMain`).
The durable rebuild record prevents a second instruction after a restart, and the open-batch clash probe (`tryLine`) leaves this case to the receipt-based combine.
A change that no longer combines is told whether it clashes with the default branch as it is now, which bringing it up to date answers, or only with an approved change ahead of it in the batch, which the combine names (`ahead` on its left-out entry).
Either way, while the batch stays open its crewmate is told to rebuild the change on that batch's version now ("A change rebuilt on an open batch").
With no batch left open, the second case says nothing can be done yet, since the default branch does not hold that change: its task hears so (`BATCH_WORDS.leftOutAhead`), its kept approval waits quietly on `queue`, and no one is woken to bring it up to date.
When the change ahead merges with its batch, `clashesEnded` records a clash with the default branch and runs the kept merge again.
Its crewmate hears to bring it up to date unless its rebuild on that batch still stands.
When the change ahead leaves the batch and the line without merging, the exclusion is cleared and the kept merge runs again, except while a changed open batch must recheck the rebuild or the exclusion names a recovery.
Each fetch and the push wait at most `REMOTE_TIMEOUT_MS` on the place the project lives, because every writer of the project's batch waits behind them.
A call that limit ends fails the pass, so the next one reads again, and a change is never left out for a branch that could not be read in time.
The combined version is pushed with a lease to a branch the app owns, `infinitary-batch/<id>` (`BATCH_BRANCH_PREFIX`), and opened as one pull request with the captain's sign-in.
A batch of one carries its change's own title and story, so it reads as that change's pull request would.
A batch of several is titled in the app's plain words, `merge N approved changes`, with no convention added (`batchTitle`), and its description holds each change's story under its title (`ChangePresentations.batchRegion`).
Where the project lives a description has a limit, 65,536 characters on GitHub, 1,048,576 on GitLab and 32,768 on Bitbucket (`presentationBodyLimit`), and a large batch's stories can pass it together though each fits alone (`batchDescription`, `src/core/batches/description.ts`).
Then the description keeps the list of changes, says how many stories follow below it, and holds the stories that fit, in order.
The rest follow in order in the app's own comments on the pull request, each within the host's limit on one comment (`presentationCommentLimit`) and opening with `BATCH_STORIES_MARKER`.
Each time the description is written, the app reads its own marked comments back and keeps them in step: a changed one is rewritten, a missing one posted and one left over deleted (`BatchStories.continueIn`, `src/core/batches/stories.ts`; `Forge.ownComments`).
So no comment carries a story the batch no longer holds, a restart writes nothing again, and a comment whose answer was lost is never posted twice.
A comment the host refuses is tried again on a later pass, and the batch goes on.
A story too long for a comment of its own is never cut: it is a missing story, as below.
When its members change, the same pull request takes the new version, and its title and description are rewritten at the version just read.
Each host refuses a rewrite of a pull request that moved since that read, Bitbucket by the app reading it again first, so a refused one is sent again on the next pass (`BatchStories.describe`).
A story that cannot be written into the description or a comment, such as one whose picture could not be sent, never keeps the batch from opening: the pull request opens or is rewritten without it, Activity names the missing story once for that version of its change (`BATCH_WORDS.noStory`), and each pass writes the description again until every story is in it.

The host's own reading decides what happens next, on each pass of the tick and after each change of the line (`Batches.follow`).
A project's record has one writer at a time: a pass keeps the record it read through its work where the project lives, so an approval, a withdrawal and a declared fix each take their turn behind the pass at work, and none is saved over (`Batches.write`).
Checks all passed or skipped, with the host reading the pull request as mergeable, merge it; a reading where no check ran, none at all or only skipped ones, counts as passed only on a host that runs no checks, or in a project recorded as running none a minute after the batch's push ("A project with no checks"); a member's declaration for its own branch never counts for the batch.
A held batch's early run reads its run's commit by the same rule, from that run's push.
On GitHub the batch's checks are the runs its pull request and the push of its own branch started, so a project can check a batch by either, telling it by the branch's `infinitary-batch/` prefix (`GitHubChecks.scopeWorkflows`).
A version missing a workflow the project's last finished batch ran stays pending for a while after its push ("A batch's own workflows").
A pull request the host reads as behind or conflicting is combined again onto the default branch as it is now.
The merge keeps one commit per change (`mergeWayFor`, `src/shared/batches.ts`); a batch holding an outside pull request takes a merge commit ("An outside pull request in a batch").
Any other batch, a batch of one included, takes a rebase merge where allowed and a merge commit otherwise, so the host keeps the commit the app wrote and its credit; on GitLab that is a merge without squash, which keeps every commit under each of its merge methods.
A batch of one takes a squash only where the project allows nothing else, its words then crediting every author ("Credit on a batch's commit"); a batch of several finds no merge there.
The merges a project allows are read where it lives (`Forge.mergeWays`): GitHub's merge buttons narrowed by the default branch's rules, the one way of a merge queue among them (`waysUnderRules`, `src/core/forge/mergeWays.ts`), GitLab's squash setting, the merge strategies Bitbucket's main branch allows, and those a Bitbucket Data Center repository enables.
On Bitbucket a rebase merge rebases the batch's commits onto main and ends in a merge commit, so each change's rewritten commit is read under that merge commit's second parent; Bitbucket Data Center's `rebase-no-ff` does the same.
Bitbucket Data Center holds its merge to the version read and has no merge queue, so a batch there merges as on GitHub without one.
A batch merge on a host whose merge names no version (Bitbucket's) whose outcome the host did not confirm is kept as unconfirmed at that version with the host's reference to it (`OpenBatch.unconfirmed`): later passes read the pull request and the queue, and never send it again.
Merged, it finishes as any batch; queued, it waits in the queue; a reference the host reads as refused, or none at all, holds the batch with the reason `merge-way` (`BATCH_WORDS.notMerged`, `BATCH_WORDS.unconfirmed`), so Try again combines a new version rather than resending it.
The Activity feed calls the merge refused only on the host's own word (`BATCH_WORDS.refused`); a merge the host never answered gets its own line saying so (`BATCH_WORDS.unanswered`).
A merge the host still reads as running waits, with no hold and no time limit, since Bitbucket reads an unknown or expired reference as pending too and the app cannot tell a slow merge from one that never ends.
The first pass that reads it so keeps when (`OpenBatch.unconfirmed.pending`), says it once on the Activity feed (`BATCH_WORDS.mergeRunning`), and from then Settings → Projects shows the wait under "Where changes go", with its pull request and Try again (`mergeWait`, `BatchWaitPanel`), so a merge that never ends cannot hold the project's line in silence.
Try again first reads the pull request as a pass does, so a merge that finished or was queued meanwhile is followed as it is, and one the host says failed meanwhile holds the batch at that version, which Try again then combines again on the same pull request as on any hold.
A merge still read as running may yet finish, and a host whose merge names no version merges whatever its branch holds then, so Try again never puts a new version on that pull request: it closes it (Bitbucket declines it), reads it again, keeps it as closed among the batches that ended, deletes its branch and combines its changes with the line on a new branch and pull request (`BatchMerges.replaceWaited`, `src/core/batches/merge.ts`).
The Activity feed then says only that the new pull request formed, never that the closed one's checks run again.
A close the host refused or did not take keeps the wait, and Settings says the merge may still finish (`BATCH_WORDS.stillOpen`); a merge that finished as the close was asked is recorded as merged; the first merge is never sent again.
No pass puts a new version on that pull request either.
While a merge sent at the batch's version is unconfirmed, each pass reads how it ended before anything goes on the batch's branch (`BatchMerges.settleUnconfirmed`), whether the branch moved, a change was withdrawn, a member's words changed or every member left.
A change withdrawn or reworded, or every member leaving, while the host still reads the merge as running moves the batch the way Try again does, with no feed line of its own: the pull request is closed and read again, kept as closed among the batches that ended, its branch deleted, and the changes that remain combine with the line on a new branch and pull request, whose own line on the feed says it formed.
A close the host did not take keeps the wait, with nothing sent, and the next pass tries the close again; once the host says the merge failed, the batch holds and then combines again on the same pull request, as any held batch whose changes changed.
On a default branch with a merge queue of GitHub's own, the merge hands the batch's pull request to that queue and the batch waits there ("The host's merge queue").
A project that allows only squash merges is not offered batched pull requests: the choice is refused with its reason, and Settings says it under "Where changes go" (`SQUASH_ONLY_WORDS`).
Before completing a batch, the app checks the source version the host reports as delivered against the batch's approved version, reading the merged pull request back when the write response names no source version.
A different or unknown delivered version keeps the existing read-only wait without receipts, member completion, superseded-request closure or branch deletion.
Every successful write saves its reported merge commit and source version, original squash choice, and sent members' order and words on `OpenBatch.unconfirmed.result` before confirmation or receipt preparation can fail.
A consistent matching readback that names an endpoint saves that source/endpoint pair there before receipt and credit reads, retaining earlier exclusions through restart.
Saving a matching delivery also retires its former hold, rerun declaration and running-merge timer before those reads can fail.
The action owner rejects stale Try again, Send back and passed-rerun declarations whenever a delivery result is saved, including records that still carry an older hold or timer.
Receipt lookup and credit checks use those sent members, independently of later withdrawals, replacement approvals or story revisions; approval changes still govern future work.
The receipt-admission boundary uses source evidence from the write answer, immediate readback and later passes.
A later matching readback may reuse a saved endpoint whose source was unknown or matched the approved version, but never one explicitly attributed to another source.
Every endpoint explicitly reported for another source stays excluded, even after later reports name other endpoints.
A source-only reading creates no endpoint attribution and does not erase the unknown-source fallback.
An excluded endpoint needs a different endpoint from a matching source reading; changing the source alone cannot transfer it.
An open, closed-unmerged or unreadable readback does not turn that verification wait into a refusal or a retryable merge, and changes to merge settings do not replace its saved squash choice.
This verification wait has no Try again action; only a matching merged source version completes it, while older uncertain outcomes keep their existing recovery behavior.
GitLab and Bitbucket Data Center carry the actual source version from their merged response, including a fallback read, rather than substituting the requested version.
A GitLab or Bitbucket Data Center write or fallback naming another request cannot confirm delivery or authorize another send: the controller keeps that newly unbound write read-only while it reads the requested request.
A failed fallback after an identified wrong-request response also retains uncertainty; Data Center's actual HTTP 409 refusals and older failures keep their existing behavior.
An explicit refusal from the requested merge request during the merge call keeps its existing refusal behavior.
After a consistent matching merge the app reads each member's own commit and its credit, then saves receipts before closing superseded requests, deleting the batch branch and settling the member tasks.
When the host supplies an endpoint, `landedCommits` uses the commits as written only if that verified endpoint kept them; originals that reached the target branch later do not replace rewritten receipts.
Otherwise it matches rewritten commits by title under that endpoint, using the merge commit's second parent when the rebase ended in one, never the merge commit itself, which carries a batch of one's own title.
Rewritten lookup and the credit fallback require the host's endpoint on the working branch, or the default branch when none is set; without it, no later same-title commit is substituted.
Each sent member gets a receipt; a member whose approval still stands reads it through its kept merge and closes as merged, naming its own commit.
A commit that could not be read stays absent, never guessed.
The batch gives the app a turn between members' settlements so the window can still respond during a large batch's closes.

Only approved work merges.
An approval that ends takes its change out of the line and the open batch, which is combined again without it (`Batches.withdraw`), and each pass and the last look before a merge drop a member whose approval no longer stands at its version.
Unless a sent write still awaits delivery verification, a batch whose every member left takes the line's changes on the same pull request, or with an empty line is closed and its branch deleted.
While the host may still be running the batch's merge and no delivery result is saved, nothing new goes on that pull request: it is closed first, and the changes that remain or wait in line combine on a new one, as above for a merge still read as running.
The batch branch is the app's own.
A pull request can trail its pushed branch for a moment, so a pass that reads the pull request at an older version reads the branch itself, and waits while the branch is where the app pushed it.
A branch at a version the record never kept, such as a push whose record was lost in a crash or a commit someone else pushed there, is combined over with a lease on the version just read, so nothing but an approved change merges through it, less the one generated commit the project's own checks may push on it ("A generated commit").
The record is local to this home: a batch waits while the app is closed, and nothing merges it meanwhile.
The first pass after a start reconciles each open batch from the host: a consistently verified merge is recorded with its receipts, while a sent write still awaiting delivery verification remains read-only even when the request reads closed without a merge.
Outside that verification wait, a request closed without a merge puts its changes back in line; a branch pushed with no pull request yet is read before one is opened.
Another person's pull request is untouched: one the captain reviews merges as its own pull request through the merge review ("A requested merge"), at the captain's click, unless it comes from outside the project and joins the next batch ("An outside pull request in a batch").
The person's own contribution through a fork joins no batch (`ChangeContext.ownBatch`).

Evidence: `src/core/batches/line.test.ts`, `combine.test.ts` and `combine.held.test.ts` (real git against a bare repository) and `batches.test.ts`, `batches.held.test.ts` and `batches.trial.test.ts` (a held batch's early run with its fix); `src/shared/batches.test.ts`; `batches.unconfirmed.test.ts`; `src/core/forge/providers/github/batches.test.ts`, `gitlab/batches.test.ts`, `bitbucket/bitbucketForge.test.ts` and `mergeWays.test.ts`; `src/core/orchestrator/ownBatchChange.test.ts`, `ownBatchChange.held.test.ts`, `ownBatches.test.ts` and `mergeReviews.test.ts` (a pull request named by number); and the journeys `tests/e2e/own-batches.spec.ts` on GitHub, `tests/e2e/gitlab-own-batches.spec.ts` on GitLab and `tests/e2e/bitbucket-own-batches.spec.ts` on Bitbucket, whose last batch goes through Bitbucket's merge queue.

### Line counts on merge cards

The merge card measures a change rebuilt on a batch from the batch version it builds on, using the same recorded rebuild versions and Git ancestry as the batch.
The count is the net diff from that version, not a sum of each commit's edits or of the batch's changes.

A repair of a captain-approved Careful change goes through builder validation and lineage, without a routine reread of code or proof.
A separately commissioned fix for a held batch is a new change.
Neither route changes the batch's check gate or merge consent ([delivery rigor](delivery-rigor.md#repairs-after-approval)).

### Credit on a batch's commit

The commit the combine writes for a change names everyone who wrote that change's own commits, so a batch never leaves the default branch with only the name of whoever made the branch's last commit (`changeCredit`, `src/core/batches/combine.ts`).
A change's own commits are those its approved version holds and the default branch it is combined onto does not (`git log --right-only --cherry-pick <base>...<head>`), less the merges and less every version the combine verified the change builds on: the approved version of the change it was built on (`after`), the open batch's version it was rebuilt on (`onBatch`), the held batch version a fix is carried from (`heldBase`) and the stacked branch's version (`base`).
So another change's work, a commit someone already put on the default branch with the same patch, and a merge of the default branch into the branch credit nobody.
Each counted commit gives its author and the people its `Co-authored-by` lines name.
Names and addresses go through the `.mailmap` the default branch holds, never one checked out in the project's folder, so a project that folds an old address into a current one credits the current one.
An address that names no person who could be credited is passed over: the app's own (`infinitary@localhost`), one with no dot after the `@`, one under a name reserved for examples, tests or a local network, such as `example.com`, `.test` or `.local`, and a known AI model's or bot's, such as `noreply@anthropic.com` or GitHub's `[bot]` and Copilot addresses, so the commit credits people and never a model (`creditable`, `src/shared/batches.ts`).
The first person met, oldest commit first and each commit's author before its `Co-authored-by` people, is the commit's author, and everyone else gets one `Co-authored-by` line in the order met, each person once by address; so where the oldest commit's author is passed over, a person that commit names or a later commit's author comes first.
The lines are the message's last paragraph, after any `BREAKING CHANGE:` footer, since git reads trailers only from there; the release check finds that footer anywhere in the body.
A change with no one to credit keeps the name its own last commit carries.
The credit is kept on the batch's member (`BatchMember.credit`), so a retry that writes the same work again carries the same names.
An outside pull request writes none: its author's commits keep their own names ("An outside pull request in a batch").

A batch merges in a way that keeps the commit as written ("Batches of your own"): a squash lets the host pick the author, as GitHub does with the account of whoever opened the pull request.
Where only a squash is allowed, a batch of one's squash words end with a `Co-authored-by` line for every credited person, the first author included.
A task's own merge card keeps squash first, so delivery outside batches is unchanged (`changeMergeWay`).

After the merge the app reads each member's landed commit and compares its author and `Co-authored-by` lines with the credit it wrote, by address (`missingCredit`), fetching the default branch first when it does not hold the commit.
Where no member's own commit is found and the commit the host says the merge wrote has a single parent and a subject that matches no member’s commit subject, the host squashed the batch into that commit under words of its own, so every member is compared with it; a rebase merge's last commit keeps its change’s commit subject, so it is never read as a squash.
A person the landed commit no longer names, such as after a host's merge queue that squashes with words of its own, is kept on that change's receipt (`BatchReceipt.creditMissing`), and the Activity feed says it once, naming the change (`BATCH_WORDS.creditMissing`); no card asks anything, since a merged commit cannot be changed.
A landed commit that cannot be read reports nothing missing, never guessed.

Evidence: `src/core/batches/combine.credit.test.ts` (real git: the credit, the excluded versions, the `.mailmap` and the check after the merge), `src/shared/batches.test.ts` (the merge way), and `batches.test.ts` (a squash's words and the receipt and Activity line).

### An outside pull request in a batch

A reviewed pull request from another repository joins the project's next batch at the captain's click, instead of merging alone, when three things hold as its review reads them (`MergeReviews.joinsBatch`, `MergeReview.batch`): the task's own project is batched on GitHub, its default branch's rules allow a merge commit (`waysUnderRules`), and the pull request targets that branch.
`check_change pull` says which: its answer tells the crewmate the click puts it in line, so its comment for the contributor may say an approved change waits for the next batch, or that it merges alone; the merge card reads as a batched change's ("Merge in the next batch").
Every other outside pull request merges alone as before, and so does any on GitLab or Bitbucket.

At the click the app runs every gate a merge alone runs, reads the project's merges again, and makes the last look before anything is sent.
It then sends one approving review with no words to the pull request at the approved version, under the captain's sign-in (`Forge.approveChange`), so its author sees the approval at once; the review is marked on the merge review before it goes out (`MergeReview.approval`) and never sent again, whatever came back.
The approved version goes in line with its number and source repository (`BatchChange.number`, `BatchChange.fork`), carrying the crew's story title and words; the saved-story card's merge and a merge card naming the review do the same (`ChangeMerge.outsideInLine`).
A project that stopped allowing merge commits by the click merges it alone, with no approving review.

The combine reads its approved head from the host's own pull request ref (`refs/pull/<n>/head`) and leaves it out as moved unless the ref is at that version (`combineOutside` in `combine.ts`).
It writes one merge commit on the batch so far: the batch as its first parent, the approved head as its second, the crew's title and story words and a trailer naming the pull request (`Infinitary-Outside-Pull-Request: owner/name#n`, `OUTSIDE_PULL_REQUEST_TRAILER`), under the name the project folder's own git settings give, as GitHub's merge commits carry their merger's.
None of its author's commits is written again, so each keeps its id, author, message, date and any signature.
A clash leaves it out as with any change, never rebuilt on the batch, which would put the batch's commits on its author's branch; its review crewmate brings it up to date on the author's branch, where the author allows edits, and declares that update with `check_change conflictRepair`, impact none.
A project that stops allowing merge commits while the change waits, even after the combine, has the batch combined again without it (`LEFT_OUT_WORDS.outsideNoMergeCommit`), marked as merging alone (`BatchLeftOut.alone`): no batch carries it, so its reading has no batch check, and its kept approval then merges it alone while the rest of the batch goes on.
The batch's description names each outside pull request by number, so GitHub shows the batch in its timeline (`BATCH_DESCRIPTION_WORDS.outside`).

A batch holding an outside pull request merges with a merge commit, a batch of one included (`mergeWayFor`): a squash or rebase would write new commits, and GitHub marks a pull request merged when its head commits reach the default branch through another pull request.
After the merge its pull request is not closed with a note, since GitHub reads it merged; its review task's kept approval reads the batch's receipt and closes as merged.
A push by its author after the combine leaves the approved commits in the batch and their pull request open with only the newer ones, which need a new review and click: the merge answer tells the review task so, and the task's merge line tells the captain (`ChangeMerge.outsidePlace`).
A batch its own code fails sends it back to its review task, which drafts a reply asking its author for changes and shows it on a card; the reply goes only on the captain's click (`batch-sent-back` with `outside`).
The review task's check watch follows the batch as it does a change of the person's own, so a failed batch of one wakes that task with the same step (`coveredNextStep`).
One left out of its batch failed nothing in its author's code, so that wake asks them for no changes and names the step for its reason: bring it up to date on the author's branch, or review a newer version its author pushed (`COVERED_OUTSIDE_LEFT_OUT_STEP`, `BatchStatus.leftOut`).

Evidence: `src/core/batches/combine.outside.test.ts` (real git with a pull request ref), `src/shared/batches.test.ts`, `src/core/orchestrator/mergeReviews.outside.test.ts` and `src/core/forge/providers/github/batches.test.ts` (the approving review).

### A batch's own workflows

A host can register a batch version's workflow runs at different moments: GitHub starts a pull request's `pull_request_target` runs at once, but its `pull_request` runs only once it has computed the pull request's test merge, which took 92 seconds for a batch of 27 changes.
A reading of the fast runs alone, all passed, would otherwise read green and merge the batch before its own checks ran.
So the project's batch record keeps the workflows its last finished batch reading ran, each by the host's id for it and the event that started it (`BatchRecord.workflows`, `workflowsRan` in `src/core/batches/workflows.ts`): a reading counts as finished when it is complete, readable and has nothing pending, and only a host whose checks name their workflows, GitHub's, keeps any.
A later batch version whose reading lacks a run of one of them reads a pending row named `<workflow> (not started)` for it (`awaitingWorkflows`), as does a held batch's early run, until that workflow's run is on the version or `BATCH_WORKFLOWS_WAIT_MS`, ten minutes, has passed since the version's push.
After that wait the version is read without it, since a workflow whose paths or branches leave a batch out never registers, and an absent run looks the same until then.
A version the app pushed again over a generated commit waits from that push ("A generated commit").

### A generated commit

Changes combined in one batch can leave a file a generator writes out of step with the sources they changed together, since each change ran its generators from its own base.
A project's own checks may then add one commit on top of the batch's version that changes only such files, and the app takes it as the batch's version, so the batch's checks run on it rather than fail on the stale file (`Batches.takeGenerated`, `generatedOnTop` in `combine.ts`).
A file counts as generated when the `.gitattributes` of the batch's version, never the pushed commit's own, marks it `linguist-generated`; the app reads that through a temporary index, so no file of the project's folder moves.
When a pass finds the batch branch at a version the record never kept, it takes that version only when it has exactly one parent, the batch's own version, and every file it changes is so marked.
It writes that commit again with the same files, author and words on the version it holds, pushes it with a lease on the version just read and records it as both `head` and `generated` on the open batch, so the checks the project runs on the app's own push read it.
Its checks then decide the batch as any version's do, and a failed one holds it.
A commit that changes any other file, builds on another version, or comes while the batch is held is combined over as any other push, and a batch takes one generated commit per combine.
After a rebase merge the receipts skip it by its subject, and a squash of a batch of one, where nothing else is allowed, carries it in that change's commit (`landedCommits`).
This repository's batch runs the phone's generators and the app parts list's this way (`docs/testing.md`, "The swept batch").

### A clash only in generated files

A project's batch record keeps when one of its batches last took a generated commit (`BatchRecord.regenerated`), set by `Batches.takeGenerated` and by a held batch's early run taking one (`followTrial`, `src/core/batches/trial.ts`).
From then on, a change whose merge with the batch clashes only in files that both the batch's version so far and the change's own version mark `linguist-generated`, and that both still hold as files, goes into the batch rather than being left out (`settledTree`, `src/core/batches/stackReplay.ts`).
Those files keep the batch's whole copy and every other file is git's merge; the batch's generated commit then writes them again from the combined sources.
A clashing file marked on one side alone, deleted on either side or not marked at all, and every clash in a project whose batches never took a generated commit, stays a clash as before, since there nothing would write a kept copy again and the batch could merge it stale.
A change whose only work was those files is left out as changing nothing.
The same reading answers every clash the combine and the line pass read: the ordinary merge, a held batch's fix carried from its held version, a change rebuilt on an open batch, the change ahead that a left-out change clashes with, the line's try against the open batch (`clashesWithBatch`), for an ordinary change and for one rebuilt on a batch, the try that takes a left-out change back in line (`BatchRebuilds.reconcileExcluded`) and a practice combine's (`versionsClash`).
Checking that a stacked branch is carried, a verified stack replay and an outside pull request keep plain `merge-tree`, since none of them writes the batch's own copy.
The member keeps the files it kept (`BatchMember.generatedKept`), and the batch pull request's description names them in one line (`BATCH_DESCRIPTION_WORDS.generatedKept`).

Evidence: `src/core/batches/settledTree.bounded.test.ts` (every case of the rule for up to two files, real git), `combine.generated.test.ts` (real git: an ordinary change, a held batch's fix on a recombined version, a change rebuilt on the open batch and the line's try against it, each clash the rule leaves out, a folder split git reports beside a marked file's clash or with no file listed), `batches.generated.test.ts`, `batches.trial.test.ts` and `batches.rebuild.test.ts` (the record's time and the flag each combine and try reads), `practice.test.ts` and `rebuild.excluded.test.ts` (real git: a practice combine and the left-out try settle such a clash once the batches regenerate) and `batches.stories.test.ts` (the description's line).

### A change rebuilt on an open batch

A change that clashes with the open batch is answered while that batch is checked, rather than after it merges, so a large change is brought up to date once instead of on every batch that leaves it out.
Two moments find the clash: the combine leaves a change out for a clash (`clash` on its left-out entry), and each pass tries every ordinary change waiting in line once against the open batch's version with `merge-tree`, which writes no ref anyone sees (`clashesWithBatch`, `src/core/batches/combine.ts`; `BatchRebuilds.tryLine`, `src/core/batches/rebuild.ts`).
A fix, a later part built on another part's version that has not merged and a stacked change keep their own place and are not tried; a change already rebuilt is tried only once a change its batch version carried left or moved, on its own difference from that version; a later part whose part under it merged is tried on its own difference from the version that merged.
A later part built on another part's version that its crewmate rebuilt on the open batch is still marked as built on that batch below, so it stays in line right behind it.
The app keeps what it told on the project's batch record (`BatchRebuild`, `toldRebuild`, `src/core/batches/line.ts`): the change's version, the batch's branch and version, and the changes that version carries, in order.
Its crewmate hears it once for each approved version, batch branch and ordered set of member versions.
For an excluded candidate with an exact approval, a rewrite that keeps those members preserves a target still fetchable through the batch branch and replaces a target that branch no longer contains once.
The `batch-rebuild` wake names the batch's pull request, branch and version, the changes it carries with their tasks, and asks the crewmate to bring only its own commits onto that version, run its validation again and declare the push with `conflictRepair`, giving the batch's version as `newBase` (`deliveryWakes.ts`).
It is sent only while the captain's merge approval is kept; otherwise the task's line and its merge card say what follows.
A left-out change that was told reads `rebuild` in its place while its instruction stands, so its merge waits quietly on `queue` and names the version to build on.
When the members of that open batch change and it is neither held nor stale, the app tries the exact approved change against the new tip, applying the same base and carrier rules as a combine.
The exclusion keeps the candidate and its original approval in optional saved fields; an older exclusion without that information cannot be admitted by guessing it from the branch or the exclusion time.
After Git returns, the app checks the published refs, the approval, the current batch and the parent replay evidence before acting.
If the parent merged separately, its landing receipt and the fetched default branch determine the child's rebuild target, replacing the obsolete batch instruction once.
An unavailable read is tried again; a moved branch or older record with no safe boundary gets a recovery reason instead of an obsolete target.
When a change fits, the app retires its rebuild, tells the crewmate not to push or declare it, and clears the exclusion.
The ordinary kept merge applies its holds and last-look checks, reads the current story, and puts the published candidate back in line at its original approval time.
A late declaration on a retired base cannot move that approval to a rebuilt version.
An actual clash, including one of a change whose carrier left the batch, gets one new target through the same rebuild instruction; a change whose carrier left but whose own difference still fits is put back in line as above.
The app keeps previous bases for repairs already in flight without keeping their instructions active.
The recheck never adds a member to the open batch or changes what a held batch carries.

A version in line, other than a fix or a stacked change no rebuild was told for (`untoldStack`), whose branch builds on the version its crewmate was told to rebuild on, or on the open batch's version, is marked as built on it on the next pass (`onBatch`, `builtOnBatch`, `BatchRebuilds.markRebuilt`), read from git's history whatever repair was declared, so one whose repair came back to the captain on a new merge card goes the same way (`batchVersionIn`).
A stacked change marked this way still goes only while the batch so far holds its stacked branch, as any stacked change does (`carries`, read before its rebuilt version's own difference).
A rebuild instruction that names the branch work goes into remains an instruction, but does not supply a batch mark.
Git versions that branch already holds are not candidates for a new batch mark, and the combine disregards a kept mark on one.
A held batch's version is not offered directly to arbitrary waiting changes: a declared fix built on it is carried from the held version, and declaring a fix drops any `onBatch` mark (`markFix`); provisional next-batch practice against a verified held snapshot publishes an immutable practice ref instead ("A change rebuilt while it waits").
It goes right behind the changes that version carries: first in the next batch once the batch merges, behind its changes when they go back in line, and right behind them when an open batch that never held is combined again with them still in it (`carried`); no combine of a batch that held takes it, so it waits for the next batch.
The combine carries it as its own difference from that version, as a held batch's fix is carried, so it goes onto the default branch after a rebase merge or onto the batch combined again (`combine`).
A change that version carried that is neither ahead of it at the same version nor merged at it is not carried with it: the three-way merge from that version leaves out what the batch no longer carries, so the change's own difference goes alone when it still combines.
It is left out again, with its reason, when its branch no longer holds that version, or when its own difference no longer combines (`LEFT_OUT_WORDS.batchChanged` once a change that version carried left or moved).
While the batch stays open, a version waiting behind it whose batch version carried a change that left the batch is tried once against each new version of the open batch as its own difference from its batch version (`clashesWithBatch` with `onBatch`), and only one whose difference no longer combines is told once to rebuild on the open batch as it is now (`LEFT_OUT_WORDS.batchChanged`); one that combines waits in line and goes in the next batch with no wake.
While practice runs, a version rebuilt on a practice version that also carried a change still waiting in line is left to practice rather than tried against the open batch alone, whose version leaves that change out: practice tries it behind the changes ahead of it and, only when its own difference clashes there, tells it to rebuild on the practice version just ahead of it, so its crewmate is not sent back and forth between the two (`BatchRebuilds.practiceJudges`, INF-10344).
A stacked change told to rebuild and rebuilt on a practice version goes the same way: practice tells it as an ordinary change once its stacked branch merged, and one whose stacked branch has not merged keeps its own place until a batch forms, as an unrebuilt stacked change does.
When the batch merges carrying each change its crewmate was told about, at those versions, the rebuild stands (`merged` on the told entry, `rebuildStands`): the clashing version stays out of every later batch and reads as left out, in its merge and in the Batches panel, even when it was told while waiting in line, saying it clashed with a batch that merged and waits for its version rebuilt on that batch (`LEFT_OUT_WORDS.batchMerged`, `standingRebuild`); a version rebuilt on that batch first goes first in the next batch.
A rebuild instruction stays in place until the rebuilt version comes back: while the captain's merge approval covers the version still at the told version, the batch merging tells its crewmate nothing new, and the rebuilt version goes in the next batch as its own difference from the version it was built on, told again only when that difference clashes.
A change whose entry still sits at the told version once that batch merged and no merge approval covers that version has its crewmate told once more, with the `batch-rebuild` wake's `main` words, to bring it up to date with the default branch as it now reads, and the told rebuild is replaced by that one, so its merge no longer waits for a version nobody will build (`LEFT_OUT_WORDS.rebuildOverdue`, `BatchRebuilds.wakeStanding`); the task's timeline says so (`BATCH_WORDS.rebuildMain`).
That wake says the change is in no batch and not in line, asks for no `conflictRepair` and says the new version needs a new merge card once its checks pass.
A tell to bring the change up to date with the default branch, which carries no changes, never stands as merged and is never covered by a batch (`merged`, `practiceCovers`); it stays that version's one instruction, so a batch formed meanwhile that the version still clashes with tells it nothing more (`mainTold`).
Once the batch ends otherwise, closed unmerged, with every change withdrawn, or merged without a change it was told about, each told left-out change's merge runs again: its entry no longer reads `rebuild`, and a clash with the default branch is steered as any other.
Closing the task drops what it was told.

Evidence: `src/core/batches/combine.test.ts` ("a change rebuilt on an open batch's version", real git, carried alone once a change its version carried left, and a part on a merged part naming the change ahead it clashes with), `line.test.ts` ("a change rebuilt on an open batch", and a tell to bring a change up to date never covered), `batches.rebuild.test.ts` (a change left out for a clash with the open batch, the line tried against it, a rebuilt version told again when a change of its batch left only once its own difference clashes, a version rebuilt on a practice version, stacked or not, left to practice while a change it carried still waits in line, a told change read again when its batch closed unmerged, a part built on another part rebuilt on the open batch kept in line, and a change still at its told version told to bring it up to date once its batch merged and its approval ended), `src/core/orchestrator/ownBatchChange.test.ts` (the merge naming the version to rebuild on) and `wakes.words.batches.test.ts` (the `batch-rebuild` wake's words).

### A change rebuilt while it waits

While approved changes wait in line, each pass practices the next batch's combine at home, so a clash is answered before the batch forms rather than by leaving the change out (INF-7484; `BatchPractice`, `src/core/batches/practice.ts`).
The practice combine is the batch's own combine, onto the open batch's version or the freshly fetched default branch, with the whole line in the order the next batch takes it (`carried`), no declared fix and the project's merge setting (`mergeCommits`); it pushes and checks nothing, and keeps what it wrote under its own ref (`CombineInput.onto`, `keep`).
It repeats when the default branch, open batch, waiting line or its stack evidence changes, including approvals, receipts and the advertised carrier refs.
Its own rebuild instructions do not trigger another combine.
While the open batch is stale it runs only onto the early run with the held batch's fix, while that run stands (`trialStands`): it combines the waiting line onto the run's commit, after the run's own members, and records which changes fit and which clash there (`clashes`), but tells no rebuild, publishes no practice version and decides no stacked change, since that commit is not the batch's version until `promoted` makes it so; the next pass then practices as usual.
With no early run it does not run while the open batch is stale.
While the open batch is held with its hold at its current version and every member still approved, provisional next-batch practice runs against that verified held snapshot without mixing waiting changes into the held batch or its repair trial, and always publishes its repair target under an immutable practice ref rather than the held batch's branch.
It needs `rebuild`, as `tryLine` does, and the app turns it on (`BatchesOptions.practice`).
Practice tells each clashing change's crewmate with the `batch-rebuild` wake, including an approved child whose unmerged parent is already carried ahead of it (and separating a mixed-base child's own parent range from its older-batch carrier constraints when Git proves the older batch precedes that parent and that parent precedes the child), except a stacked pull request (`!after && base`) whose stacked branch's work the default branch does not hold yet, or a clashing child on an unmerged parent without a verified `stackFrom` range.
Once the default branch holds the stacked branch's version, a rewritten copy of it included, its base merged and practice tries it as an ordinary change (`stackLanded` on its left-out entry, rebuilt or not, so a rebuilt version whose own difference clashes again is told again), so it is not left untried until a batch forms:

- a clash with the default branch, with no batch open and the change built on none: bring it up to date with the default branch at the version the practice read (`waiting` `main`), whatever combined ahead of it, read by trying the change against the default branch alone (`versionsClash`);
- a clash with an unheld open batch's version alone: rebuild on it, as "A change rebuilt on an open batch" says;
- any other clash, including one against a held batch's verified snapshot, with a change ahead in line, or a version rebuilt on a batch whose own difference no longer combines: rebuild on the practice version just ahead of it, which carries the open batch's changes and the changes ahead of it in line (`waiting` `line`).
  A version rebuilt on a batch is told why by the first change ahead it clashes with (`LEFT_OUT_WORDS.aheadInLine`); with none, when the version it is told onto is not the open batch's own, by what it no longer combines with beneath them, the open batch's changes (`LEFT_OUT_WORDS.clashesBatch`) or the branch work goes into (`LEFT_OUT_WORDS.conflict`), rather than by its batch reason, which asks for a rebuild on the batch's version and would send its crewmate onto a version without the changes ahead (INF-10344).

That practice version is published only then, at a ref that is no branch or tag (`refs/infinitary/practice/…`, `PRACTICE_REF_PREFIX`), the captain's choice: a host's push triggers watch branches and tags alone, so it starts no check run on any project and shows in no branch list.
The crewmate fetches it by that ref; a host that refuses the push tells nothing, and the change is left out as the batch forms.
The record keeps each published ref (`BatchRecord.practiced`), and a pass deletes it with a push once no told rebuild names it, a ref already gone counting as deleted, so a task that closes or is told again leaves none behind.
A change that also clashes with an earlier change in line still to be rebuilt is not told yet: it waits for that rebuild, so its crewmate rebuilds once, on a version that carries both.
The told rebuild is kept as any other, marked `practice` (`toldPractice`, `BatchRebuild.practice`), and its crewmate hears once per version of the change while every change it was told about still stands ahead of it, in the open batch, waiting ahead of it in line or merged at its version (`practiceTold`); one of them leaving or changing tells it once more.
The batch ahead merging is no such change: a merged change's receipt stays on the record while a live task's instruction or rebuilt version names it, even once that change's task closed (`pruned`), and a change that now clashes with the default branch alone keeps an instruction whose other changes still wait ahead of it in line, so its crewmate is not told to bring it up to date with the default branch while it rebuilds.
Told again, practice or on an open batch, the record keeps each version told before with the changes it carried (`BatchRebuild.earlier`) until the task closes, and a version built on any of them is read as built on the nearest one it holds that is not already on the branch work goes into (`batchVersionIn`), since a practice version holds the open batch's version or the default branch beneath it, so one rebuilt before the newer tell reached its crewmate still goes behind its own changes, or, when they no longer stand, goes as its own difference from that version and is told again only when that difference clashes.
The task's timeline says so (`BATCH_WORDS.rebuildWaiting`, `rebuildMain`), and the Batches panel summarizes how many waiting changes fit or are rebuilding (noting when checked on a held snapshot), lists rebuilding waiting changes as clickable chips, and shows each waiting change's practice state in Show your batches.

The rebuild is declared with `conflictRepair`, giving the named version as `newBase`, and a version rebuilt on a practice version goes in line marked as built on it (`onBatch`), as a version rebuilt on an open batch does, waiting in line counting as standing ahead (`batchStands`).
It goes right behind the changes it carries, in the next batch or the open batch combined again, as its own difference from that version.
Batches form on time, the captain's choice: when a batch forms before the rebuilt version arrives, the clashing version is left out of it, and while every change its practice version carries is in that batch or merged, its crewmate is told nothing new and its merge names the practice version (`practiceCovers`).
Once those changes merged, the rebuild stands, as one told on an open batch does (`merged`, `rebuildStands`), and the rebuilt version goes in the next batch.

Evidence: `src/core/batches/practice.test.ts` (real git: two waiting changes that clash, two changes rebuilt on one open batch that clash, a clash with the default branch after a merge and one with changes ahead, the merge setting, a chain of three told one at a time, a version rebuilt on a practice version after a retell on the open batch, a part built on another part told only once that part merged, a stacked pull request told only once its stacked branch merged, whether it clashes with a change ahead or with the default branch, its rebuilt version read as built on the practice version and told again once its own difference clashes, a told stacked pull request rebuilt on a practice version left to practice while a change it carries still waits in line, a host that refuses the practice ref, a version rebuilt on a practice version whose open batch drops a change, told nothing while it still fits behind the change ahead and told once, on a version that carries that change and with no batch reason, when it clashes, a version rebuilt on a batch that closed unmerged told with no batch reason, and a practice tell kept once the batch it was told over merged and its task closed), `line.test.ts` and `batches.rebuild.test.ts` (a batch forming over a practice tell, its rebuild standing, earlier versions kept, and an approved change's instruction kept once its batch merged), `ownBatches.test.ts` (the wake with no pull request) and `wakes.words.batches.test.ts` (the `batch-rebuild` wake's `waiting` words).

### Words to a change's crewmate

The captain's words to a crewmate whose approved change waits in line or in the open batch hold its kept merge until the crewmate declares their impact ("A kept merge approval" in [delivery rigor](delivery-rigor.md)), and leave the change where it is: the hold withdraws nothing, before or after a restart, and a batch that forms takes a held change as it takes any other (`KeptApproval.holdForGuidance`, `strandGuidance`, `restoreQueueMarks`).
The batch's last look, once its checks pass and the host reads it ready, reads each member's standing approval (`BatchesOptions.guidanceHolds`, `outstandingGuidance`): while any member's crewmate owes a declaration, nothing is sent, the batch keeps its version, and the open batch records each such member and since when it waits (`OpenBatch.waits`, `BatchMerges.waitForWords`), with one feed line when a member starts waiting.
The batch check of every member then reads "In a batch whose checks passed; it waits for" and the task's key, and the Batches panel says "waits for" the key and how long, with "Checks passed; waiting since" the time in its details card.
A `none` declaration starts a pass at once (`CheckChangeTool`), which merges the batch when nothing else holds it.
A `changed-work` declaration ends the approval, and its change leaves the line and the batch at once with every approval queued behind it (`KeptApproval.guidanceChangedWork`), so the rest combine again without it.
A member still waiting 30 minutes after the batch first waited for it (`WORDS_WAIT_MS`, the captain's answer on the plan: "Wait up to 30 minutes for the answer, then leave that change out") leaves the batch, the feed says so, and the rest combine again; its approval stands, so its kept merge puts it back in line once its crewmate answers.
The crewmate of a change in a batch is idle while the batch's checks run, so its answer usually comes long before they pass, and the batch does not wait.
A combine starts the waits afresh.

Evidence: `src/core/orchestrator/ownBatchesWords.test.ts` ("the captain's words to a crewmate whose change is in its batch": members and version kept, a change in line kept, a change whose words wait joining the batch that forms, no merge until a `none` declaration with the task named in the batch check and `batches.list`, the wait no longer named once the host's merge queue takes the batch, `changed-work` taking the change out before any pass, the 30-minute leave, and nothing withdrawn at a restart; "no batch merges a member whose crewmate has not declared the captain's words": a bounded check over every assignment to three members of no words, words before the batch forms, words after it, words set aside, `none`, `none` then newer words and `changed-work`, with the checks passing before or 30 minutes before the declarations) and `src/shared/batches.test.ts` (the Batches panel's waits-for words).

### An approval that ends while its change waits

A stop, the captain's withdrawal, a closed pull request or another revoked or invalidated end of a kept merge approval takes its change out of the line, and no batch carries it until a new merge card is clicked ("A kept merge approval" in [delivery rigor](delivery-rigor.md)).
The change leaves the line and the open batch; a left-out change keeps its left-out record, which still names the clash, but no longer has an approval to put it back in line.
The merge's removal finds the change by the task's own branch, or, for an outside pull request, by the reviewed version the batch record holds, since that branch is its author's (`ChangeMerge.removeQueuedApproval`).
The ended approval must name the project whose batch holds the change, and the change, in line, in the batch or left out, must carry the approval's pull request number and, where the approval names one, its source repository, so an approval for another pull request or project at the same version leaves it in place; a left-out record keeps both from the change it was (`BatchLeftOut.number`, `BatchLeftOut.fork`).
A left-out record saved by an older build keeps neither, and nothing saved says which pull request held it: a task can keep approvals of two pull requests at one version side by side, and saved reviews can exist without a change in line, so no ended approval takes such a record, and its change gets no notice.
`Batches.withdraw` reads the change's place inside its serialized write, so a removal judged against a place that has since changed takes nothing.
Where the change was in its batch, in line or left out, read just before it leaves (`placeOf`, `src/core/batches/line.ts`), its crewmate and the first mate each hear it once per ended approval with the `approval-left-line` wake: the version, where it was, why the approval ended, that the ended approval does not carry on, and that a new merge card puts the change back (`BatchesOptions.leftLine`, `src/core/orchestrator/ownBatches.ts`).
The wake carries which approval ended, so a second approval ending at the same version and place is told again, and an outside pull request's review crewmate is told to read it again with `check_change pull` rather than to push.
It goes out whether the approval's end withdraws the change itself (`Batches.withdraw`) or a later pass finds no approval covering it (`withCurrentApprovals`); a newer approval of the task, a hold for the captain's guidance, a superseding card or click and a merge tell nothing, and a closed task's change leaves silently.
The first mate's `interrupt_crewmate` answer says when its stop is what ended the approval (`CrewSessions.interruptCrewmate`, `STOP_ENDED_APPROVAL`).
When the change ahead in a kept left-out record merges with its batch and no approval stands to run the left-out change's kept merge, its crewmate is woken with the `batch-clash-merged` wake to bring it up to date with the default branch, or on its author's branch for an outside pull request, and put up a new merge card (`BatchesOptions.clashMerged`); while an approval stands, or a rebuild it was told stands, the kept merge reads the clash as before.
A version already told to bring it up to date with the default branch (`mainTold`, as `wakeStanding` tells it) gets no `batch-clash-merged` wake, since that tell is its one instruction; its merge still runs again.

Evidence: `src/core/orchestrator/ownBatches.test.ts` ("an approval that ends while its change waits": a stop in a batch, a pass finding a revoked approval in line, no notice for a change with no place or a guidance hold, two approvals ending at one version, an outside pull request, and a stop of a left-out change whose rebuilt version was approved but not yet in line, followed by the merge of the change ahead after its batch lost a member), `mergeReviews.outside.test.ts` (the removal of a left-out outside pull request, an approval for another pull request, source or project at the same version, and a left-out record an older build saved without its pull request), `batches.test.ts` ("an approval withdrawn": a removal whose place no longer answers, and a left-out outside pull request keeping its number and source), `firstmateAgent.actions.test.ts` (the first mate's stop answer) and `wakes.words.batches.test.ts` (both wakes' words).

### A held batch

A batch holds when one of its checks fails, when the project allows no merge that keeps its commits, or when the host refuses the merge (`BatchHold`, reasons `checks` and `merge-way`).
It also holds, with the reason `rules`, when its checks passed and the host still reads its pull request as blocked by a rule of the default branch, such as a required review or signed commits.
The app sends no merge against that reading, says so once in the feed, on each change's merge card and in Settings, and wakes no repair; the hold ends by itself on the pass that reads the pull request as mergeable.
The commits the app combines carry no signature, so under a rule that requires signed commits every batch holds, of one or of several, until that rule is lifted; choosing batched pull requests does not read that rule, so such a project is one to leave on pull requests.
Nothing in it merges, and changes approved meanwhile wait in line behind it.
The app runs no check again and files no issue, label or claim.
For any project's same-repository GitHub Actions batch pull request workflow, a cancelled job that ended with no runner, no steps and GitHub's hosted-runner allocation refusal annotation reads as pending while the attempt is running, and reads as passed after the attempt completes (without cancellation) only when a passing job in the same attempt whose name carries `[infinitary-recovery]` declares an `infinitary-recovered: <originalId>-><replacementId>[,...]` notice naming a distinct passing replacement job in that same attempt (`readAllocationRecovery`, `src/core/forge/providers/github/checkReads.ts`).
A batch of one that fails wakes its own crewmate through the failed-check wake like any failed check, and its merge reads that the checks of its batch failed.
At a version the captain's approval still covers, that wake and a merge card's refusal give the repair's route alone, a new version declared with `conflictRepair` (`coveredNextStep`, `docs/delivery-rigor.md` "No second card for an approved version").
A batch of several reaches the first mate once for each held version, as the `batch-held` wake (`BATCH_HELD_OPENING`, `src/core/orchestrator/noticeWakes.ts`).
The first mate starts one repair task with the `batch-repair` skill and no card, unless a task already repairs that batch (`resources/runbooks/batches/skills/batch-repair`).
It marks that task with `repairs_batch` in `spawn_crewmate`'s shape, and the app records it as the hold's repair (`OpenBatch.repair`, `Batches.markRepair`); a task whose `batch` declaration answers the hold is recorded the same way, which covers a missed mark (`repaired`, `src/core/batches/line.ts`).
The app never guesses a repair from a title or from which task watches the batch's checks.
A held batch of one is repaired by that change's own crewmate (`batchRepairOf`, `src/shared/batches.ts`).
The repair stays recorded through every combine of the same batch and is dropped once its task closes (`pruned`); a later hold of the batch names it in its `batch-held` wake, so the first mate steers it instead of starting another.
The first mate's own close of that task waits while the batch is held for its checks and no answer to the hold is recorded, and names the answers that end it; once one is recorded, or the hold has ended, the task closes as done, and the batch's pull request never counts as its own (`docs/task-record.md`, "One close as done").
The repair accounts for every failed test against every change in the batch, then answers once with `check_change`'s `batch`.
Once it has found the cause, it fixes forward by default and chooses by what the fix touches, not by which change caused the failure.
It fixes forward when the code under test, the code that makes the project do what a change says, is right and the fix is small: changes that meet badly, or one change that left tests, test data, a generated file, a check list, a pinned version or a comment out of date.
It sends a change back only when that change's code under test must change, the fix needs a decision, or the fix is not small; one declaration can do both.
`sendBack` names each change at fault by its task key, with the reason its crewmate reads, and the rest combine again (unless another remaining member still holds an active refusal), with nothing from the line ("A change sent back").
`fix` declares the repair's own change the batch's fix: approved on its own merge card, it joins the held batch and ends the hold, and the changes waiting in line stay there for the next batch, unless the held version passed first (below).
`fix` `false` withdraws the repair's own fix declaration from the repair set, clearing any `awaits` on it and restoring the held version on the batch branch if its early run sat there (`Batches.withdrawFix`, `withdrawnFix`).
When a batch first holds, its project's batch record gains one repair set (`BatchRecord.repairSet`, `BatchRepairSet`): the held versions (`held`), the held members at their versions (`members`), the changes sent back (`sentBack`), each declared fix (`fixes`: `taskId`, `boundCommit`, `base`, `approved`, `trial`, `refusal`), the awaited fix (`awaits`) and any declared pass (`passed`).
It replaces the earlier scattered fields (`fixes`, `fixHeads`, `fixBases`, `held`, `open.awaits`, `open.trial`, `open.passed` and `line[].fix`), mapping older records in on read (`normalizeBatchRecord`, `docs/saved-data-compatibility.md`), and outlives the batch while a declared fix is outstanding until a batch merges with it or its task closes.
Every combine of a held batch carries the members still approved, less those sent back, then its approved fixes, each as its own difference from its base, whatever started the combine (a fix approved, Try again, a send-back, checks failing again, changed words, a moved default branch or batch branch); `carried`'s `join` mode stops applying once a batch has held (`src/core/batches/line.ts`).
If a combine of a batch that is or was held cannot carry an approved declared fix (it conflicts, no longer builds on its base, or its base cannot be read), or if a held member cannot be carried or its approval ended while held for failed checks, nothing is pushed: the batch stays held at its version, the refusal with the combine's words is recorded in `repairSet`, shown on the change's batch check (`BATCH_STATUS_WORDS.refused`) and in Settings' hold box (`BatchHoldPanel`), and its crewmate and the batch's repair each hear it once in the `batch-repair-refused` wake naming the reason and the answers that end it.
A combine refusal on a held member stops every later automatic combine until Try again or a send-back of that member; a combine refusal on a joined fix likewise stops every later automatic combine, skips early runs (a confirmed new version starts no early run while the refusal stands), and keeps the hold through a green rerun or declared pass until Try again, an approved new version of the fix, a send-back of the fix, or its withdrawal.
An approval-ended refusal stops every combine, Try again and a green rerun or declared pass included, until the held version itself is re-approved or sent back (an approval of a refused member's new version waits in line for the next batch while the held version stays answerable by send-back).
`startTrial` records the same refusal instead of returning in silence (`src/core/batches/trial.ts`); its combine reads what the batch's own combine reads, the merged-base facts of a member built on a task that merged since and whether the host allows a merge commit among them (`batchCombineInput`, `src/core/batches/combineInput.ts`), so it leaves a held member out exactly where that combine would.
Once a batch has held, no later combine of it takes a change from the line, a change rebuilt on its version included, whether it fell behind the default branch, a member was reworded, the last look found an approval gone or its branch moved; the line forms the next batch once the held batch merges or ends, as any batch forms ("The batch gap").
The order of approval and declaration does not matter: a change already approved and waiting in line has its repair-set fix entry updated as it is declared and joins on the pass the declaration starts, and one approved later updates its repair-set fix entry as it goes in line (`Batches.declareFix`, `Batches.enqueue`).
An approval of the same version again keeps its place.
A declaration also keeps the exact commit its task has committed as it declares: the one that task's own branch has checked out in its working copy, on this computer or the one it runs on, with nothing left to commit there, untracked files included (`repairSet.fixes[].boundCommit`, `ChangeContext.ownCommit`).
Either computer answers the branch, the commit and what is left to commit in one reading that asks for untracked files itself (`checkoutOf`, `src/core/workspace/git.ts`); a computer that cannot answer that way binds no commit.
A declaration made again keeps the commit the task has then, and none when none can be read that way: the commit kept before is bound no more (`declared`).
A fix declared alone is refused once the batch holds at another version than the one its task read, as a send-back there is (`Batches.declareFix`).
Another task's change approved at that exact commit, as when that task took the repair's delivery over, carries the same declaration (`declarationOf`, `src/core/batches/line.ts`): it joins the held batch as the fix, is measured and carried from the version that repair was verified on, ends the wait of a batch held for that repair's fix, and answers the declaration once a batch merges with it.
No other commit carries a declaration for another task, whatever its title, its content or the versions the repair's branch had before, and the commit alone puts nothing in line: only the delivered version's own approval does.
A change that carries more than one declaration, as when the task that delivers a repair's commit declared the fix itself too, is carried as the fix its batch waits for first, then as its own task's (`declarationOf`); it ends that wait, and a batch that merges with it answers every declaration it carries (`declarationsOf`).
The held version an approval verified a declared fix on stays with the approved version in line (`BatchChange.heldBase`, `enqueue`), so a change that carried another task's declaration is still carried as its own difference from that version, never whole, once that declaration is gone.
It is that exact version's alone: the combine and the commit-name check read it first for that version, with a declaration verified elsewhere or with none left, and never for another version of the same task (`carried`, `ChangeContext.checkRange`).
A combine that carries the version leaves a repair already verified on another held version that one (`withBases`).
A declared fix stays declared through every combine of the batch, its own joining included, and through Try again, a batch closed and put back in line, a batch that merged or ended without it, a new version of the fix approved in its place, and a restart; it is forgotten once a batch merges with it or its task closes (`unfixed`, `pruned`).
A fix can change lines a change in the batch added or changed: the repair builds it on the batch's branch at a version that held.
The record keeps every version that held, the one a declaration answered included, for as long as a declared fix is outstanding, and otherwise until a batch merges or ends (`repairSet.held`, `declared`).
The combine applies only the fix's own difference from the newest held version its branch builds on, as a cherry-pick does (`combine`'s `held`, `src/core/batches/combine.ts`).
Once an approval or a combine verified that version for the fix (`heldBase`), whether the fix then joined or was left out because its difference did not apply, the record keeps it with the repair, so a version of the fix approved in its place is carried from it too, until a batch merges with the fix or its task closes (`repairSet.fixes[].base`).
It is saved as soon as the combine verified it, before the batch is pushed, with the hold and the batch's version unchanged, so a push that never comes back still leaves the repair its base (`withBases`).
The record saved once the push came back keeps that base as it was saved then: by then the batch no longer says which fix it waited for, so the base `combined` works out again there is not the one saved (`Batches.recombine`).
An approval that measured the fix from it keeps it with the repair in the same write that puts the fix in line (`enqueue`), so a version approved in its place before any combine is carried from it too.
A fix left out or refused for its version stays measured from it: the repair builds it again on that version, or a new repair starts from the batch's current version.
A left-out version never joins again, even once an unreadable version can be read: the repair pushes a new version on it and has that approved, while a publication or approval refused only because the version could not be read can simply be asked again.
A record that holds only a declared fix and its versions, with no line, batch or receipts, is still saved (`RepoRegistry.recordBatch`).
Every later version of the fix is carried from it, a new version approved in its place included, and is left out, never carried whole, when its branch no longer builds on it, as when the repair rewrote the history it inherited.
One resolver answers where a fix is carried from (`fixBase`, `src/core/batches/combine.ts`): a held version it builds on; its verified version when it no longer builds on it or that version can no longer be read, which leaves it out with that reason; or the default branch, for a fix that builds on no version that held.
Before a version is verified, a held version this computer cannot read is passed over, since it can be no ancestor of a branch it holds.
Branch confirmation and approval resolve the same base for a declared fix carried by its batch, so the fix excludes the members’ commits and a lost verified base stops delivery.
A separate pull request carries the whole branch against its target and does not depend on a held batch’s base (`ChangeContext.validateRange`).
Neither route judges commit names.
The combine re-makes every member's commit, so a fix merged the ordinary way would meet the members' work as new and clash with it.
A fix built on the default branch combines the ordinary way, and a fix whose difference no longer combines with the batch is left out with that reason.
One declaration can give `sendBack` and `fix` together: the named changes go back as for a send-back, and the batch stays held at its version for that task's change (`repairSet.awaits`) until it is approved; then it is combined once, with the remaining changes and the fix (`Batches.answer`'s `fix`, `Batches.follow`).
A send-back that leaves no change and awaits no fix ends the batch: its pull request is closed, its branch deleted, and the line forms the next batch on a new pull request.
While it waits, each pass still reads the batch's pull request and its comments, so a pull request merged or closed where the project lives is followed as usual, but it combines nothing, reads no checks and merges nothing, even when its checks pass on a rerun or every member has left.
Try again ends the wait.
Every combine of an open batch, the one that takes the awaited fix, Try again and a send-back included, reads the batch branch where the project lives first, so a push whose record was lost is combined over instead of refused every time (`Batches.moved`).
When the awaited repair's task closes first, the batch stays held with no repair to wait for, and the feed says so once (`BATCH_WORDS.fixClosed`): another repair's approved fix, or Try again, ends the hold.
For a flake, the repair runs the failed checks again where the project lives, and checks that run again end the hold by the host's own reading; the flaky test still gets an owner.
A declared fix's checks run with the batch before it is approved (the captain's plan for a held batch's fix).
Once the fix's story is confirmed on its own branch at a version that builds on the newest held version, the app combines the held members, less any sent back, with the fix's own difference from that version and pushes it to the batch's branch and pull request, which run the batch's checks there (`startTrial`, `src/core/batches/trial.ts`).
It is kept as the batch's early run (`repairSet.fixes[].trial`): the batch's version, its members and its hold stay as they were, the fix is no member, and nothing waiting in line joins.
It starts only while the batch is held for its checks at its version, with no rerun declared passed and nothing queued or unconfirmed, the fix declared and its task open, the awaited fix after a send-back, and that version not approved yet; otherwise nothing is pushed.
When its combine leaves nothing out yet cannot be the run, because the fix does not build on the newest held version or a held member would wait for the change it was built on, nothing is pushed and no refusal is recorded, so the fix's approval still combines it with the held changes; its task gets one line saying why (`BATCH_WORDS.trialNotStartedTask`), and the fix's crewmate and the batch's repair, where another task, each hear it in the `batch-trial-not-started` wake, once for each version and reason (`Batches.trialsNotStarted`, kept in memory, so after the app restarts a confirmation tells it once more).
A new version, a different request title or a different squash message starts a new early run; changes to the description alone do not.
When confirming the fix's story would replace a passed early run with the same files, `open_change`'s answer names that passed run and says the earlier request title and squash message keep it (`Batches.revise`, `BATCH_OPEN_WORDS.replacesPassedTrial`).
The batch route reads a story's live validation only once the story carries an accepted verdict (`confirmBranch`, `src/core/orchestrator/changePresentations.ts`), so a Careful fix confirms its story, and starts the run, before its proof is accepted; the Batched pull requests runbook's Careful section has it do so once its code review passes and count the run as its delivery check, never a proof scenario, and its story prepared again once the proof is accepted, with the same request title and squash message, starts no second run (`docs/runbooks.md`, "Built-ins").
Each pass reads the run's checks at its commit (`followTrial`), and the batch's pull request description, the Batches panel's details card and the batch's box in Settings say its checks run with the fix before approval.
The batches view names the run while it stands, failed or passed included, with its push time and how its checks last read (`fixRun`), so the panel and Settings say whether the checks with the fix are running, still running after one failed, failed or passed, instead of a fix that will join; `checkingFix` names it only until it fails, for an older side.
A generated commit the project's checks add on the run is written again and stands as the run's commit, as on any batch.
A run that fails keeps the hold at the batch's version, its fix's version stands failed on the fix's batch check, and the fix's crewmate and the batch's repair, where another task, each hear it once in the `batch-trial-failed` wake; an approval of that version leaves the batch held and puts the fix in line at the next pass, or at Try again or a send-back when either comes first, so the combine takes it (`approvedFixInLine`).
Checks at the run's commit that then read otherwise end the failure, as they end a held version's hold.
A run that passes waits for the fix's approval and merges nothing.
Approved at the run's version and words once it passed, the run's commit becomes the batch's version, described again without the run's words, and merges as it is, after the same last look as any batch, and changes waiting in line stay there for the next batch (`promoted`, `src/core/batches/line.ts`).
Approved at the run's version and words while it still runs, the batch waits for the run: passed, it merges as above, and failed, the batch stays held as for any failed run.
Approved at another version or in other words, or with the pull request behind or conflicting with the default branch, the run is dropped and the held changes combine with the approved fixes alone, as above.
A member that left or was reworded, a hold that ended, a declared rerun that passed at the held version, another fix approved, or a batch branch moved by someone else drops the run (`trialStands`); another fix approved combines the held changes with both fixes.
A dropped run whose commit is still on the batch's branch puts the held version back there, so the batch goes on held where it was; a reworded member then combines the batch again, as without a run.
When the fix's task closes, the run is left as it is and the batch stays held.
A pull request merged by hand at the run's commit settles the fix with the members.
A batch held for its checks reads them before an approved fix joins: a version whose checks pass on a rerun merges as it is, and the fix waits in line for the next batch, still declared, with the version it was built on.
Its checks failing again take the approved fix at once, without waking a repair again.
A repair may also judge that a rerun already passed the held version or the early run's version, such as a step of the batch's own run that runs the failed tests again while the host still reads the first attempt's jobs failed, and declare it with `check_change`'s `batch.passed`, naming that version (`Batches.declarePassed`, `repairSet.passed`).
At that version only the failed checks named there read as passed (a second declaration at the same version adds its failed checks to those already answered), and any other check still counts, one that fails later included: at the held version the batch merges once the rest passed, and at the early run's version the held version stays held with its own failed checks while the credited early run stands as passed and merges at the fix's approval (`followTrial`, `promoted`).
A fix declared beside a pass on the held version, or approved meanwhile, goes to the next batch, so the flaky test stays on the default branch until then (the captain's pick in the daily velocity review: "Merge a held batch once its version passes, even on a rerun, and send a test-only fix declared meanwhile to the next batch").
The declaration is refused for any other version (naming both the held version and, when present, the early run's version), for a batch held for something other than its checks, when no failed checks are recorded yet at that version, beside a send-back, beside `batch.fix` `false` for the fix that owns that early run, and at the held version while the batch waits for a fix after one, since its held version still carries the changes sent back.
A combine at a new version drops it.
Each held batch says who has its next step, in one rule the Batches panel and Settings share (`batchHoldState`, `src/shared/batches.ts`; the panel keeps a copy, `holdState` in its `words.ts`, since a panel imports only its own files, and `src/shared/batches.test.ts` holds the two equal):

- the crew, while its repair works on it, fixes it or waits for its fix after a send-back and something moves the batch, or while the repair's rerun declaration at its version names every check the hold names now;
- the captain, while the repair's task waits on a card of theirs (a fix waiting for approval when that card merges), or while a setting where the project lives refuses the merge;
- a rule where the project lives, such as a required review;
- no one, while no repair is recorded or the recorded one closed;
- stalled, drawn as no one, while a repair is recorded and open but nothing moves the batch.

Something moves a held batch while its repair's crewmate is working or starting, or its task waits on something that ends by itself (a watched run or checks, background work, another task, a scheduled continuation or an allowance reset; never the captain's decision or Start), while a review or repair assessment of the repair's task is at work (running or starting), waits on something that ends by itself as above, or has a card up (an idle review kept for proof moves nothing), while a check still runs at the version the app reads (its own, or its declared fix's early run's commit), or while a declared fix joins it at the next pass (`awaitedJoins`).
Checks the app has not read yet, as after a restart, are unknown and count as running, so nothing reads stalled before the app knows.
Each pass reads a held batch's checks even while it waits for a fix after a send-back or holds an early run whose fix's task closed, so that unknown ends at the first pass and a check counts as running only while it does.
A rerun declaration that misses a check the hold names now is no pass: the batch reads as the rest of its facts say, so a stopped repair reads stalled.
Before the board is read the repair's state is unknown and reads as the crew's; once read, a repair the board no longer lists is closed.
`batches.list` carries the checks the declaration names (`passedChecks`; a declaration from an older home without it answers the hold's checks), whether a fix joins next (`fixJoins`) and the repair's open review (`repair.review`), read on the board, and both surfaces read them, the board rows and the checks reading through one mapping (`batchHoldFactsOf`, with the panel's copy `holdFactsOf`, held equal by the same test).
`src/shared/batches.test.ts` checks both rules over every combination of these facts, in both copies of the rule.

Only the captain's, no one's and stalled ask anything of the captain.
A held version that reads stalled on two looks in a row, a minute apart, reaches the first mate once, as the `batch-stalled` wake (`BATCH_STALLED_OPENING`, `src/core/orchestrator/noticeWakes.ts`), read from the same `batches.list` answer and board rows (`StalledBatches`, `src/core/batches/stalled.ts`); one look is not enough, since a crewmate between its turn's end and the wait it declares reads stalled for a moment.
The wake names the checks the hold names and the repair's key and state, and the first mate steers the repair, tries the batch again on its own judgment, or tells the captain on one card what stops it.
Settings → Projects shows a held batch in the Changes group of the repository's settings on its project's page (`BatchHoldPanel`, `src/renderer/src/settings/`): a title and a sentence saying who has it, naming the repair by key, the repair's latest report line while it works (`outcomeSummary`), a line naming the declared fix its checks run with before approval while that early run stands, saying when some of its checks failed or all passed, the sentence for a fixing repair saying how that run stands, why it holds and since when, a button that brings the repair's card forward while it waits on one (Review the fix or Open its card), a button that opens the repair's task, one that opens the pull request, Try again, and Send back with a reason for the chosen changes, every control reached by keys.
Try again and Send back lead only while a setting refuses the merge, no repair is working on it or nothing moves it, with a line under Try again explaining that it combines the batch again and runs every check over; otherwise they fold under Step in yourself, and the box takes the plain background of the other boxes while the crew has the hold, a warning tint for the captain's step, and a danger tint when no one is fixing it or nothing moves it.
Try again combines the held changes and any approved fix again at a new version, so its checks run again; the changes waiting in line stay there for the next batch.
If the same work combines to the branch's current or a held version, the combine advances the last commit's committer date until the version is new, without changing the work or adding a commit.
A batch waiting on a merge its host still reads as running shows in the same place (`BatchWaitPanel`): since when, a button that opens its pull request, and Try again, which closes that pull request and combines its changes on a new one, with nothing to send back since nothing failed.
The first mate sends the same answers through `app_change`'s `project-batch-answer`: Try again on its own judgment, and a send-back only on the captain's own words; it reads held batches only, so a merge still running is answered in Settings.
Its line on the feed names the answer that was asked (`ACTIONS["project-batch-answer"].done`).
Every answer names the held or waiting version it answers (`BatchAnswer`, `inf:repos:batch-answer`), so one for a hold or a wait that already ended is refused in words and changes nothing.
A merge the host refused is never sent again at that version: Try again makes a new one.
A batch GitHub removed from its own merge queue holds the same way, with GitHub's removal as its reason ("The host's merge queue").

### A change sent back

A send-back, from a repair, Settings or the first mate, keeps the captain's approval, as a failed batch of one does (INF-5097, the captain's answer Keep).
The version sent back stands as `sent-back` (`standing`, `src/core/batches/line.ts`): its merge waits on the checks, its batch check reads failed with the reason, and no Merge anyway is offered.
Its crewmate repairs it in a new version and declares that with `conflictRepair`: impact none goes in line once the branch's own checks pass, with no new card; changed-work ends the approval and goes up on a new merge card, which the app approves once its checks pass when the task merges on its own and the captain decides otherwise ("A kept merge approval" in [delivery rigor](delivery-rigor.md)).
Either way, the checks its project's rules name for a sent-back change finish at the repaired version before the declaration, or before the new card.
Where no approval covers that version, the crewmate shows a new merge card.
Each approval that covers the version sent back keeps the send-back (`MergeAuthorization.sentBack`, `recordSentBack`), and its kept merge does not rest ("A requested merge") until a repair it accepts after the send-back.
Where the approval already covered a newer version when the send-back came, as when a held batch still carried the older one, the crewmate's wake says so; once the sent-back checks pass there, the crewmate declares that newer version with `conflictRepair` from it to itself, impact none, which answers the send-back and puts it back in line with no card (`declareMergeRepair`).
Evidence: `sendBackRest.bounded.test.ts` (every sequence of up to four repairs, send-backs and answers through the host's own record writes and declaration) and `ownBatches.test.ts` (a send-back of a version the approval already moved past).
The app keeps every send-back of an open task's change on the project's batch record (`BatchSendBack`, `sentBack`): the version, the reason, the batch's pull request, the batch's failed checks, and the checks that never ran to an end there - cancelled, skipped or unfinished, as the hold last read them (`BatchHold.notRun`).
The hold reads those from the host's own facts: a manual job nobody started and a job allowed to fail that was cancelled count, while one allowed to fail that failed ran, and GitHub's row for a whole unfinished workflow run names no check.
Where no such list was kept - the host could read the checks only in part, or the batch was held for something other than its checks, such as a refused merge - the hold and the send-back carry none, and the wake and the merge card say which checks never ran is not known, without naming why.
Closing the task drops them.
A send-back made before the project moved to a new address still stands at its version there: the change comes back in a new version, approved at the new address.
A change that leaves the line because its approval or its batch belongs to the project's former address is not sent back: its approval ends, no send-back is kept, and its crewmate hears it needs fresh approval (`addressMoved`).
The app judges nothing from them and counts nothing: it carries them to the agents who judge.
The crewmate's `batch-sent-back` wake names the reason, every earlier send-back or that this is the first, the failed checks and the checks that never ran, and asks for the checks its project's rules name for a change sent back from its batch, finished at the repaired version before the repair is declared with `conflictRepair` or shown on a new merge card, since a repair declared with impact none rejoins with no card (`deliveryWakes.ts`).
The `batch-held` wake lists each member's earlier send-backs, so the repair's brief carries them.
The change's merge card says in its Batch check state how many times it was sent back, with each batch, reason and never-run checks in a list under the status line, also on a repaired version that is not in line yet (`BatchCheckFact.sentBack`, `settleCardFacts.ts`).

### The batch gap

A project can wait between batches, so more approved changes go up together and the batch's checks run less often.
Settings → Projects shows When a batch starts on every batched project's page, in its Changes group under Where changes go and its notes, and the first mate sets it through its project settings (`batchGap` on `app_change project-settings` and `inf:repos:configure`).
Everyone's default is As soon as a change is approved, which forms a batch as soon as the line holds a change and none is open.
Settings offers at most every 1, 2, 3, 4 or 6 hours (`BATCH_GAP_CHOICES`); the first mate may set any whole number of minutes, and Settings then offers that too (`BATCH_GAP_WORDS`).
The gap is the project's `batchGap` in minutes (`RepoView`, the `batch_gap_minutes` column), and `RepoRegistry` is its only writer.

The gap counts from when the project's last batch formed from the line, kept as the record's `formed` (`BatchRecord`, set by `combined`).
A batch still takes the whole line, so every change approved during the gap goes up in the next batch together.
The pass on the tick forms it on its first run once the gap has passed (`forms`, `nextBatchAt`), and the first change after a quiet stretch longer than the gap forms one at once.
A held batch's repair never waits for the gap: a declared fix, Try again and a send-back each combine the open batch again with its held changes and approved fixes alone, which forms no new batch and moves no `formed`.
A held batch leaves every change waiting in line there, however it merges, and they form the next batch once the gap has passed since the held batch formed ("A held batch").
While a change waits in line under a gap, its batch check says when the next batch starts (`BATCH_STATUS_WORDS.waitingUntil`, `Batches.status`).
The captain's Pause holds the line past the gap until Resume, and Start now forms the waiting batch before the gap has passed and moves `formed` to now, so the gap counts from it ("Batch controls").

Evidence: `src/core/batches/line.test.ts` and `batches.test.ts` ("the batch gap"), and the journey `tests/e2e/batch-gap.spec.ts`, which sets it by keys.

### The Batches panel

The Batched pull requests runbook carries a panel of its own, Batches, in its folder `resources/runbooks/batches/panel/` (`"panels": ["panel"]` in its `runbook.json`), shown on the right rail while the runbook is on ("Built-in panels" in `docs/runbooks.md`).
Its controls start, pause, resume and stop batches and try a held batch's checks again, through the same action the first mate calls ("Batch controls"); nothing in it merges a change.
It reads `batches.list` and `tasks.board`, and shows only the focused project's repositories while the project focus is on one (`docs/project-focus.md`).

`batches.list` (`batchesView`, `src/core/batches/view.ts`) answers each project repository on batched pull requests, or whose record still holds something, from the app's saved record plus its in-memory checks reading and waiting-line practice snapshot: its line with why each change waits and its practice state, its open batch with its state, hold, members, declared fixes, the fix its early run carries and checks, the changes left out and why, and the batches that ended in the last day.
Each change left out also carries what says its next step: the open review or repair assessment of its task (`reviewBuilderOf`, `isRepairAssessment`), whether its task's standing approval covers a newer version than the one left out while its newest run waits on that version's checks or has not stopped yet (`rejoins`), and whether it is an outside pull request its kept approval merges alone (`BatchLeftOut.alone`).
Nothing in it asks where the project lives.
The open batch's checks (`Batches.checksReading`) and the waiting line's practice snapshot (`Batches.practiceSnapshot`) are kept in memory and pushed with the `batch_checks` event when either changes; a batch that ends, or a restart, drops them, and the panel then says the checks are not read yet and falls back to any persisted active rebuilds on the record.
The record keeps each batch that merged or closed as `BatchRecord.finished` - its number, link, members, when it formed and ended, its outcome and how many times it held (`finishedWith`, `src/core/batches/line.ts`) - and the view lists only those that ended in the last day (`FINISHED_BATCH_KEPT_MS`, `finishedWithin`).
An older entry stays saved until the next batch ends, which drops it.
`batches.list` is read again on each change to a batch record (`repo_batch`), each new checks reading (`batch_checks`), a project set up, configured or removed, each change to a task record (`task_changed`), which moves a left-out change's next step, and once a minute, so a batch leaves Last day a day after it ended; an answer the same as the last is not delivered.

Collapsed, the panel's header says the open batch's state and how long it has held it ("checking 49m"; "waits for" and a task's key while it is ready to merge and that task's crewmate owes an answer to the captain's newer words, "Words to a change's crewmate"; for a hold, who has it: "repairing 5m", "rerun passed", "needs you 5m" or "held 5m", and "checking fix 12m" from the run's push while the crew has it and the early run with its fix still has checks running) and how many changes wait and are left out.
Its first words are bright unless the crew has the hold, and its left-out count is bright while a left-out change needs the captain or no one, as every panel marks what needs the captain.
Open, it shows:

- the open batch: a dot for its state, its number and size, and beside them the collapsed header's own words for what is happening and how long ("checking 49m", "repairing 14m", "needs you 14m"), for a hold a sentence saying who has it ("A held batch") with the repair's key as a button and its latest report line, its checks as a bar with how many passed, failed and running ("72 passed · 2 failed · 9 running") only while a check at its version or its early run's commit runs (a new batch, a rerun of the failed jobs, the early run with a fix, or checks still finishing after the first failure; failed checks are red in the bar and its count, the bar's failed part at least 3 pixels wide), Review the fix or Open its card while the repair waits on a card of the captain's (bringing that card forward through `point.showCard`), and Open in Settings while Settings holds the captain's next step: a setting, a rule, no repair or nothing moving it.
  It names no failed check, no fix and no member: a held batch whose checks all ended shows no bar, since a bar that cannot move shows no progress, and the details card lists each failed check by its whole name, the declared fixes, the early run with a fix and how it stands (`fixRun`) and every member;
- one row for the changes waiting, with why they wait beside it, and under it one counts line (`practiceSummary`) whose parts add up to the changes waiting: how many fit, are rebuilding, wait on an earlier repair, wait for another change named by its key (`practiceWaitsKey`: a part practice skipped because the change it is built on, or a change its rebuilt version carries, has not merged and is out of line, has not combined, or is at a version the part is not yet built on), or are not checked yet (no practice result for that version, as after an app restart until the next pass), a held batch's declared fix waiting there by its key, since practice never checks it, and `on held snapshot` when practiced against a verified held batch; while the open batch is stale, a change that clashes on its early run counts as clashing (`practiceClashes`) and the line reads `on early run` (`practiceOnTrial`), and with no early run standing, each change practice has no reading for waits for that batch (`practiceWaitsBatch`), counted as waiting for its repair while it is held and for it to combine again while it is not; the details card says how each one fits the next batch;
- a row for each change left out, ending with its next step and who has it, in one rule the panel and its details card share (`leftOutNext`, `src/shared/batches.ts`; the panel keeps a copy in its `words.ts`, and `src/shared/batches.test.ts` holds the two equal), the first that holds winning: "needs your merge" while its task waits on its merge card, "needs your answer" while it waits on another card of the captain's, "rejoins after checks" while its kept approval carries to a newer version whose checks run, "rebuilding" while its crewmate's turn runs or starts, "in review" while a review of it is open, "waiting for checks" while the app watches its checks or a run for its crewmate (a `checks` or `run` wait on its board row, `waits`), "after" and the key of the change ahead it clashes with, "merges alone" for an outside pull request its kept approval merges alone, "crewmate idle" while its task is still open with none of these, and "no one on it" only once its task closed or the board does not list it; a carried approval comes before the crew, since an open review never holds its merge.
  A batch pass drops the left-out note of a task that closed (`pruned`, `src/core/batches/line.ts`), so "no one on it" shows only until then.
  The captain's steps and no one's are bright.
  Each row leads with its task's mark as the Tasks panel draws it (`TaskStatusMark` from `taskStatusOf`, in `Row`'s `mark`); a change whose task the board does not list keeps a dot by the held batch's rule: the captain's color for the captain's, busy for the crew's, a ring when nothing is needed and danger for no one.
  Resting on a row, or the keyboard's focus on it, shows its next step in a sentence and why it was left out in the app's label (`docs/keyboard.md`, "Facts shown on rest"), and its name carries the same words; the reason keeps its English words, as its crewmate reads them;
- Last day, closed until opened, with each batch that ended.

The repair's key and a left-out row open their task, and resting on a left-out row peeks at it; a left-out row whose task waits on a card of the captain's brings that card forward instead (`point.showCard`).
Open in Settings opens the held batch in Settings → Projects with focus on it; the details card offers Open in Settings for every hold.
Its rows, the repair's key and its controls are one Tab stop, inside which the arrows, Home and End move; the Last day toggle is a second Tab stop, and F6 reaches the panel as any panel.
Its header button and the command Show your batches put up its wide details card (`cards/details.tsx`), the same groups in full words - the state with its time, who has a hold, the checks counts and when they were read, each failed check, the declared fixes and the fix its checks run with before approval, every member, each change and why it waits with the practice snapshot it was checked on, each change left out with its next step in a sentence and then why - and a table of the last day's batches: batch, changes, formed, ended, how long it took and times held.
A batch's row puts up the same card on that batch: the open batch's row marks its group and makes its first change the card's roving stop, and a Last day row scrolls its batch's row in the table into view, marks it and makes it the card's roving stop (`BatchFocus` in its `words.ts`, handed as the card's data).
The waiting row, the header button and Show your batches open it unmarked.
The card's tasks and its Last day rows are one Tab stop with the arrows inside, and F6 into the card lands on that stop, the marked batch when the card opened on one.
A card page born again when the captain pages back keeps its mark and its stop without moving focus again (`card.keep`).
The panel has no link to the batch's pull request, since a panel's frame opens no links; Open in Settings reaches the button that opens it.

Under the waiting row the panel offers Start now and Pause, or Start now and Resume while new batches are paused; under a checking batch it offers Stop, which asks inline first ("Stop batch #N?"); under a held batch it offers Review the fix or Open its card while the repair waits on a card, and Try again (with a line explaining what it does) beside Open in Settings only while a setting refuses the merge or no repair is working on it — while the crew or captain has the step, by-hand overrides live in Settings → Projects under Step in yourself.
A held batch offers no Stop.
A refused control says why in the panel, under the row it belongs to.
The controls join the rows' Tab stop, and the commands Start the next batch now, Pause new batches, Resume new batches and Stop the open batch reach them with no default keys.
A control pressed in the panel hands the keyboard to what replaces it once that draws: Pause to Resume, Resume to Pause (or the open batch when none waits), Stop to the waiting row and Start now to the batch it formed (`focusAfter`).
After Pause or Resume it stays on the control until the panel draws the pause set or cleared (`showsResult`), since a `batches.list` answer read before the control took can still arrive after it; a refused control keeps it, and a person who moves it meanwhile keeps it where they put it.
A window on another computer and Infinitary on iPhone and iPad show the controls once the first mate lists `panel-settings-from-a-view` and the device may do more than read (`docs/ui-plugins.md`, "Changing settings").
While new batches are paused the waiting row trails "paused" and how long in the captain's color, the line says when the captain paused them, the collapsed header is bright, the panel stays on the rail, and the details card says so; a stopped batch shows in Last day as "stopped by you".

Evidence: `src/core/batches/view.test.ts`, `line.test.ts` ("a batch that ended"), `batches.test.ts` ("the open batch's checks reading"), `src/shared/batches.test.ts` ("what happens next to a change left out of its batch"), the browser test `tests/browser/batches-panel-focus-handoff.test.tsx`, which draws a stale answer between each control and its result, the browser test `tests/browser/batches-details-focus.test.tsx`, which presses a batch's row and reads where the card opens, and the journey `tests/e2e/batch-panel.spec.ts`, which walks the panel and its details card by keys on a disposable GitHub.

### Batch controls

The captain controls a batched project's batches by hand from the Batches panel or by asking the first mate, which both call one asked-tier action, `project-batch-control` (`inf:repos:batch-control`, `Batches.control`).
An app panel may call the actions its manifest names (`appPanelChangeGrant`), and the Batches panel names `project-batch-control` and `project-batch-answer`, so its controls work from a window on another computer as well (`docs/ui-plugins.md`, "Changing settings").
Each control's feed line names who did it.

- **Start now** forms the waiting batch at once, clearing a pause, and moves `formed` to now.
  It is refused while a batch is open or when nothing in line can go.
- **Pause** saves a pause on the project's record (`BatchRecord.paused`), and no batch forms from the line while it is set (`forms`); it survives a restart, and a second pause keeps the first one's time.
  Nothing else takes the line into a batch while it is set: a batch every member left ends instead of taking the line, and a batch closed to replace a merge the host waited on goes up again with its own changes alone (`follow`, `replaceWaited`).
  A held batch's own approved fix still joins its held batch, as its repair needs.
  Each waiting change's batch check says new batches are paused, whether a batch is open or not (`BATCH_STATUS_WORDS.paused`).
- **Resume** clears the pause; the next pass forms the waiting batch once the gap has passed.
- **Stop** names the open batch's version and closes it: the app closes its pull request, reads it back, deletes its branch, puts its changes back at the front of the line in their order with their approvals, records it in Last day as stopped by the captain (`stopped` on its `finished` entry) and pauses new batches.
  It is refused once the batch ended or moved to another version, while it is held (its repair or Try again answers it), once it is in the host's merge queue, and while its merge is sent but unconfirmed.
  A pull request that merged meanwhile is followed as merged; a close the host refuses keeps the batch open and says so.
  When the pull request cannot be read back after the close, the app saves the pause and says the close is unconfirmed; a later pass that reads it closed puts its changes back in line, still paused.
  Stop closes and reads back the same way the app replaces a batch whose checks the host waited on (`BatchMerges.closeAndReadBack`, which `replaceWaited` also calls).

Once the stopped batch's pull request reads closed, the app cancels the runs still queued or running at its version (`Forge.cancelChecks`), since they can no longer merge anything: GitHub Actions runs that a push to the batch's branch or its pull request started (GitHub lists a run's pull requests only while they are open, so the branch decides), GitLab pipelines that speak for its version on its branch or its merge request's refs, and Bitbucket Pipelines at its version on its branch or for its pull request.
Bitbucket Data Center offers no cancel, since another service posts its build statuses.
A cancel the host refuses is one Activity line naming the host's words (`feedBatchChecksNotCancelled`), and the stop stands; a Stop that is refused, or whose close is not read back closed, cancels nothing.
A project on another delivery refuses every control.

Evidence: `src/core/batches/batches.controls.test.ts`, the seeded property test `batches.controls.property.test.ts` (no batch forms while paused, Start now forms only with none open, a stopped batch never merges at its stopped version and its changes return in order with their approvals, and checks are cancelled only at a stopped version whose pull request read closed, once per stop), the provider tests of each host's cancel (`providers/github/batches.test.ts`, `providers/gitlab/batches.test.ts`, `providers/bitbucket/bitbucketForge.test.ts`), `src/core/core.settings.test.ts` ("pauses and resumes a batched project's new batches from the first mate"), and the journey `tests/e2e/batch-panel.spec.ts`.

## A project that still carries the team queue's files

Earlier versions of Infinitary shipped a team queue: a workflow the project carried, which tested approved pull requests together and answered a commit status named `infinitary/queue`.
The app ships and reads no such queue now, and nothing in it writes that status where a project lives.
A batched project that still carries those files gets batches of the person's own like any other, from the first start of this version.
A status of that name a host still carries on a version is left out of every reading of the change's checks, since it says nothing about the change now (`hostChecks`, `src/core/orchestrator/changeChecks.ts`).
A card an earlier version put up while a batched choice waited for a queue workflow comes down with its reason (`queueSetupCardId`, `QUEUE_SETUP_WITHDRAWN`).

The app looks once in each project whose host could run that queue, at start and after a merge in the project (`TeamQueueLeft`, `src/core/orchestrator/teamQueueLeft.ts`).
The look reads the default branch for the files the queue kept there, by the names it shipped them under (`Forge.teamQueueLeftovers`; `TEAM_QUEUE_FILES` in each host's part).
Where it finds one, it also reads whether a rule of the default branch still requires the status, and names that rule as the host does: a rule set by its name, or the branch protection rule of that branch.
A rule that cannot be read, such as one the sign-in may not see, names nothing.
A read that fails marks nothing, so a later look reads again; a read that answers is kept on the project's row and never made again (`RepoRegistry.recordTeamQueueLooked`).
A project with no such file is told to nobody.

A project with such files reaches the first mate once, as the `team-queue-left` wake (`TEAM_QUEUE_LEFT_OPENING`, `src/core/orchestrator/noticeWakes.ts`).
The wake names the files and the rule, and the first mate offers once, on one decision card, a task in that project that removes them with a pull request: the files, any line of the project's own CI that includes or runs them, and the queue's labels and key where the project lives.
A required status nothing writes holds every pull request there, so the card and the task's brief name the rule and say that someone who may change the project's rules has to drop the requirement.
Not now leaves the files where they are; the app tells each project's files once.
Evidence: `teamQueueLeft.test.ts`, `githubForge.test.ts` and `gitlabForge.test.ts` ("the team queue's files a project still carries"), and `changeChecks.test.ts` ("leaves out the status the team queue left on a version ...").

## The check watch

The host reads a change's checks for the crewmate while they run, with plain forge calls and no model turn (`src/core/orchestrator/checkWatch.ts`).
It wakes the crewmate once when the first check fails and others are still running, and once more when the checks finish.
Before it, a crewmate re-read `check_change` until its checks settled - up to 40 full-context model turns on one task.
The design follows the firstmate repo's PR poll: a watcher that is not a model, bound to the change and its head, never doubled.

- **Armed** by a reading that finds a check still queued or running (`ChangeChecks.record`), on a forge whose `hasChecks` is true: the crewmate's `check_change` or the merge card's CI gate.
  A reading that is only held back by a check waiting for a person to start it arms nothing: nothing is left to finish.
  A plain Git host or a project kept on this Mac has no checks, so nothing is watched and `check_change` says no wake will come; a new forge kind with checks implements `checks()`, sets `hasChecks`, and is watched with no change here.
  A project recorded as running no checks arms nothing for a reading where no check ran, and `check_change` says no wake will come ("A project with no checks").
- **Durable**: the watch is a delivery fact on the task, `ciWatch { head, since, nextAt, tries, failureSeen }`, so it outlives a restart and ends with the task.
  A reading at the head already watched keeps its start.
  `failureSeen` means the early wake for that head already went, or the crewmate already read a red check, so that wake is not sent again.
- **Read** on the shared 60 s tick (`CrewWatch.pollCheckWatches`, through `ChangeChecks.readWatched`): every minute for 10 minutes, then every 2, up to the two-hour bound.
  Every successful reading updates the saved reading time, even when running checks keep the same status and head, so the reading time shown on rest stays current.
  A reading - the watch's, the quiet refresh's or `check_change`'s - records a `ci` event only when it changes the check state: the status, the head, or the repair ledger (a failure first seen there or a crew declaration).
  A reading that changes none of them adds no CI event; it advances the reading time and retains observation-forwarding bookkeeping (`changesCheckState`).
  Raw readings retain named failure history without settling repairs or counting attempts.
- **Quiet refresh** continues every five minutes (`CHECK_REFRESH_MS`) for live tasks with a recorded open pull request, even after a watch ends, using the same reading and delivery facts.
  It also reads on the first tick after the crewmate's turn ends (`idleSince` later than the last reading), since that turn may have pushed a new version from its shell, which tells the app nothing (INF-3092); a standing watch reads then too.
  It runs on the shared tick after a restart too and backs off unreadable checks.
  It counts from the saved reading time, whichever pass recorded that reading; only a read that recorded nothing (a failed read, a spent allowance or a merge confirmation alone) backs off from when it ran.
  Changed raw readings retain a durable `ciObservation` identity until a crew tool response or the existing inbox forwards them.
  The quiet reader forwards changed observations once, including across a restart; only the crew's declaration changes readiness.
  Unchanged readings start no model turn.
  A reading of finished checks also carries how GitHub reads the open pull request at that version (`WatchedReading.readiness`); when it reads clean at the version a kept approval waits on GitHub's branch rules (`protected`), the reader runs that approval at once, with no turn of the crewmate's (issue #1170, `waitsOnRulesAt`).
  GitHub announces nothing when its rules let go, which can be moments after the checks pass, so the read on the tick after the watch's end, or the next quiet refresh, sends the merge without waiting for the rules' next timed try ([delivery rigor](delivery-rigor.md), "Waits").
  The same tick reads each live task's recorded pull request by number, independently of check completion, dependencies or a captain gate.
  A confirmed external merge immediately records `ci: merged`, but PR ownership alone never closes its task.
  The crewmate's open merge card for that pull request declares with `after: close` that its merge finishes all the task's work, at the version the card was shown for (INF-2744); the card is the one writer of that declaration.
  Only that matching declaration, an idle task with no running jobs or pending/in-flight instructions, and the existing child and dependency close checks allow `SettleService` to close the task as merged without a discard or another approval.
  Otherwise the task, instructions, cards and working copy stay intact, and one durable wake per merged version tells the crewmate the merge happened so it can continue or declare completion without asking again.
  When the declaration already holds and something else keeps the task open, the wake names what declared it, the open merge card or the captain's kept approval, and asks for no merge card (INF-3799).
  When nothing declared it and that pull request's merge card would be refused, the wake gives the refusal `check_change` gives and asks for the merge's report instead (`ChangeMerge.mergedStory`).
  An automatic close records the closed state synchronously before awaiting idle runtime shutdown, so new guidance cannot be accepted and then purged during that wait.
  This monitor survives a plain-reply “I'll merge the PR” choice without interpreting the button's words; it follows the task's recorded pull request, not unrelated pull requests reviewed by that task.
  A missing, unreadable or closed-but-unmerged pull request never closes the task, and its named read continues on later ticks.
  A local-only task's branch merged outside the app, such as by a person's own `git merge`, is read on the tick's `local-lands` rider (`CrewWatch.readLocalLands`, `SettleService.reconcileLocalLand`): once the branch's head is in the branch its work lands into (`landingBranch`) and is the version its open `after: close` merge card was shown for, the task closes done/landed under the same idle and close checks, writing nothing; a merge card pressed for a branch already in lands it the same way.
  A named pull request needs only the project's saved host identity, not a reachable working copy or local project folder.
  A working copy on an unreachable computer remains recorded as present until `PlacedSessions` and `PlacedCopies` save its unmerged work and retire it on reconnection; the task itself is already done.
  It skips a task idle behind another task, the work posture the Tasks dot shows as blocked by another task (`CheckWatcherHost.idleBehindOtherWork`): the host does not read that task's checks while it waits, and its crewmate reads them itself on resuming.
  A settled result or same-head rerun updates displays without a diagnosis wake; a new head whose checks are running arms the ordinary bounded watch.
- **A branch-only change** (INF-6241), the pushed branch of a project that merges in batches of its own, once a reading has named its version (`readsBranch`), has no quiet refresh: it is read on the first tick after the crewmate's turn ends, when a run watch starts on it, and every minute while its merge card waits under a captain's reply or is held for its new version (`versionAwaited`).
  A merge card held for the read after the turn starts it at once (`CheckWatcher.readAfterTurn`), and a failed read counts as done (`afterTurnReadOwed`).
  A read that starts while the crewmate's turn or one of its background jobs runs (`working`) can miss a push that work still makes, so the read after that work ends is owed again.
  A reading at a new version arms a watch only when a check there is running or queued: none started, or only checks a person starts, arms none.
- **A local-only change** (#483), once a merge card offered it (`readsLocal`), has nothing where a project lives to read: on the same ticks as a branch-only change, the watch reads the commit its working copy has checked out (`recordLocalTip`) and records it with the time of the reading as `TaskDelivery.localTip`, writing nothing when that commit is unchanged.
  A failed read holds nothing; what the reading holds back or takes off a merge card is in `docs/card-threads.md`, "A reworked merge card", and `docs/delivery-rigor.md`, "A card behind its change".
- **Never stuck on one read** (INF-7527 part B): a read of a task that has not settled after five minutes (`REQUEST_QUIET_MS`) is let go and counts as a failed read, so a later pass reads the task again; its GitHub fetches that join the request signal are aborted then, and its late end clears no newer read's mark.
- **Bound to the head**: a new head where the project lives re-arms the watch for it, and only the head it last saw is woken about.
  A reading the crewmate takes itself that finds the checks finished ends the watch (it already knows); the merge card gate's does not, so the crewmate still hears.
- **Two wakes at most** for one head, each a `checks-settled` steer on the crewmate's own lane, the supervisor's, through the ordinary steer path (it resumes an idle task).
  The first is `first-failure`, naming each red check, while others are still running.
  A read that first sees a failure and also sees the checks finished sends only the end wake.
  At a version the captain's standing approval covers, a finish with every check passed sends no wake and runs the approval instead, and any other wake carries the approval's line (INF-4018, `docs/delivery-rigor.md` "No second card for an approved version").
  A `gone` wake after the pull request read merged outside the app carries no approval line, since nothing is left for the approval to merge or repair (INF-4161).
  The end wake carries the finished check states without a passing verdict; `timed-out`, still running after `CHECK_WATCH_BOUND_MS` (two hours), or with no check started in that time (`noneStarted`), when it names the absence declaration instead; `gone` (no open change for the branch); `unreadable` (a sign-in, permission or other refusal; a transient failure reads again inside the bound).
  A spent hourly allowance is not a refusal: the watch keeps standing, wakes nobody, and reads again at the reset GitHub named (`ForgeAllowanceSpent.resetAt`, INF-2149); the quiet refresh and the merge read wait the same.
  Each wake is named by the watch and the event (`check-watch:<head>:<since>:failure` or `:end`), and the inbox records the name with the row it queues (`InboxStore.enqueueSteerOnce`), so a restart between the wake and the clear never sends it again.
  A wake recorded before the early wake existed, named `check-watch:<head>:<since>`, still counts as the end wake.
  The watch relays failure states without deciding readiness; the fact reader retains any explicit allowed-to-fail metadata.
  The early wake spends no repair round and does not change how a pull request goes green.
- **The idle ladder** reads a standing watch as the task moving (`Witnesses.checksWatched`, `docs/report-sort.md`): the crewmate that ends its turn to wait is neither nudged nor reported stuck, and its report wakes nobody until the checks finish.
  The early wake does not clear the watch, so the task still reads Waiting for checks.

## Comments on a pull request

While an enabled runbook asks for the `pull-request-comments` wake (`docs/runbooks.md`, "Built-ins"; Pull request comments starts off), the host reads new comments on a followed pull request and wakes its crewmate, with plain forge calls and no model turn (`src/core/orchestrator/pullComments.ts`).

- **Which pull requests**: each live task's current change, when its crewmate's conversation was served guidance that asks for the wake, read on the quiet refresh (`CheckWatcher`'s `readComments`, after the merge read): its own pull request, or one it was pointed at with `check_change` `pull` (`currentChange`).
  The host records which wakes that guidance asks for when the conversation opens, and when a policy notice adds guidance (`servedWakes`, `Runbooks.crew`), so a crewmate whose conversation opened while the runbook was off is never woken about guidance it does not hold.
  Each pass of a batch of your own reads the batch's pull request (`Batches.follow`), for the changes whose crewmates were served it.
  A merged or closed pull request is not read.
- **Only when it moved**: the reading is a delivery fact, `commentCursor { number, updatedAt, seen }`; while the pull request's last-changed time equals the cursor's, nothing is asked for, and otherwise GitHub's lists are asked only for what changed since it (`readPullComments`, `src/core/forge/providers/github/comments.ts`): conversation comments, line comments and submitted reviews.
  On Bitbucket the one comment list is read, 100 a page up to ten pages, and only comments changed since are kept (`readBitbucketPullComments`, `src/core/forge/providers/bitbucket/comments.ts`): a comment with `inline` is a line comment and `parent` names the one it answers; a deleted or draft comment is left out, and an approval carries no words, so it is no comment.
  Bitbucket's pull request keeps its `updated_on` when someone comments, so its reading names no last-changed time (`BitbucketForge.pull`), nor does Data Center's: every reading there reads the comment list, and the cursor's `seen` keeps each comment to one wake.
  On Bitbucket Data Center the pull request's activity is read, 100 a page up to ten pages (`readDataCenterPullComments`, `src/core/forge/providers/bitbucket/dataCenterComments.ts`): each comment activity carries the comment and its replies, the newest reading of an edited comment is kept, a comment on a line names its file and line in the activity's anchor, and a deleted or draft (`PENDING`) comment is left out.
  The forge is handed `seen` too, so a comment already read asks for no account or permission again, and a reading with nothing new costs the comment list alone.
  The first reading of a pull request reads every comment already on it.
  For a crewmate told of the wake, a pull request's last-changed time alone no longer sends the contribution-updated wake; a state change still does, and an untold crewmate still hears every activity.
- **Whose comments**: the crewmate's own replies are left out by id, since they share the captain's sign-in: the gateway keeps the id of each comment, line comment or review a crewmate's `github_write` sent, on whichever project it went to (`sentComments`), and a line comment inside such a review is left out by its review.
  The kept ids are read after GitHub answers the reading, so a reply sent during it is the crewmate's own too.
  The app's story comment and its comments that carry a batch's stories, by the story marker in them, and a review with no words are left out too.
  Every other comment wakes, the captain's own included.
- **The wake** names each new comment's id, kind, author, the author's relation and its file and line, never its words, which the crewmate reads itself with `github_read` as outside data.
  The relation comes from GitHub's facts: `bot` for a bot account, `you` for the signed-in person, `can-write` for an owner, or for a member or collaborator whose permission on the project GitHub names as admin or write, which folds every role, a custom one included (`GET /collaborators/{login}/permission`, once per author per reading), `cannot-write` for anyone else.
  When GitHub refuses that lookup, a member or collaborator counts as `can-write`.
  On Bitbucket an `app_user` is `bot`, the token's own account is `you`, and an author whose repository permission Bitbucket names as write or admin is `can-write` (`GET .../permissions-config/users/{account}`, once per author per reading); only a repository admin may read that, so when Bitbucket refuses it the author counts as `cannot-write`.
  On Bitbucket Data Center a `SERVICE` account is `bot`, the token's own user is `you`, and an author the repository's or its project's user permissions name with write or admin is `can-write` (`GET .../permissions/users?filter=<name>`), with the same refusal rule.
  One wake per reading, named by the comments it carries (`pull-comments:<number>:<digest>`), so a restart between the wake and the saved reading never sends it again (`InboxStore.enqueueSteerOnce`).
- **A batch's comments** go to the changes they are about: a line comment to each change whose commit changes its file (`Forge.commitFiles`), any other comment, or one whose file no commit changed, to every change; the wake names the change's commit and how many changes the batch carries.
  The batch's cursor is kept on each of its changes' tasks.
- Every judgment about a comment - fix it, ask the captain, answer or let it be - is the runbook's crew section, never the host's.

## A main failure's wake

A pull request held because a check also fails on the branch work goes into, the default branch unless the project sets a working branch, hears that branch's own finished checks, without waiting for the named task to close (INF-833 Fix 4), and its crewmate judges whether they clear the wait.
The standing baseline diagnoses name the checks, and so does the recorded default-branch run of each check that fails at the change's current version while a merge card stands at that version (`TaskDelivery.mainChecks` and `completionOffers`; `standingBaselineChecks` in `src/core/tasks/dependencyWaits.ts`), so a merge card that says a check fails on main too is watched without a diagnosis, and a crewmate still driving its checks hears no wake about main.
On the check watch's tick, one read per project asks the forge for the checks of the branch work goes into, the working branch when the project sets one (`Forge.branchChecks`, `ChangeChecks.readDefaultBranchChecks`).
A reading wakes nobody until it is final: an incomplete reading, a read problem, no checks or any pending check sends nothing (`MainCheckWatcher`, `src/core/orchestrator/mainCheckWake.ts`).
Each waiting task then hears one `main-check-observed` steer per commit, through the ordinary steer path, naming the commit and each check's state; the host declares no readiness, and the crewmate judges whether the reading clears its wait.
The inbox records `main-check-finished:<sha>`, so a restart does not send that commit's wake twice, and a later commit's finished reading does.
The named task's close still resumes the crewmate.
On Bitbucket and Bitbucket Data Center the reading is the build statuses on the main branch's head.
A host without `branchChecks` — a plain Git host, and GitLab until it can read a branch's checks apart from a merge request — keeps that close as the only resume.
A failed read waits out the check watch's slow pause and wakes nobody; on a spent hourly allowance it waits until the reset GitHub named, when that is later.
The same branch reading answers a crewmate's own failed check at once: a reading of the task's pull request that finds a check red records the default branch's newest run of it as evidence ("Check facts and crew judgment", INF-1915 fix 1), so the diagnosis a `baseline-blocked` classification needs starts from a typed fact rather than a second read.

## The checks cell's time

Wherever the app shows a task's checks - the fact strip on the crew summary and the task record, and the merge card's Checks state - it says how long they have been running, or how long they took, counted by the host's own times (INF-587).
`checks()` keeps each check's start and finish where the host gives them (`ForgeCheck.startedAt`, `finishedAt`): a GitHub check run's `started_at` and `completed_at`, a commit status's `created_at` and, once settled, its `updated_at`, a workflow run not yet listed as a check by its `run_started_at`, and a GitLab job's `started_at` and `finished_at`.
Every reading writes `ciStartedAt` and `ciFinishedAt` on the task's delivery facts (`checksTimes` in `src/shared/checksSpan.ts`): the first check's start; once green the last check's finish; once red the first failure's finish.
A merge card's Checks state on a reading that carries the batch check shows no duration, since that reading's times span the change's place in its batch ("Batches of your own" above).
A reading with no start clears both, so a new version starts the count again, and a rerun that the host lists as the newer check counts from its own start.
The task record's cell reads `running for 15m`, `passed in 14m · 5m ago` or `failed after 9m · 5m ago`, in whole minutes redrawn each minute (`src/shared/checksSpan.ts`); on rest it shows when the first check started and when the app last read them.
The merge card's Checks state says `running for 15m`, `passed · 5m ago` or `failed · 5m ago` in the open, and keeps the counts, how long the checks took and both times for rest (`checksRestWords`, INF-3709's plan).
The crew summary says the checks as one state with that time beside the pull request, with no counts and no `ago` (`running for 11m`, `checkSnapshotState`, INF-2528).
A reading of an earlier version of the change says `not read for this version` there, as the task record does, never that version's result (`currentCheckState`, INF-2538).
Checks that have not started, not read yet or merged outside the app show no time.
The first mate's own facts keep the reading's age (`ciFact.ts`), because it judges a reading's freshness by it; Activity and the Now line keep each reading's own time.

A task with no change yet shows the run it started by hand instead, when the app watches one (INF-594, "The run watch" below).
The run reader keeps the host's times (`WorkflowRun.startedAt`, `finishedAt`): a GitHub run's `run_started_at`, the latest attempt's start, and once completed its `updated_at`, because a run has no `completed_at`; a GitLab pipeline's `started_at` and `finished_at`.
Every reading of a watched run - the crewmate's short read and the minute reader's - writes `runChecks` on the delivery facts (`runChecksOf` in `src/core/orchestrator/runWatch.ts`): the run, its state (running, passed, failed or cancelled), its times and the reading's time.
It stays after the watch ends, so a finished run says `passed in 3h 26m · 5m ago`.
A reading of another run replaces it only when that run started at or after it, so the newest run shows.
The run is read by its number, never by its commit, which may carry other checks; a task with a change shows the change's checks.

A merge card shows each requested run the app watches for the version on offer in a state of its own on its status line, because the Checks state counts only the pull request's own checks (INF-3220).
Every reading of a run still going keeps on its watch the run's version, its page, whether it is queued or running, since when the app's readings have seen that state, and when it read (`RunWatch.reading`, `watchReadingOf` in `src/core/orchestrator/runWatch.ts`).
A run reads as queued while none of its jobs has a machine, so a run whose first jobs finished while the rest wait for one reads as queued too.
The state is named by the run, such as `phone`, and reads `queued for 1h 27m` or `running for 5m`, linked to the run's page; on rest it names the run's number and version and when the app read it.
A run read at another version shows no state, and the state goes when the watch ends (`watchedRuns` in `src/core/orchestrator/settleCardFacts.ts`).

## The run watch

A crewmate's short `read_workflow({ runId })` of a run still going saves a watch in the task's `runWatches` delivery facts (`WorkflowEvidenceService`, `RunWatcher`).
The short read says the app is watching and tells the crewmate to end its turn, never sleep or loop on reads.
The run and its latest jobs are read on the supervisor's shared 60-second tick, through the project's forge and app-owned sign-in, with no model turn and outside the gateway's 200-call budget.
Each task watches up to five runs, each for three hours from its first read; another read preserves that start, and an over-cap read explicitly says no wake will come for that run.
A latest-attempt reading follows a GitHub rerun without starting another three-hour bound or adding wakes.
GitLab has no attempt counter: its pipeline stays the same number, and its jobs list omits retried jobs.

The watch queues at most two typed `run-watch` steers on the crewmate's own durable lane: the first failed job while the run still goes, then the run's end.
Each names the run and attempt, and failures name job numbers, names and the failed step or reason when the host supplies one.
If the first failure reading also sees the run ended, only the end wake goes.
GitLab jobs marked `allow_failure` do not send an early wake; GitHub exposes no such flag in its jobs API, and a continue-on-error job reported successful is not a failure.
The watch never guesses allowed failure from a job's name.
The end names passed, failed or cancelled; a run still going at three hours, a gone run or an unreadable run sends an end wake too.
A typed transient host failure reads again within the bound, and a spent hourly allowance reads again at its reset, also within the bound; a sign-in or other permission refusal ends the watch immediately.
An incomplete jobs list is named on a failure wake rather than claiming every failed job was seen.
A run of the open batch's branch, read by a task that is not one of the batch's changes, carries the batch on its failure and end wakes (`runBatchFacts`, `src/core/orchestrator/ownBatches.ts`; INF-4574).
For a batch of several the wake says the app holds the batch and the first mate starts one repair that owns the failure, so the crewmate finds that repair by the batch's pull request and names or waits on it, unless its own task is the repair; for a batch of one it names the change's own task as the owner.
A run of an earlier version of the batch that ended cancelled says the app replaced it with a newer version, naming the batch's pull request and current version, so the crewmate watches that run instead.

Wakes use `run-watch:<runId>:<since>:failure|end`, recorded by the durable inbox's ordinary once mechanism.
A restart preserves each watch and each sent name, so neither wake goes twice.
A closed task receives no wake; an overlapping crewmate read or close supersedes an outstanding poll.
A crewmate's own short read of failures suppresses the early wake it already knows, and its short read of an ended run clears the watch without a wake.
Starting and ending a watch each writes one task timeline line.
While a watch stands, `checksWatched` keeps the idle ladder from nudging or reporting the task stuck, and its existing posture reads Waiting for checks.
Each reading also keeps the run's state and host times for the checks cell ("The checks cell's time").
An ordinary reading saves that checks cell with its own time, any newly failed jobs and the watch's next read in one write; a reading that wakes the crewmate saves its checks cell and failed jobs before the wake goes out (INF-2220).

The run watch never writes pull request check readings, diagnoses, repair counts or merge permission; like the short read, it keeps the run's failed jobs on the repair ledger ("A workflow run's failures" below).
`check_change` remains the pull request fact reader and declaration seam; `github_read`, job log reads and downloads keep their existing contracts.
An accepted own-project `github_write` dispatch with `workflow_run_id` arms the run watch immediately and says so.
The crewmate sends `"return_run_details": true` itself; the app never adds it, because older GitHub Enterprise servers may refuse it.
A GitHub dispatch that does not send `"return_run_details": true` gets no run number back, so the app lists that workflow's dispatched runs before sending it and again after, up to three times while GitHub queues the run (one budgeted call each, `GithubGatewayService.dispatchBaseline`, INF-1428).
The one new dispatched run on the dispatch's ref is its run, and the answer names it beside the watch's own words.
Two new runs are someone else's race and the app never guesses between them; then, as when the listing cannot be read, the answer says to find the run through `github_read` and take the short `read_workflow` read.
Never repeat an accepted write to obtain its number.
Accepted GitHub run reruns use the route's run number, and job reruns read the job's `run_id` through the gateway (one budgeted call).
GitLab pipeline starts use the returned pipeline `id`, pipeline retries use the route's number, and job retries or plays use the returned `pipeline.id`.
The watch is armed before reading the run, so a rerun still being queued cannot clear it through a stale ended-run reading.
An existing watch keeps its original bound and sent wakes; a rerun after that watch ended starts a new watch.
A write kept for the captain arms no watch until the captain's click sends it successfully, and writes outside the task's project never arm one.
The five-run limit still applies; a full watch list or an unavailable run number explicitly says to take a short read later.
Reruns of a task's pull request still record its existing rerun reservation and read its checks separately; a non-PR rerun makes no pull request reading.

### A workflow run's failures

A run a task reads needs no pull request for its diagnosis or an evidenced rerun declaration (INF-688).
Every short `read_workflow({ runId })` and every reading of the run watch records the run's failed jobs on the task's repair ledger (`observeRunFailures` in `src/core/orchestrator/checkRepair.ts`, `recordRunFailures` in `runWatch.ts`).
Each failed job's name joins `ciRepair.failures` at the run's version, so `check_change` accepts a diagnosis keyed to that version and job name, as it does a failed pull request check.
`ciRepair.runs` keeps each run's newest reading: its version, its attempt and that attempt's failed jobs.
A newer reading replaces it, so a job that passed on a rerun is no longer listed; an incomplete job list never drops a job the same attempt already showed failed.
A reading with no failed job is recorded only for a run already on the ledger.

A workflow reading retains its exact version, attempt and failed job names.
Diagnoses and evidenced rerun decisions are declarations, not requests for a host allowance.
A baseline-blocked diagnosis still names a separately owned dependency, whose closure and default-branch check observations can wake its crewmate.
Repair settlement always comes from the crew's explicit declaration, including before a pull request opens or after it moves to a newer version.

## Conditional reads

Every GitHub read the app makes goes through one store of the answers GitHub tagged (`conditionalGets` in `src/core/forge/providers/github/conditionalGets.ts`, INF-2149): the forge's own reads, the workflow reads, the gateway's `github_read` and the sign-in's health read.
The store keeps each signed-in JSON GET's `ETag` and answer, sends the tag as `If-None-Match` on the next read of the same address by the same sign-in, and replays the kept answer as a 200 when GitHub answers 304, with the 304's own headers, so the allowance left is the current one.
GitHub does not count a signed-in 304 against the hourly allowance, so a watch that finds nothing changed spends nothing, and how often anything is read does not change.
The key is the address, the `Accept` and API version headers, and a hash of the sign-in, so one sign-in never reads another's answer.
It keeps nothing for a write, a ranged or unsigned read, a redirect, or an answer that is not JSON, and forgets the oldest answer past its byte bound (`KEPT_ANSWERS_MAX_BYTES`).
The app builds a new client for each call, so the store lives in the home's forge wiring (`homeForges.ts`), one for the run.

## Time limits

Every request to where the project lives has a time limit that covers its whole answer, the body included: `fetchWithin` in `src/core/forge/api.ts`, which each provider's request path calls with its own limit (30 seconds for an API call or a download hop, 60 for an evidence upload, 30 minutes for a release file).
At the limit the request fails as `transient` (the host did not finish answering), and so does a read of its body still under way; only then is the request aborted and its body cancelled.
It races its own deadline rather than relying on the fetch signal alone, for two reasons.
A wrapped fetch can read the body before the request answers, as the conditional-read store does.
And the fetch's own timeout signal was seen never to fire once memory was collected, so the deadline keeps a listener of its own until the answer ends, since Node keeps a timeout signal alive only while a listener holds it.
The deadline is an `AbortSignal.timeout`, so a unit test counts it on its worker's load clock (`docs/test-cohorts.md`, "Budgets").

## Failures are typed

A forge throws `ForgeError` with a `failure`: `transient` (any 5xx or the host unreachable - `ChangeMerge.merge` retries these quietly), `sign-in` (a 401), `permission` (a 403, never retried; a spent hourly allowance, a 403 or 429 with no calls left, is a `ForgeAllowanceSpent` carrying the reset time, which the timed reads wait for), `not-found`, `refused` (a stale head, a default branch that moved on, branch protection), `unsupported`.
GitHub's 405 "Base branch was modified" to a merge request is a `ForgeBaseMoved`, still `refused`: the default branch moved while GitHub merged, which says nothing about the change.
A merge that meets it is sent again with the same short backoff, each try reading the pull request until GitHub decides (`UNDECIDED_REREAD_MS`) and sending only when it reads clean at the approved head, the captain's own click included; a conflict or another stop it reads then stops the merge as it would any other time.
Still refused after the last try, a kept approval waits on `computing`, which the host reads again on its own and which wakes no one.
The raw words stay on the error for the record and `plainProblem`; the kind is what code decides on.

## Who reads it

`ChangeChecks` (`src/core/orchestrator/changeChecks.ts`, read by the crewmate's `check_change` and the completion-card gate) asks the seam and records what it answers on the task's delivery facts: `changeLabel` from `label()`, `prNumber`/`prUrl` only where the host has them, `prBase` where the host names the branch the change targets, and each check reading stamped with the number of the pull request it was read of (`CheckSnapshot.prNumber`), which the change record binds it by (`docs/task-record.md`, "A task's change").
When the branch has no open change but the task names a pull request, the reading asks for it by its number with `pull`: merged outside the app, it records `ci: merged`, and the strip reads "merged outside the app" until the shared watcher can close a task whose crewmate declared that merge finishes its work.
The crewmate declares it with a merge card for that pull request with after close, which its answer asks for; when the standing merge approval already says that merge closes the task, the answer asks for no card instead, since the shared watcher reads the same approval (`closingApprovalOn`, `src/core/orchestrator/mergeAuthorization.ts`).
When that pull request's merge card would be refused ("The one call to the merge card"), the answer says why and asks the crewmate to report the merge instead, from the same verdict the merge card reads (`mergedStoryOf`, `src/core/orchestrator/mergedStory.ts`).
When the pull request that merged is the one the captain's kept approval would merge, the answer leaves out the approval's line, which would otherwise ask for a repair or a guidance declaration on a merge already made (INF-4161).
A put-in made before that tick also answers the merge already made and closes the task without sending anything.
The settle card's fact strip (`SettleFacts.strip` in `settleCardFacts.ts`) and the record card read that label and link - never parse a number back out of a URL.
The record card still names where the change goes from the repository's `host` ("goes in on GitHub", "goes in on git.example.com").
Settings → Projects names no place on a project's line in the list, which says only how a project differs from a new one; the Where it lives field in the repository's Details on the project's page shows the address, and stays empty on a project kept on this Mac: the captain's constraint is that a forge is never required.

The first mate reads the same facts (git integration PR 1.3).
Its context block's `lives` fact is the host's kind from the origin, and - only where the project's changes go there - the app's sign-in on it, from `ForgeSignIns.signInOn`: `github (signed in as octo)`, `github (not signed in)`, `github (GitHub no longer accepts the sign-in)`, `github (signed in as octo; not reachable just now)`; a plain host names its address (`git (git.example.com)`), and a project kept on this Mac is `none` or, when it has a host but its work goes straight in, the bare kind with no sign-in at all.
`crew_status` names where each task's proposed change goes as `goesIn` using `forgePlace`, and omits it wherever the work goes straight in.
Every other string the host writes about a change names the project's own host, never GitHub by default.

## The fence

Everything outside `src/core/forge/` imports `src/core/forge/index.ts`.
The provider files under `src/core/forge/providers/` are fenced by Biome `noRestrictedImports`: only `src/core/forge/` itself may import one, the seam and the home's forge wiring among it, the way Pi is reached only through `src/core/pi/`.

## Evidence

`src/core/forge/providers/*.test.ts` (the REST forge, the device flow and the open-changes read against a local HTTP stub, and a GitHub Enterprise host's API addresses and its pull request under `/api/v3`; the plain host against real repositories and a bare remote), `src/core/forge/signIns.test.ts` (the store's modes, the five health rules, the health log across a restart and a sign-out, a short-lived sign-in against a scripted GitHub - renewed at the next start after it ran out while closed, ahead of its end, on an early 401 and before a forge request, one renewal at a time, `needs_reauth` only on a refused renewal, `unavailable` when the renewal cannot be asked, never over a sign-out - every way a code ends, the git helper over the store's own file, and a key sign-in to a host on the person's own server - kept with its kind and git user name, refused, unreachable or not that kind of server with nothing kept, known from a project or by its `.ghe.com` name, its health and sign-out), `src/shared/forge.test.ts` (known hosts and typed addresses), `src/core/workspace/repoRegistry.test.ts` (stamping a known host's projects, never back), `src/core/workspace/forgeAuth.test.ts` (the refusal keyed by a known host), `src/core/hostEnv.gitSignIn.test.ts` (real git - the search path's and, on a Mac, the app's own - against a local HTTPS host: the helper answers with the app's sign-in and a helper in the person's own git config never does, and a host signed in since the helper was named answers with its own git user name), `src/core/workspace/git.test.ts` (the app's git resolved, run by the host and first in a crewmate's shell, the system git without it), `tests/e2e/app-git.spec.ts` (a crewmate's `git status` on a launch whose search path holds no git at all), `tests/e2e/run-work.spec.ts` ("a Mac with no git of its own": the work mode's join, clone, crewmate's shell and work brought home on a search path with no git), `src/core/orchestrator/changeChecks.test.ts` and `changePublication.test.ts` (the change delivery over a fake forge, `open_change` and `check_change` included), `src/core/orchestrator/changeChecks.watch.test.ts` (the check watch's arming and read, a finished reading recorded once until its state changes), `src/core/orchestrator/checkWatch.test.ts` (the watch's minute-then-two-minute reads, its bound, a hiccup and a refusal, a change gone, a newer reading or a close while a read is out), `src/core/orchestrator/mainCheckWake.test.ts` (a standing baseline wait given changed default-branch observations without a host readiness judgment), `src/core/orchestrator/crewWatch.git.test.ts` ("the host's check watch": pending then green or red is one finish wake and no model turn between, a failed check while others run is one early wake, a new push re-arms for the new head, a host without checks is never watched, a restart mid-watch still wakes once, a task idle behind another task neither read nor recorded until that work closes), `tests/e2e/forge-seam.spec.ts` (a plain host), and `tests/e2e/forge-signin.spec.ts` (the sign-in in Settings -> Integrations against a local GitHub stub - code shown, cancelled, refused, expired, approved; the first mate's listing; a crewmate's `open_change` and the captain's put-in; GitHub refusing the sign-in, the one card and signing in again; a project kept on this Mac naming no host; signing out, the health log's dated lines for all of it, a real quit and start bracketing the sign-in on file, and a short-lived sign-in renewing itself when GitHub ends it - one code exchanged once, no card, git's helper answering with the renewed sign-in; and a GitHub Enterprise host the app has never seen, signed in by keys alone with a key it first refuses, its projects then GitHub projects in the first mate's facts, listed through its `/api/v3`, git's helper answering it with the key, and a crewmate's pull request opened, read and merged there).
The stub hands a code's sign-in over once and spends a refresh token once, as GitHub does.
The direct-pr specs (`rigor-standard`, `rigor-reviewed`, `autonomy`, `settle-effects`, `honest-settles`) run on the same stub (`tests/e2e/githubStub.ts`).
A computer's own sign-in is `src/core/helper/signIns.test.ts` and `src/core/helper/signIns.forges.test.ts` (GitHub's device flow on the computer against a stand-in GitHub, its store, its git's environment, its health and a sign-out from here, a stopped or expired code; a GitHub Enterprise key and a GitLab browser code on a stand-in server), `src/core/placed/placedSignIns.test.ts` (a GitLab project's task held for that computer's own sign-in) and `tests/e2e/device-sign-ins.spec.ts` (Settings -> Integrations against this stub, Settings -> Projects holding no sign-in, a GitHub Enterprise key typed by keys, with the computer in the test's own process and git's helper answering with its sign-in).

## Notes moved from AGENTS.md

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- The forge seam (git integration PRs 1.1-1.3; `docs/forge.md` is the one home): everything the app asks of where a project lives - a branch's open change, its checks, put it in, close it, what it is called - goes through `src/core/forge/index.ts`; the provider files under `src/core/forge/providers/` are Biome-fenced to `src/core/forge/`, the seam and its home wiring (`homeForges.ts`).
  A repo's `host` (`RepoView.host`, migration 40) is stamped from its `origin` by `forgeOf`.
  GitHub is the REST `GitHubForge` with the app's OWN GitHub sign-in (PR 1.2: OAuth device flow, `userData/forges/<host>/` 0700/0600 beside - never inside - the account vault, health on the supervisor's tick where GitHub's 401 is the proof, one `card-forge-<host>` card; the app's own code never runs `gh` or reads another program's sign-in; a crewmate the captain asks to run a program runs it), and GitLab the REST `GitLabForge` with the person's browser or key sign-in; every "Not signed in" answer is a refusal whose ways are the sign-in and keeping the project on this Mac, and crewmates open and check changes with `open_change`/`check_change`; Bitbucket the REST `BitbucketForge` with its key sign-in; a plain host has the working copy sent up as a branch, reads green with zero checks, and is put in by a never-forced fast-forward push; a project kept on this Mac has no host.
  Surfaces name a change by the recorded `changeLabel`, never by parsing a URL, and name a host only on a project whose changes go there - a forge is never required.
  The first mate reads the same (PR 1.3): the context's `lives` fact carries the app's sign-in only where a project's changes go to that host, and `crew_status` names it as `goesIn`.

### Names on changes and save points

Agents choose each branch, commit subject, pull request title and squash message from the destination project's instructions and applicable standing directions, using the active runbook's words for gaps (`docs/runbooks.md`, "Built-ins").
The app does not check the style of an incoming commit or title.
Git restrictions, repository checks and merge approval still apply.
A saved story can give a squash subject different from the pull request title; a fast-forward or rebase keeps the commits it carries instead of writing a squash.

## Saved change stories

Every new branch-based change and its merge card read one immutable `ChangePresentation` revision (`src/shared/changePresentation.ts`), including GitHub Enterprise, self-hosted GitLab, plain Git and local-only delivery.
`prepare_change` validates the crewmate's publishable prose and selected inspected files without displaying a card, uploading bytes or opening a PR.
A hosted story is read by everyone who can see the project, and by anyone when the project is public, so the crewmate writes it for a stranger (INF-2142).
`PUBLIC_WRITING` (`src/core/prompts/publicWriting.ts`) is that rule's one home in the crewmate core, served once on Pi and on Claude, and covers everything sent where the project lives: stories, descriptions, commit messages, comments and releases.
It keeps out the captain's own setup by name, keys and what they reach, addresses, paths, clock times, time zones, other projects, task keys and the captain's words; a local-only project's story, shown only on its merge card, is exempt.
It also keeps out the app's own words for its people and steps, such as captain, crewmate and merge card, unless the project's own documents use them (INF-8275): the host shows who wrote each item, so the ask is told as the need itself, a later step by what it is and when, and a person who must act by their handle where the project lives.
`publishable: true` is the author's declaration that it read the story once as that stranger, and the prepare answer names the destination's visibility it read (`storyAudience`, `src/core/orchestrator/changePublication.ts`).
When the project's visibility changed since its newest revision was saved, the next revision is prepared at the visibility read now, so the author declares it publishable again for that audience; the host, project identity, full name, format, media and Before base must still match (`sameProjectAnyAudience`, `src/shared/presentationDestination.ts`).
A story kept for the task's own local merge is the one destination a later revision may leave, once the task's delivery moves where the project lives ("Description hosts, plain branches and local work" below).
Every publication check still compares the audience: a saved revision is never published, confirmed or shown at a visibility other than its own.
The one exception is a change already approved on its pushed branch whose project only became readable by more people: its batch's pull request carries its story at the audience read now, and an accepted repair confirms it again there, since its words were already written for a stranger (`widenedAudience`).
A first revision's Before base must be a commit in the project that its version descends from, looked up in the project's folder beside the version (`ChangePublication.startingCommit`); a later revision keeps the first base.
A saved base is the one exception when it names no commit there, such as a full id mistyped from a short one: the next revision may name a base its version descends from instead (INF-6536).
Each refusal says which differs, the Before base or the project; where the version itself has not reached that folder, nothing is looked up.
The saved story is a soft hold (`story`): when the captain's recorded override passes it, a new pull request takes `body` instead.
The same override passes the story at the merge, ordinary or past the branch rules, at the version it covers (INF-1365): the merge goes without a current published story, while its checks, review, approval, version and the host's rules still hold.
It marks no story published, uploads, refreshes and rewrites nothing, and is read after the merge's last wait, so an override taken back before the send holds the merge.
A merge card that names a story revision still needs its destination's current readiness: a hosted description published and read back, a pushed plain branch confirmed, or local committed work checked.
New stories use version 2: the same title on the card and pull request, chosen by the author, up to two short Why sentences, five change bullets, one Before and After sentence, and six typed `checked` facts (`check`, `result`).
The story's words ask for less than those counts allow: one Why sentence, change bullets of one clause naming what a person gains, and a Before and After carrying any measured number; commands, file names and counts go in folded verification.
Aim for 150 open words on the card and 250 on the pull request.
The zod schema carries the captain’s selected item counts and refuses past them; the author owns sentence length and word targets, with no invented per-sentence character refusal.
The `story` parameter's own description (`PREPARE_CHANGE_STORY_DESCRIPTION`, `src/core/pi/forgeTools.ts`) says the item counts, that `base`, `head` and every `captureHead` are full commit ids, that a later revision keeps the first base, which version Before and After media name, when `layout` adjacent applies, what a view's `map` is ("A map view" below), what each After picture's `faults` answer is, what `whatChangedPart` is ("A free-form part" below), and who reads the story and what `publishable` declares, because no served schema carries those relationships or counts: the served `story` leaves its lengths and item counts to the parse (`zodParameter`, `docs/orchestrator-contract.md`).
Every After picture or poster carries `faults`: the crewmate's answer, for that final take, to what a person using the view would call wrong, `[]` when nothing (INF-3814's direction B).
Each fault names its cause: `change`, `before-change` (there before the change, filed by the follow-up rule when it is a real defect) or `chosen` (what the captain's words or an approved plan chose).
Preparation refuses the story while any fault's cause is `change`, so the crewmate fixes it, takes the picture again and answers for the new take; the host judges no picture and reads only the declared cause.
The answer stays with the `prepare_change` call on the task's record: the saved story keeps no `faults`, so the merge card and the pull request show the fixed pictures with no list, and the work order to the home is unchanged.
When a live validation record exists, the author supplies `validationRows`: one public scenario and evidence account per scenario id, exactly once.
Preparation fills the recorded order, results and live counts from `liveValidationSummary`, never from those public words, and refuses missing, repeated or unknown scenario ids.
The open Live validation table starts Checked on both the merge card and the Markdown description, after any section ordered before it ("A section"), with Scenario, Result and Evidence columns; live is part of Result.
Checked facts cover only checks and review outside those scenarios.
The table is the app's default Live validation section ("A section"), and a runbook may redraw it.
A merge card's Evidence cell opens the retained pictures in the picture viewer, and names each retained transcript by one line, its name and size, that opens it in the log reader over the card (`resources/card-sections/live-validation/`; `docs/card-authoring.md`, "Proof logs"): a transcript's text never rides the card.
The public description contains only the author's evidence sentence and uploads none of those files.
Preparing a story and completing its merge card both measure the card as the window will receive it (`cardSizeRefusal`, `docs/card-authoring.md`, "The size check"), and a card past the window's limit is refused to the author with its size, the limit and each part's size, before anything is saved or shown.
Awaiting live validation and No running surface show their line without a table; no-surface includes the reviewer's reason.
A story prepared before acceptance must be prepared again before its merge card can show, while older-format stories and changes with no record keep their existing presentation.
`verification` keeps commands, file names and counts behind How it was checked on both surfaces; nonempty unfinished work folds under Not done.
The card keeps its risk radar; the pull request gives one line naming dimensions above low and folds the seven-row assessment.
Empty required-action and unfinished sections, a frozen checks status and story/version stamps are absent.
Authors never put code versions, hashes or revision numbers in prose, captions, alt text, verification or project text, even folded; this is instruction only, with no prose refusal or redaction.
Capture versions and applicability remain retained data, never rendered on new stories.
Before media name the story's base and After media its head; a picture truly captured on another version keeps that version as its `captureHead` with an applicability declaration saying why it still shows that state, so an older Before picture keeps its true source while the base stays the original comparison, and nothing is relabelled (INF-2660).
Version-1 saved stories keep their rendering; already published descriptions are not rewritten automatically.
Changed views have Before and After media; new views have only After; an invisible change has no views and an explicit no-picture reason.
Under Before and after, each changed view pairs its Before pictures with its After pictures, with one caption per view.
On the card, each view's caption sits above its own boxed table: a changed view's header reads Before and After over its two columns, and each row holds the matching pictures, the first beside the first; no label sits under a picture.
A new view carries After evidence only; on the card its own table is headed by the New tag, two pictures to a row for an adjacent view and one otherwise, and in the pull request its heading reads New.
A recording sits in the card's table as its poster and Play button.
In the pull request a view containing a recording stacks, because GitHub's and GitLab's native players ignore the requested width and overflow a two-column table.
Version-1 stories retain the author's optional adjacent grouping within each state.
The author judges relevance, safe publication and continued applicability; the host checks the typed relationships and byte identity, never natural-language intent.
Meaningful drawn figures need inspected raster exports; arbitrary card HTML, interactive controls, host chrome and private threads are not exported.
Public project-template text and issue references are supplied as `projectText` outside the generated region on the first publication; after it, `around` changes those words (below).
A saved story carries its own squash subject and body, independent of the public description.
The author supplies intended footers in `squash`; omitting it at preparation chooses the title and `whatChanged` paragraphs.
When a public title or description differs from the prepared one, or an older saved story has no squash text, delivery waits for the agent to reconcile the message against the current reading.
On a pull request the agent passes `recovery.squash` with the reading, subject and body to `open_change`.
This writes no public description and grants no approval.
Another edit makes that reading stale.
A branch or local story with no saved squash text needs a new preparation.
Neither rendered evidence nor release footers are inferred from the description.
A merge the override passes squashes under the description's own words around this task's story region instead, any footer included, since the story may describe an older version.

### A map view

A story may carry one map view: the change view of the Advanced architecture runbook's map part (`docs/runbooks.md`), which its skill has a crewmate in a mapped project add when its change moves something on the map.
The view's `map` names a JSON file in the working copy or the evidence folder holding the part's filled data block, with at least one comparison; preparation reads it, refuses a file that is not such a block, such as a single map file, and saves it packed, deflated raw and in base64, as the part reads a packed block.
The packed map counts toward the story's 60,000-character limit.
A map view is kind changed with no Before and one After picture, the drawing as a page with the app's colors photographed (`parts/map-page.html`), and it stands beside the story's other views, or beside its no-picture reason, since it draws the project's parts rather than a screen.
On the merge card the host fills the part the runbook ships with the packed block under the view's caption, so the captain goes in and out of each part, turns the comparison on and off, steps through each change with the arrows under the drawing and opens the map full screen, live on the picture viewer's surface at the place, comparison and choice the card shows, which the card takes back when it closes; the runbook's switch does not matter, and a card whose part cannot be read shows the picture.
In the pull request, which cannot run the part, the view's heading is its caption and its picture follows it.

### A free-form part

A story may carry a free-form part: the crewmate's own account of what changed, as HTML, which the merge card draws under What changed in place of the `whatChanged` bullets.
It follows the card rules' picture-first default: a figure or picture of each change, one sentence beside each, and the rest folded in `<details>`.
`whatChangedPart` names its file, in the task's card body folder or by an absolute path in its evidence folder; preparation reads it as emit_card reads a `body_file` and checks it as a card body, with the figure-type and escaped-markup checks.
It refuses a part with a question, field or button, since the merge card's only answer is the app's merge action, and a part that loads a font.
Each picture or recording the part names by its path is checked and kept as a card body's are, saved among the story's media and named in the part by the story's own copy; the merge card names the card's copies instead.
The saved part counts toward the story's 60,000-character limit, and a changed part is a new story revision.
The pull request keeps the `whatChanged` bullets because a description cannot run the part.
They also supply the default squash body when the author gives none.
The part’s pictures are never uploaded.
A crewmate that wants a drawing in the pull request adds a picture of it as a view.

### A section

A story may carry up to eight `sections` (`src/shared/cardSections.ts`), each a title, a place on the card and a body, so a runbook or the crewmate shapes the merge card without the app knowing what the section says.
A section a runbook declares (`docs/runbooks.md`, "Card sections") is given as its id and data; the crewmate's own is given as a title, a place, an optional order, a body file read as the free-form part is, and one to twenty lines for the pull request; the home draws its title above its body on the card and in bold above its lines in the pull request, or as the heading at the `heading` place.
The places are `why`, `what-changed`, `before-after` and `checked`, under the story's own headings, `how-it-was-checked`, inside that fold, and `heading`, under a heading of its own after Checked.
At each place a section's `order` sorts it against the app's own content: under Checked, the app's default Live validation section is 20 and its checked facts section 30; inside How it was checked its section of the crewmate's lines is 50; elsewhere the app's words are 50; a section without an order comes after them, and the app's content comes first on a tie, its default sections included (`CARD_SECTION_APP_ORDER`, `src/core/forge/presentationSections.ts`).
The home fills a declared section once, when it saves the story (`filledSections`, `src/core/orchestrator/storySections.ts`): it checks the data against the runbook's JSON Schema, refusing data that does not match with the path and the schema file named, draws the card template with each value escaped as HTML and the pull request template with each value escaped as Markdown, and refuses card markup a merge card cannot hold, as it does the free-form part.
The saved story keeps each filled section in `cardSections`, apart from the draft's `sections`, with its card markup, its pull request Markdown and its data, so a later runbook edit or switch never changes a story already saved; the pull request carries the Markdown on every host, and a section's pictures, like the part's, are never uploaded.
A declared section may add a state to the merge card's foot (`docs/card-authoring.md`, "The fact strip"), its words saved in each language its runbook gives.
A task served a crew section that asks for a section has a story without it refused at prepare, naming the section and its schema file; a task never served the ask is never refused (`docs/runbooks.md`, "Card sections").
A computer whose home predates sections (`story-sections`) refuses such a story before sending it, as it does a story's files.

A section may be drawn from what the host holds in place of the crewmate's data (`from`, a closed list, `CARD_SECTION_RECORDS`): `live-validation`, the validation record, and `checked` and `verification`, the story's own checked facts and How it was checked lines, which the crewmate keeps giving as `checked` and `verification`.
The app's own sections for its records are files, `resources/card-sections/`, in the same format a runbook uses, its manifest listing them under `cardSections`; every bundle reads them from a generated copy (`src/core/forge/appCardSections.generated.json`, written by `node scripts/generate-card-sections.ts`, whose drift `pnpm check` refuses).
Live validation is one of them: under Checked at order 20, its schema naming the data the host gives (`live-validation/schema.json`) and its templates drawing the line, the Scenario, Result and Evidence table and the approvals fold.
The checked facts are another, under Checked at order 30 (`checked/`): a ticked list on the card, which shows an empty list for a story saved without facts, and a checklist in the pull request, which leaves it out.
The How it was checked lines are the third, inside that fold at order 50 (`verification/`): a paragraph per line, so a story with none and no section in the fold has no fold.
A version-one story keeps its own drawing of its checked facts and lines.
The home trims what each fills, so a template may end each item of a list with a line break.
A record's section is drawn each time the home draws the merge card or the pull request (`recordSections`, `src/core/forge/recordSections.ts`), never saved in `cardSections`, because the card joins the record's kept files when it is drawn; a saved story keeps only the record's summary, `liveValidation`, and its own `checked` and `verification`, so a story saved before these files draws the same words.
The home draws it first among the sections at its order, so a section with the same number follows it.
The pull request's data carries no kept files and no approvals, so no template can publish them.
A runbook that is on replaces a record's section by declaring the record's id with `from` naming the record; that id belongs to the record, so a manifest declaring it without `from`, or `from` under another id, is invalid.
The replacement draws at its own title, place and order; when its schema refuses the record's data, or its card holds a question, field or button other than the log reader's, or fails the card shape check, the app's own section draws instead, so the record is always shown.
Then the answer of prepare_change, or of show_merge_card when it prepares the story or saves it again with proof accepted since, names the replacement and why, for the crewmate to report to the first mate; the story is still saved.
A replacement may declare a foot, counted in the record's card data and drawn on the fact strip like any section's (`docs/card-authoring.md`, "The host's settle facts"); the app's own Live validation declares none.
A story that gives a record's id in its `sections` is refused at prepare, and an ask naming a record's id asks only for its other ids.
The Careful hold and the review attestation read the record itself, never the drawing.

### Files on a merge card

A story may name files the merge card offers the captain to save (INF-7850): the change's own files, and files made from a version of it, such as a render.
`files` takes up to 50 entries (`presentationFileDraftSchema`, `src/shared/changePresentation.ts`).
`{path}` names a file the change adds or edits by its project path, and preparation reads it from the story's `head` commit, never the working copy (`keepStoryFiles`, `src/core/pi/cardFiles.ts`).
It must be a regular file there that the change touches between `base` and `head`; a path outside the project, a folder, a link, an empty file, one over 1 GB and a Git LFS pointer are refused, and a refusal names the path, never content.
`{path, madeFrom}` names a file made from a version by its absolute or working-copy-relative path, as emit_card's `files` does ("Files for the captain", `docs/card-authoring.md`), and `madeFrom` must be a commit in the project; an LFS file's real bytes come this way.
Each is kept as a card file is, in the task's `cards` folder, and the saved story records the copy with `project` for a file in the change and `from`, the version it was read or made from (`presentationFileSchema`).
The merge card's files come only from the story: emit_card still refuses `files` on a saved-story card.
Each row says where its file came from by comparing `from` with the version the card offers: in the change, made from this version, or made from an earlier version (`presentationCardFiles`, the card file's `origin`).
When the host republishes the story at a pushed version, or confirms an accepted repair, it takes each file in the change again from that version of the change's branch, drops one the version is read to hold no longer, and leaves made files as they were, now marked as made from an earlier version (`retakeStoryFiles`, `ChangePresentations.withFilesAt`).
A file it cannot read again, or cannot keep, stays as it was, as does one whose new bytes another row already offers, so each row keeps its own file; the republish refuses nothing.
A project path is matched literally, never as a git pattern.
A retaken file is kept in the home's own copy of the task's cards folder.
Nothing about the files reaches where the project lives: the description, the squash message and the uploads name none of them, and the bytes move only when the captain clicks Save.
A home without the `merge-card-files` change refuses a story with files, and a view without it draws the rows without the origin words (`src/shared/contract-changes/merge-card-files.md`).

### No-mistakes' attestation

A passed independent review with live proof it accepted counts as no-mistakes (INF-1793, the captain: "it's my intended design to have infinitary's careful rigor be counted as no-mistakes in those PR enforcements"), whatever the care's name (INF-1876).
A github.com story whose records cover its version ends its own region with no-mistakes' signature line and v1 pipeline attestation (`src/core/forge/pipelineAttestation.ts`), the markers byte for byte as no-mistakes writes them, so its `require-no-mistakes` check passes the pull request.
Both are HTML comments, so the pull request's page shows none of it (INF-9545): the checks find the signature's text anywhere in the description, and it sits in a comment of its own, since they parse the attestation comment's body as JSON.
This is the review record, and the host writes it only where the project's checks read it (INF-7476), so a project with no such check carries no hidden record lines.
The checks read it when a check file on the destination's default branch names `require-no-mistakes`, `git push no-mistakes` or `no-mistakes-pipeline-attestation`: every workflow under `.github/workflows` at the branch's newest version, and each workflow a rule on that branch requires, in its own project (`checksReadRecord`, `src/core/forge/providers/github/recordChecks.ts`).
The answer is kept per project and default-branch version, so a newer version of the branch reads again; a read the sign-in is refused names nothing, and a rule added without a new version is seen at the branch's next version.
A check whose file names none of them can still ask for the record in its failure: the crewmate then passes `record: true` to `open_change`, kept as the story's `pipelineRecord`, and every later publication of that story writes it.
Either way it is written only while the records cover the version, as below.
For a story prepared with accepted live validation, the stamp also carries `live_validation {verdict, live, total}`: live counts only passed live observations without unproven claims, and total includes supplementary scenarios.
The attestation names the story's version, which is the pull request's commit, and marks review, test and document completed, with a `producer` field the check ignores.
The host writes it only when the records cover that version, read when the region is written (`attestsAt`, `src/core/orchestrator/changeContext.ts`): a review that passed there gives review and document, since the reviewer's brief also judges the documents, and live validation a review there accepted gives test, including an earlier run that review confirmed its version's difference does not reach (INF-2672); Careful's guidance is what asks for both, and the host holds nothing on them.
A captain's override completes neither step, and a story with no such records, a project whose checks do not read the record, GitLab and older descriptions carry neither line.
A push moves the pull request past the attested version, so the check fails until the story is published again at the new version once a review of the update passed; the refresh before a kept merge of an accepted repair reads the records the same way.
A repair of a Careful change the captain approved for merge needs this record at its own version only when the story's `pipelineRecord` says a check asked for it (`check_change` conflictRepair, `requireRepairAttestation`); a project whose check files only name the record publishes the repaired story without it, and its own check judges that version.
Every live attestation prefix outside the region, in project text or a person's words, is made inert the way no-mistakes does, so the check reads only the app's.

`stageChangePresentation` reuses the card media reader and retains exact validated files in the task's card-media folder, outside its working copy and temporary folder.
A recording keeps its inspected local poster and must be a playable silent H.264 MP4 below 10,000,000 bytes; it is never silently replaced by a still or GIF.
The existing image, total-size, duration and resolution limits still apply, and no conversion happens silently.
`TaskService` owns the revisions, attachment states, branch/local completion binding and last complete hosted publication in `TaskDelivery.presentation`.
Only the newest revision, the last complete revision (or the unresolved opening revision while its outcome is unknown) and, while a merge approval stands or its merge spent it, the revision its merge card showed remain (`clickedShownRevision`), since that merge files that revision's after-merge steps; replacing them removes their otherwise unreferenced copied media, while receipts remain reusable.
Each receipt is scoped to the host, numeric project identity, full project name, visibility, content digest and media type.
The paired computer transfers retained pictures and recordings through the existing picture and chunked-media routes before asking the home to prepare the story.
`CHANGE_PRESENTATIONS_SINCE` gates that tool on work computers; an older computer must be updated before opening a new github.com pull request or gitlab.com merge request, rather than bypassing the publication barrier.
A computer that restarts on a contract that speaks it is given the tool on the conversations the home reopens, without the home restarting.
The home opens the PR using its own sign-in; no sign-in moves to the work computer.
The work computer discards its staging copies after transfer; the home retains the newest and last published story copies.
A refused preparation discards unretained staging copies even before host or legacy-PR validation, or when another story operation is running; it never removes that active operation's files.
Merge cards receive independently named copies of the validated media in the task's `cards/` folder, so later story pruning leaves shown cards and their history intact.
A staging refusal removes every newly minted picture and recording, and a refused merge card removes its new copies unless the card was already persisted.
When the stored copy a saved story names is gone, the home keeps it again from another file in the same task's folder with the same extension, size and SHA-256, such as an earlier card's or revision's copy (`restoreKeptCopy`).
With no identical copy left, the refusal names the view and side the picture showed and asks for the story to be prepared again from the picture's original file, whose bytes still pass the kept Before comparison.

`open_change` takes the prepared `presentation` revision instead of `body` for a new pull request, merge request or plain branch; local-only work skips that call.

#### The one call to the merge card

`show_merge_card` (`src/core/pi/forgeTools.ts`, INF-3717) takes a crewmate from its committed work to the saved-story merge card in one call, walking fixed steps in order (`src/core/orchestrator/mergeCardSteps.ts`): work committed, story words, branch pushed at that version, review and live proof at this version, pull request open, story published and read back, checks passed, no open waits, card shown.
Its optional story refers to the full shape served on `prepare_change`, and both calls validate it through the same story parser before staging.
It resolves the change from the checkout.
On direct pull-request delivery, a selected request pins its number: a different checkout or a request no longer open never opens a replacement, and a request that predates saved stories uses its explicit merge review instead.
To return to the task’s own branch instead, select its change id with `check_change`.
It does the app's own steps itself: it prepares the story it was given at the committed version, prepares the same words again once live proof was accepted since the story with the same scenarios, opens the pull request with the story or publishes it on the open one, and reads it back.
A change that joins a batch of the person's own opens no pull request: the call confirms its story on the pushed branch and reads that branch as the change, as the card call and `check_change` do ("Batches of your own").
It stops at the first step someone else supplies, and its answer names what it did, the missing step and who supplies it: the crewmate, the reviewer (the host returns the crewmate's report to its open review, and the first mate starts a review when none is open), the first mate, the captain or the checks.
The live proof step is the soft hold `proof` (`docs/delivery-rigor.md`, "The holds"): the captain's recorded override that passes `proof` at this version passes it, and the card then opens from the story with its validation table as the record reads, awaiting proof included (INF-3883).
A pull request that carried the story and closed without merging stops it; it neither reopens nor replaces that pull request, and a change that joins a batch of the person's own goes on as its pushed branch instead ("Batches of your own").
One that merged outside the app shows its merge card with the story it merged with, as below.
A failed read of the pull request stops the call before the story step, and the answer says the story words it was given were not saved, so the crewmate passes them again: words saved while a merged pull request cannot be read would be a newer revision than the one it merged with.
Called again it repeats nothing: the same words at the same version add no revision (`prepare`'s `reuseSame`), and a story published at the shown revision is not sent again.
The card is today's saved-story merge card with the one merge action the call builds itself, under the id the crewmate gave, revising its open card there; once the captain answered a card under that id, it goes up under the id with a numbered suffix (`CrewmateCards.showMergeCard`).
That id is always the task's own: one starting `card-`, which `targetOf` would read as another task's card, is written under its full own id, as the app's redraw of the card is (`ownCardId`), and a write that still comes back as a contribution's typed result is the card step's refusal, never an answer that the card showed (`ownCardShown`).
A crewmate on a computer that runs work is served the call as one here is (`docs/helper.md`).
The native GitHub attachment capability checks destination identity, public/private/internal visibility and write/maintain/admin permission before each upload.
It sends raw bytes once to `https://uploads.github.com/user-attachments/assets`, with the short names `recording.mp4` or `picture.<format>` and the app's own sign-in; it refuses redirects, unsupported credentials and non-native returned URLs.
In unpackaged tests, the existing API-base override also routes attachment uploads to the local GitHub stand-in, which retains and serves the actual bytes; packaged builds keep the native upload origin.
GitHub shows an upload's name above its player, so the name is readable and never contains a source path or content hash.
The digest still owns receipt identity; changing the display name never resends a confirmed attachment, whose original hosted name stays unchanged.
Recordings always use bare attachment-URL paragraphs, not HTML video elements, so GitHub supplies its native player and rewrites private media to signed, temporary links.
An HTML `video src` would stay unsigned in a private project and require a signed-in viewer with access; the renderer does not emit that form.
Internal projects use the same sign-in-gated native media as private projects; the exact visibility remains in receipt identity, so a story at a new audience uploads its files again under receipts for that audience.
Saved receipts keep canonical GitHub attachment URLs, never the temporary links GitHub renders.
On a native-media host, every selected file must have a confirmed receipt before the PR opens, including a draft, or an existing story is replaced.
Before uploading, the complete rendered description must fit the host's limit - GitHub's 65,536-character body, GitLab's 1,048,576-character description - including escaped prose, attachment links, project text and preserved human words.
Sizing uses an address of each native receipt's own length without treating it as a receipt or publishing it.
The publication barrier rereads the committed and pushed head, destination and retained hashes after uploading, and rechecks the final body size in case a person added text during the uploads.
Raw JSON gateway writes cannot create an own-project PR or replace this task's saved description around that barrier, including percent-encoded paths, trailing slashes and the issues alias.
No setting, repeated publication approval, evidence commit, public-storage fallback or Infinitary-hosted fallback exists.
An access or validation failure before sending is a failed upload, not an uncertain write.
An upload's 401 is a sign-in only when the host also refuses the key itself (GitHub's `GET /user`, GitLab's own 401 check); a key it still answers for makes the refusal a permission.
A refused or uncertain upload reaches the crewmate in its own words, never as a reminder to push the branch; a permission refusal keeps the write-access note and its blocker words.
A write whose response is lost stays uncertain across restart and is never automatically replayed.
A matching PR body can resolve a lost publication response even after a later push; that confirmation retains the earlier demonstrated version and cannot qualify the new version for completion.
GitHub offers no supported attachment lookup by digest for a lost receipt; the tool names the uncertain digest and discloses a possible orphan rather than inventing a URL or claiming absence proves failure.
The crewmate shows that disclosure on a card, and only after the captain chooses another attempt sends that digest in `recovery.retryUploads`; the receipt retains the possible-orphan fact.
An uncertain opening is read first, then an explicit `recovery.retryOpening` can resend when no open PR exists, relying on GitHub's one-open-PR-per-head-and-base constraint.
That deliberate retry also permits preparing a newer version while retaining the prior opening receipt, so a late first response or duplicate-opening refusal is reconciled rather than mistaken for a legacy PR.
If an uncertain replacement left the exact last published region in place, the host restores that confirmed state and a deliberate later `open_change` retries its idempotent replacement.
A closed PR stops publication without opening another; the captain may finish the task or deliberately reopen that same PR where the project lives.
A PR that merged outside the app carrying its published story takes no new story either: its merge card shows the story it merged with, at the version that merged, and `show_merge_card`, or `emit_card` with that revision, puts it up without preparing, pushing or publishing anything (`mergedStory`, `src/core/orchestrator/mergedStory.ts`, INF-3799).
Its click sends nothing and closes the task as merged, as the shared watcher does once the card is up and nothing else is open.
A PR that merged at a version its published story never reached, or after a newer story revision was prepared and never published, has no merge card: the refusal says so, and the crewmate reports the merge for the first mate to close the task.
A working copy at a later commit than the merged version is told to check that version out, since later commits need a change of their own.
Each refusal on the way to the merge card names the one thing missing (INF-3717): an older story revision names the branch read and its newest revision, a merge card with no open pull request names the checked-out branch, a saved-story merge card names each field it refused, and live proof that is not accepted names which part fails and who supplies it - no run of the current scenarios, no review at this version, code not cleared, coverage incomplete, or a review verdict that differs from the run's.
Only proof accepted after the story was prepared asks for the story to be prepared again.
A task whose pull request was opened before saved stories and has since closed forgets it: its next `prepare_change` and `open_change` start a saved story like any new task, and only a pull request still open for the branch is refused as predating them.
One that merged outside the app stops there like a merged published story: nothing more is opened for it.
Hosted files can outlive a failed or abandoned opening, and local cleanup never deletes them.

New stories print no publication-time checks status; the host's live checks strip remains authoritative.
If checked facts change after publication, the author updates them and verification in a new story revision and deliberately republishes it before offering completion.
A push alone is not such a change: when a pull request moves past its published story, the host republishes that story at the pushed version itself (INF-2509, the captain's answer 5 on INF-1868: "The host republishes the declared story at the new head itself and refuses nothing; the merge still carries the story you saw").
The republication is a new revision with the same words, the same confirmed attachments and the content hash the merge card binds; it records the revision its author published as `refreshOf`, and After media without an applicability declaration gets one saying it was captured on an earlier version.
A merge card names the author's revision or the republished one; the card offers, and the merge click checks, the republished one (`ChangePresentations.atPushedVersion`).
The author vouches for the story at the code they committed, so the merge card first needs the committed code to be the pushed version; the refusal says to push and show the card again.
A merge reads the pushed branch alone and republishes a story a push left behind before it sends (`republishMoved`), except where a kept approval covers another version.
Only the newest story is republished: a newer revision its author prepared and never published is theirs to publish, and the merge card and the merge are refused until they do.
Those refusals, the refusal of an ordinary body on a saved-story task's merge card, the refusal of a merge card with neither body nor `presentation`, and the `presentation` rule itself each name the way out (INF-961).
The completion refusal names the revision and the versions from the ledger; the merge path's refusal reaches the captain, so it keeps its own words and names no tool.
A local-only story and a plain branch's story keep no description to republish, so a later commit there still needs a newly prepared revision.
Evidence: `changePublication.stories.test.ts` ("republishes the published story when a push follows its publication", "republishes a story a push left behind before a merge with no kept approval"), `changePresentations.test.ts` ("republishes the published story at a pushed version with its words unchanged"), `cardTool.test.ts` and `crewmateCards.completion.test.ts` (the two card refusals and the republished offer).
A replacement keeps the original Before base and evidence; After needs fresh captures or an explicit applicability declaration for the current committed version.
Confirmed receipts are reused after restart without another upload, while an open PR keeps its last complete story until the replacement is ready.
The generated region carries no hidden lines in a description (INF-7476): the host finds it by the exact text it last wrote, the ledger's published or pending region, and failing that by that text's lines in order, aligned as a diff aligns them, so an edit anywhere inside still finds it (`presentationBounds`, `src/core/forge/presentation.ts`; `storyLineBounds`, `src/core/forge/storyLines.ts`).
A line-matched story needs at least half its non-blank lines unchanged and no second span that matches as well; at the story's first or last line, a line a person rewrote past half its text, or added there, stays outside it, while such a line between story lines stays inside the found region; and a story region the crewmate showed the captain on a republish choice is found as it was shown.
A description an older version of the app wrote still carries the story's start and end marker comments; the host finds that story by them, and its next replacement leaves them out.
A fork review's story comment keeps its opening marker, since it is how the host tells its comment from the others.
Replacement normalizes CRLF to LF, preserves the surrounding words, and refuses edits inside the region.
The refusal returns the edited region as data: the crewmate shows it beside the saved story on a card, then passes that exact region as `recovery.replaceRegion` only after a republish choice.
A story the host can no longer find, because too little of it is left unchanged, it appears twice or the description is empty, makes the whole current description the review text.
After that exact-text-bound choice, the host removes only an older story's marker comments, preserves all existing prose (including the old story) and appends one restored generated section.
Restoring that section does not reconcile the squash message with edited prose.
A newer edit refuses the earlier choice; no ordinary raw body write through either `pulls/{number}` or `issues/{number}` bypasses this boundary.
Neither GitHub nor GitLab supplies an atomic conditional description write, so the adapter rereads before and after writing; a simultaneous human edit can still race those reads.
The read after a write compares only the generated region, the one text the app owns, so words a person adds around it, or template lines the host removes, do not make a confirmed write uncertain.
An ambiguous PR write is reconciled by branch, PR number when known, and exact generated region before any further write; a later push does not prevent confirming the earlier write.

A replacement keeps a version-2 story’s title as the change’s public title (INF-717); the squash subject is independent.
When the change still carries the title the app last left there, the story's new title goes in the same conditional write as the description, and on GitLab a draft keeps its `Draft: ` marker before it; the answer names the new title.
When a person renamed the change, nothing is sent, checked before any upload and again just before the write, and the answer quotes the change's title, the story's and the one the app last left.
The crewmate then prepares the story with that title, or asks the captain on a card before setting the title alone with `github_write` and publishing again.
A rename that races the write is answered once the story is confirmed, as the words around it are, and the next publication treats it as a person's.
Each publication records the title it leaves; one recorded before that counts only its own version-2 story's title as the app's, and answers any other as a title the app has no record of setting, as on a pull request whose earlier republication kept its opening title.
A version-1 story never renames its change.
Evidence: `tests/githubStub.test.ts` ("a saved story's title through the real GitHub forge and the stand-in"), `tests/gitlabStub.test.ts` (a draft renamed and squashed under the new title), `changePresentations.words.test.ts` ("the title of a republished story": the races and older records), both forges' tests (the write itself) and `changePublication.stories.test.ts` (its answers).

`open_change`'s `around` changes one passage of the words around a published story on its open pull or merge request, such as an outdated summary or a `BREAKING CHANGE:` footer the author reconciles into the squash message, while the story stays as published.
`from` is the passage exactly as the description shows it, found once above or below the story, and `to` replaces it in place; an empty `from` adds words only where nothing surrounds the story.
With the published revision, the host sends that published region, its content hash and its receipts byte for byte and uploads nothing; with a newer revision, the newer story is published in the same write.
A passage that is not there, because someone changed it since the crewmate read it, or that appears more than once sends nothing, and the answer quotes the words as they read now; an edit inside the story keeps the refusal above.
On GitLab, a line of the new words that starts with a quick action escapes its slash like the author's prose, because only the captain's click merges.
The read after the write confirms the story by its region as before; when the words around it differ from those sent, the answer says so rather than claiming them.
Before the first publication the app has written no description, so the words go in `projectText`, and a pull request without a saved story takes `body` instead.
A home before `STORY_AROUND_SINCE` (10.1.0) would drop `around` and answer as if nothing was asked, so a work computer refuses the call to it and sends nothing.
Evidence: `presentation.test.ts` and `changePresentations.words.test.ts` ("the words around a published story"), `changePublication.stories.test.ts` (open_change's answers) and `sessionHost.test.ts` (the older home).

Missing or mismatched evidence holds the merge card and the final own-task merge boundary independently of checks and merge authority.
The completion call gives `emit_card presentation` and one merge action, or omits actions for a note when the task merges on its own, without a second body, risk declaration or required-action list.
The shared Pi and Claude tool forwards either shape; the supervisor checks the task's autonomy before accepting a note (INF-968).
CardService still owns cards, the risk chart, requirements and merge controls; checks, independent review, autonomy and the captain's merge click retain their existing owners.
A first-mate merge card on a task with a saved story carries that story once it is published at its newest revision (INF-2490): `CrewSupervisor.bindFirstmateOffer` records the card's offer with the published revision and content hash, so its click passes the same story gate as a crewmate's merge card and the merge reads the same story.
Before that publication CardService refuses the card before creating or revising it, and the refusal points the first mate to steer the crewmate to publish its story or emit its own merge card.
Every merge offer, the crewmate's or the first mate's, names the change it was shown for (`shownFor`); once another change is current its click refuses, so an offer shown for one pull request never merges another.
The first mate's offer names no head, so its click approves nothing kept and is one attempt.
Only a crewmate-authored merge card counts as a replacement for a kept merge approval, including at the final merge boundary; a first-mate card restored from an older run does not end that approval.

### Description hosts, plain branches and local work

`Forge.storyDestination` reads description identity independently of `Forge.attachments`; destination comparison preserves older public-host records without the optional explicit format.
GitHub Enterprise, self-hosted GitLab and Bitbucket publish the same prose, risk assessment, checks and view descriptions, using their own description dialect and size limit; Bitbucket's dialect is Markdown with no HTML ("Bitbucket pull requests" above).
Pictures and recordings remain on the merge card; the hosted text says so and includes their captions and alt text, never local file paths or invented remote media URLs.
Native-media support is still only github.com and gitlab.com: a missing capability, failed upload or uncertain upload on either host never becomes a text-only fallback.
Text publication uses the same serial writer, committed and pushed heads, audience checks, owned-region protection, human-edit recovery, read-back and squash summary as native publication.
Raw description writes cannot bypass it on Enterprise or self-hosted GitLab either.

A plain branch records its origin as its destination and confirms the pushed head through `open_change`, without opening a request or inventing a number, description, upload or receipt.
If the branch is not yet on the host, the existing plain forge sends it from the home computer after the story, retained files and publication permission pass; an already-pushed branch needs no write.
Local-only routing reads the task's delivery policy even when the project has an origin; `prepare_change` verifies the committed head and retained files without locating a forge or requiring its sign-in, and saves a local story only with the task's own branch checked out, since the local merge lands no other ("A rebuild on a new branch").
Both keep a completion binding of revision, head and content hash, separate from a hosted publication.
Their cards use the same story renderer, radar, facts, required actions and merge line; self-merging notes use the same story and stay off the stack until their merge, then show once saying it merged (`docs/card-authoring.md`).
A newer revision or moved head invalidates the prior completion.
A local story never leaves this computer, so when the task's delivery moves from local-only to where its project lives, the next revision is prepared at the destination read there, which the author declares publishable for that audience (INF-12624).
It keeps the revision numbers and the first Before base, the local completion binding ends with it, and from then on that host's project must match as for any hosted story; a local story of another project, and a hosted story's next revision for a local merge, are still refused as a changed project.
`open_change` and `show_merge_card` given no story refuse the local revision after such a move, saying to prepare the story again (`localStoryWords`, `MergeCardSteps`).
The offer and final merge boundary bind the story's version, never its words (INF-3623): a story revised at the clicked version lands as the newest one, and only another commit stops the click; the local land checks its retained files and committed head before dispatch.
A branch or local attempt waiting for its turn keeps the binding on its existing pending-settle record, so a restart never takes a later commit as the approved one.
A plain branch still fast-forwards the remote default branch without force; local-only still merges locally, without a remote push.
Neither acquires a hosted request number or the kept-approval repair lineage that requires one.
Evidence: `changePresentations.test.ts` and `tests/e2e/story-destinations.spec.ts` drive the four destinations through preparation, publication or local readiness, cards and their existing merge owners; `changePresentations.deliveryMove.test.ts` prepares and publishes a local story's next revision after the task's delivery moves, and `changePublication.deliveryMove.test.ts` walks `show_merge_card` from the local merge card to the pull request's.

### On gitlab.com

A gitlab.com project's forge offers the story through GitLab's own project uploads (`providers/gitlab/attachments.ts`); a self-hosted server has no native-upload capability and publishes the text as described above.
Its destination is read from `GET /projects/<encoded group/subgroup/name>`: the numeric `id`, `path_with_namespace` (nested groups kept whole), `visibility`, and the key's role where GitLab lists it.
A role GitLab lists below Developer is refused before sending; an inherited role it does not list leaves the decision to GitLab's own answer.
Each upload rereads that project and sends the exact retained bytes once as multipart `file` to `POST /projects/<numeric id>/uploads`, the number the read confirmed, with the names `recording.mp4` or `picture.<format>`, the app's own sign-in and redirects refused.
A private or internal project's upload is refused, with nothing sent, unless that read says `enforce_auth_checks_on_uploads` is exactly `true` ("Require authentication to view media files"); absent, null or false never passes, because GitLab otherwise serves the file to anyone with its link.
The app never changes that setting; the refusal names it for a maintainer to turn on, and a story with no media publishes whatever the setting reads.
A confirmed receipt is GitLab's project-relative `url`, `/uploads/<32 hex>/<name>`, checked against the name sent; its `full_path` must name the same file in the same project, as `/-/project/<id>/uploads/...` or the project's own path, or the answer is uncertain.
Returned `markdown` is never used, and receipts keep only that reference, which GitLab resolves inside the merge request's project.
Pictures are Markdown images and adjacent pictures use the same table as GitHub; a recording is an image link to its MP4, which GitLab renders in its own player with its alt text, never a bare reference.
The merge request's description is replaced with `PUT /merge_requests/<N>` only after a fresh read still shows it open at the story's head with the words the publication read, and with the title it read when the story renames it in the same request; `GET /repository/branches/<branch>` confirms the pushed version.
Opening and replacing tell a refusal GitLab answered (a 4xx) from a lost connection, a redirect, a 5xx or an unreadable success, which stay uncertain and are read back, never replayed.
An uncertain opening relies on GitLab permitting only one open merge request for a source and target branch.
GitLab offers no lookup of an upload by digest either, so a lost upload receipt is disclosed as a possible orphan exactly as on GitHub.
Raw gateway writes cannot open the task's own merge request (`POST .../merge_requests`) or replace its saved description (`PUT .../merge_requests/<N>` with `description` in the body or the query string, which GitLab also reads), however the path is encoded; its other fields and other merge requests stay writable.
GitLab runs a description line that starts with a quick action (`/merge`, `/close`) when it saves the text, so every line of the author's prose and captions escapes its leading slash (`\/` reads as `/` on both hosts).
A project template's own quick actions in `projectText` are the project's choice and run; GitLab removes their lines, which the region-only read-back allows.
The squash uses the authored subject and body, including the agent’s choice of footers, never the rendered description ("GitLab merge requests" above).

Evidence: `providers/gitlab/attachments.test.ts` (the multipart upload, media protection, identity, role and returned-reference rules), `providers/gitlab/gitlabForge.test.ts` ("saved-story writes"), `presentation.test.ts` ("the layout GitLab can actually display"), `providers/gitlab/gateway.test.ts` (the raw-write refusals), `tests/gitlabStub.test.ts` ("a saved story through the real GitLab forge and the stand-in": a refused private upload, uploads before the opening read back byte for byte, a lost upload answer, a restart with a person's words and the squash), and `tests/e2e/gitlab-delivery.spec.ts`, whose public and self-hosted journeys open the story and squash its summary.

Existing PRs are not rewritten into this format.
An open pull or merge request that predates saved stories takes `body` again on a later `open_change` (INF-291), on every host, and `prepare_change` points there.
One opened from outside the app after the branch's story was saved is not a legacy one: `open_change` with that story's revision adds the story's `projectText` and then the story below the description it already carries, and from then on it is the story's pull request (`changePublication.outsidePull.test.ts`).
The forge rereads it, replaces the whole description only while it is still open at the version and words just read, and `ChangePublication` reads it back, so the answer says what the host now shows rather than only that the change exists.
An identical body sends nothing, no body leaves the description unchanged, and the title is never renamed; each answer says which.
A refused or uncertain write, or a read-back with different words, is answered as that, and nothing is sent again on its own.
A plain Git host keeps no description for a pushed branch, and its answer says the body was not published.
Answer cards, in-place personal work and release-note hero pictures keep their existing delivery.

Preparation and ordinary publication reject tracked uncommitted changes, not untracked downloads such as `.infinitary-artifacts` archives.
The merge card reads its committed version and retained files; a hosted merge compares the remote request head with the published head, not a work computer's dirty copy or availability.
A local-only merge checks its committed branch and retained story again, without a forge read.
An accepted repair, one its crewmate declared to leave the approved work as it was, republishes the unchanged story automatically at the repaired version after checks pass, without another upload or merge card.
Approval follows the code, never the story's words (INF-3623, the captain: all non-code changes to the pull request keep the approval).
A story the crewmate revised at the approved version keeps the captain’s click and the newest story supplies the squash.
A request without a saved story supplies its own commit subject, normally its title; a missing or blank subject stops the merge rather than sending empty commit text.
A person’s edit on the host keeps that approval but holds delivery until the agent reconciles the squash message; their public words stay untouched.
An app-owned merge waits for the newest story to be published at the merging version.
A change in line or in a batch takes a revised story's title and commit words in its place ("Batches of your own").
The steps for the captain and the follow-up tasks stay the clicked card's until a new merge card shows others.
The story's saved title, risk and required actions win on `emit_card presentation`; its title field is supplied, and body, body_file, risk and required_actions are omitted.

### Declared validation writes

A Careful builder names `github_write.validationEffect` when the write is a shared validation effect, rather than ordinary delivery.
The effect request's `forgeWrite` binds the host, method, path and SHA-256 digest of the exact JSON body bytes (absent only for a bodyless call).
A validation effect cannot accompany a release `file`: JSON-bound permission does not authorize those file bytes, so the gateway refuses without sending or consuming it.
The write gateway checks those facts at execution, also when sending a kept write, and marks its result unknown before sending so it cannot be repeated after a lost answer.
A changed call needs fresh review and consent; a refused validation check sends nothing and returns its reason.
A new request identity cannot repeat the same host, method, path and body while an earlier declared write on that task is started or unknown; the builder reconciles that outcome first.
Code clearance, or a diagnostic's own clearance (`docs/delivery-rigor.md`, "Visible validation effects"), and the captain's action-specific approval must both be current; ordinary forge permissions remain separate.
An approved prerequisite publication names the task's own project and branch and uses a draft pull request or merge request where supported.
That approval covers later versions of the same branch once the independent review clears each version's code (`docs/delivery-rigor.md`, "Visible validation effects").
On a saved-story host it uses the existing publisher and attachment barrier, carrying the draft flag through the same opening rather than bypassing the story.
The publisher rechecks and consumes that authority after its preflight and before any upload; a failed preflight leaves the permission unused.
Ordinary Careful publication likewise rechecks the current proof and code clearance after that asynchronous preflight.
Once current proof and independent review pass, the host-owned `markReady` operation uses GitHub GraphQL, removes GitLab's `Draft: ` prefix or sends Bitbucket's `draft: false`; the agent-facing REST-only gateway never gains GraphQL access.
The host persists an unknown readiness outcome before sending and reconciles a later ready reading without another write.
A later still-draft reading settles that readiness attempt as not applied and permits another idempotent request, never concurrently with an outstanding attempt.
Readiness failures remain on the task record and in tool feedback without preventing check readings.
Once readiness is recorded as applied for a change number and head, a later return to draft is a person's hold: check, watch and open readings never mark that same version ready again.
Later commits on the published branch require fresh proof and review, not another prerequisite-publication permission.
These permissions do not satisfy final live proof or grant a merge (`docs/delivery-rigor.md`, "Careful live validation").
