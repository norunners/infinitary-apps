The vocabulary: the words the app says, and the words it never says (roadmap 1.5, the plain-language pass; captain round six, revised when the captain adopted the wording).
Every string the app shows is written for someone who has never opened a terminal.
The first mate and crew write their cards in the words they judge clearest for this captain, technical terms included: this page's rule and table govern the app's own words, and no prompt carries them to the models.
This page is the one home.
Extend it first, then implement; never keep a second list in code.

**The rule.**
Say what happened and what it means for the person, in the words they would use about their own project.
A word the person will meet in git or on GitHub is said as git and GitHub say it.
A word that names something only this app has stays plain.
A technical name of the app's own machinery is allowed exactly where the person chose it (a model, a provider, a plan), where it is the thing itself on screen (a PR number in mono, a key in mono, a file in a record), or one click deeper than the sentence (the record pane's evidence rows, Observe).
A sentence never leans on a word from the table's left column to be understood.
There is no "show technical names" switch: one vocabulary for everyone, and the detail is one click away rather than a second copy of every string.

**The table.**
Left, the word that does not reach a card or a string the app shows; right, what the app says instead.
The right column is the whole list of allowed forms; pick the one the sentence needs.

| Never say | Say |
| --- | --- |
| repo, as the app's noun | your project, the project. "repository" names one of a project's repositories where a project holds several or can take another (Settings → Projects' "2 repositories" and "Add a repository", the setup card's "Add repository"), points at GitHub, or sits in text only the models read; the project is still what work, keys and tasks belong to |
| worktree, working tree, checkout | a working copy (the isolated copy this app makes). A git branch is "branch" |
| land, landing, landed, ship, put it in | merge; "merge the pull request", "merge the branch", "merge when checks pass", "merge after fixing errors", "Merged #N on GitHub", "Merged \"title\" into main" (naming the branch a local merge went into), "Cannot merge" |
| file, filed (for a task that starts now or by itself) | start, with its moment: "starts now", "starts once INF-12 merges", "starts when INF-11 finishes". File means the backlog alone: "Filed INF-12 in the backlog", "it waits for your Start". The board's Queued lane keeps its name |
| save point | commit; "commit subject" |
| sent up | push; "pushed the branch", "deleted the pushed branch" |
| tidy-up | lint; "the lint found something", "the lint refused it" |
| rebase, conflict | bring up to date; "could not bring it up to date". Neither word is restored |
| quota, rate limit, window, usage | your plan's allowance; "allowance left", "resets Fri" |
| token (the credential), OAuth, credential, credential helper, keychain item, keyring (where a sign-in is kept), refresh token, on screen | sign-in; "your sign-in", "your GitHub sign-in", "sign in again". "OAuth app" or "token" only one click deeper, where the person must revoke it. A Linux secret store's own container stays a keyring, as GNOME Keyring names it: "No keyring", "Set up keyring" |
| remote (a git remote), origin, upstream, on screen | where the project lives; "where it lives", "the project's host". Name the host when known. "remote" in this sense only in text the models read, and one click deeper |
| CLI, command line tool, tool, gh, binary, search path, PATH | never named; say what could not be done: "something it needed is missing on this computer" |
| gh (GitHub's own program, where the person chose its sign-in) | GitHub CLI, GitHub's product by its name, only on the Integrations sign-in that uses it: "Use GitHub CLI", "through GitHub CLI", "Sign in to GitHub CLI again, then Check now." The command itself only in mono, one click deeper |
| agy (Google's Antigravity program that Infinitary runs) | Antigravity CLI, Google's product by its name, only where a Google AI plan is added and that program is missing: "install Antigravity CLI first", "Install Antigravity CLI" (a link to Google's install page). The command itself, `agy`, only in parentheses in the sentence one rest deeper, beside Google's Antigravity app and IDE, which do not include it |
| video, clip, movie, MP4, GIF, animation, on screen | a demo, for what it shows; its recording, for the file, an MP4 or a GIF alike. "Play the demo, 12 seconds", "This recording could not be played." |
| device code, user code | the code |
| pair, pairing, unpair, grant, invite, client, view, mirror, window, remote control (as a list), for a device that uses this computer's first mate | Your devices: the Devices list's name. A computer on it "can control your first mate" while Infinitary is open there, and "can take work"; its row reads "Controlling your first mate now"; on that computer the top line names "MacBook Pro", its dot saying "Controlling MacBook Pro". Say "add a computer", "joined", "Control it from here" (`components/devices/`) |
| permission, capability, role, access, enabled, allowed to, for what a computer on the list may do | its four switches by their names, "Can control your first mate", "Can take work", "Can run your first mate" and "Runs your first mate", under "What it can do"; a standby or home is the computer that can run or runs your first mate, and stepping down is "stops running your first mate and keeps a copy"; "Mac mini takes no new work.", "Mac mini can no longer control your first mate.", "Takes work only", "Controls only", "Keeps a copy only". On a computer that cannot control: "This computer takes work for your first mate on MacBook Pro. It cannot control it." (`components/devices/DevicesTab.prompt.md`, "What it can do") |
| revoke, disconnect, unlink, kick, forget, unregister, deprovision (a device) | Remove, for every device, at the computer where the first mate lives: "It is cut off at once", or for one that runs work "Its unmerged work comes to this computer first". Leave, at a computer that controls it: "This computer stops controlling it" |
| home, home Mac, home computer, server, host, primary, for the computer where the first mate lives or any other | the computer by its own name ("MacBook Pro"), and "this computer" on itself |
| offline, away, disconnected, connection lost, unreachable, timed out (another computer, or another user) | out of reach; "as of 14:32"; "Changes are off until MacBook Pro is back"; "Not sent. Your words stay here until MacBook Pro is back."; for work there "Mac mini is out of reach. Its work on website catches up here when it is back." |
| helper, runner, agent, daemon, worker, service, for what Infinitary runs on another computer | never named; "Your first mate runs work there", "what Infinitary set up there" |
| machine, node, box, pool, for a device | the device by its own name ("Mac mini"), "another computer", "Running as Builder" |
| Mac, Linux computer, PC, iPhone, for what a device is | "computer" for every computer, Macs, Linux and Windows computers alike, and "phone" for a phone: "this computer" on itself, "another computer", "+ A computer", "Computers nearby", a row's "a computer" or "a phone" (the captain's choice for the Linux app, FI3-1432). One owner says them in code (`src/shared/deviceNames.ts`). A device's own name stays as it is, "Mac mini" included, and so do macOS's own names for its own settings where the sentence points at macOS: Remote Login, System Settings, a macOS user; on Linux the sentence points at "your desktop's settings" instead |
| assign, place, placement, schedule, a project on a device | Runs on; "website runs on Mac mini", "runs as Builder" (`components/devices/RunsOn.prompt.md`) |
| install, uninstall, provision, deploy, for Infinitary on another computer | "set it up", "Preparing Infinitary for Mac mini"; Remove "removes what it set up there" |
| macOS account, user account, login session, launch agent, background service | running as another user on this computer; "while Builder is logged in"; "Log in as Builder once, then switch back" |
| credential, secret, token, for what the person types to sign in on another computer | the code, your key: "It goes to Mac mini once. This computer keeps no copy." |
| secret, token, API key, credential, for what an integration signs in with | a key, named by its place: "Linear key", "Kept on this computer". "Your first mate and your crew use it but never see it." |
| hook script, guard, PreToolUse, PostToolUse, matcher, exit code, on screen | hook, the app's word for a command the person turned on to run before or after each crew call (`docs/hooks.md`): "Hooks", "Turn on", "Turn on again", "Changed", "Not run", "before a call", "after a call". The command itself and a file's fingerprint stay in mono where they are the thing itself; Claude Code's event names only one click deeper |
| keep, store, for the button that puts a value an agent asked for into Secrets | save: "Save secret", "Save secrets", "Don't save"; the card's title names the secret short, "Add Bitbucket API token to Secrets?", and how to make or find it sits under "How to get it" (`docs/secrets.md`, "Asking to keep a secret") |
| token, personal access token, PAT, for what the person makes on their own GitHub Enterprise to sign in there | a key: "Make a key on github.example.com, then paste it here. It stays on this computer." The host is named by its own address in mono where it is the thing itself |
| version skew, incompatible, out of date, for Infinitary on another computer | "has an older Infinitary, so it takes no new work", "Has Infinitary 0.1.20, older than this computer's.", "It takes no new work until it is updated.", "Updating it from this computer", "Updated Infinitary on Mac mini", "too old to update from here" |
| SSH key, Remote Login | allowed: the key is the person's own, and Remote Login is what macOS calls the setting. An address such as `sam@mini.local` stays in mono |
| socket, TLS, certificate, key, pin, fingerprint, handshake, tailnet, IP, interface, listener | never named; say what happened: "Could not reach 192.168.1.20", "not the computer that made this link". An address stays in mono where it is the thing itself |
| port | named only where the person sets it or must check it: the address form's port field, and the step a computer could not be reached at, "Could not read the SSH key of sam@mini.local on port 22." |
| pairing link, join URL, invite code, deep link, join command, install script | the link, the command; "works once", "ten minutes", "Copy link", "Copy command", "Stop it" |
| QR code | a code to scan; the A phone panel shows one beside its link |
| protocol version, contract, major version, read access | "MacBook Pro has a newer Infinitary", "Update Infinitary on this computer to make changes", "read only" |
| session, session file, transcript, JSONL | the conversation; a crewmate's "notes" |
| SHA, hash, head, in the sentence | the version; "at the latest version", "the checks failed on 3 versions" (the SHA itself stays in mono where it is the thing) |
| supervisor, orchestrator, harness, backend, transport, runtime, placement | never named; the app "sends", "checks", "runs" |
| memory, preference, sequence, step, telemetry, analytics, Umami, for the app's own machinery | never named; say what the app keeps or does in the person's words |
| posture, delivery posture, direct-pr, local-only | how it is delivered: "as a pull request", "merged locally, no pull request" (pill "local merge"), "built in place". The record label is "Delivery" |
| rigor, tier, quick / standard / reviewed (internal values) | the setting is "Rigor" ("Careful rigor" after a level, never "care"), with the labels "Quick", "Default", "Careful"; the reviewer's pass is "review" |
| P0, P1, P2, P3, priority 0 to 3, critical, blocker, for a task's priority | urgent, high, normal, low: the record's "Priority" cell names urgent, high or low, and the priority mark's spoken label and rest say the same word (`components/core/TaskPriorityMark.prompt.md`). Normal shows only as a Tasks group's header under By priority. P0 to P3 only in text the models read |
| autonomy | "Merges on its own" / "Asks first"; the switch is "Ask before merging" |
| automatic choice, auto-answer, auto-approve, for a crewmate's card the app answers | the project's setting is "Decision cards", with the values "Ask me", "Recommend defaults" and "Decide automatically"; a card it answered reads "Decided automatically", never "you chose" |
| retrieval, lookup, quick explanation, for an answer sorted to read only what the app reads now | a quick answer: the card's chip "Quick answer", and "Look deeper" for the research built on it (`components/cards/ResponseCard.prompt.md`, "The Quick answer mark") |
| settle (as a verb about a task) | merge it, discard it, stop it - discard and drop are plain words and stay |
| escalation, escalate, stronger model | "a stronger model", "try a stronger model" |
| inbox, wake, [fm-op], steer, drain, tick | never shown; "told", "asked", "nudged" |
| plugin, extension, add-on, package, install, uninstall, npm, manifest, capability, grant | a panel; one someone else made is "a panel by <name>", brought in with "add" / "added" and taken back with "remove" / "take it away"; what it may see is "it can read ...", in the words this table gives each thing (the exact name stays in mono beside it, one click deeper). The one exception is "agent plugins": the plugins the person turned on in their own coding agent (Claude Code), whose skills crewmates use; that phrase names them and never a panel |
| spawn, dispatch, commission | "started", "asked a helper to" |
| error, exception, stack, 401, 403, ENOENT | what happened and what to do: "the sign-in has lapsed - sign in again", "could not reach the provider - try again" |
| UTC, GMT, Z, an ISO timestamp, for a time of day | the person's local time: "since about 9:05 AM", "resets at 1:10 PM"; a time a source gives in UTC is converted first, and the zone is named only when the person asks for another |
| provider, model, plan, account | allowed: the person chose them, and they are the names on the bill |
| a model's level: premium, high, medium, low | how hard the task is: Hard, Normal, Simple, and Premium for the level the person asks for (`levelWord`, `levelModels` and `levelList` in `src/shared/levelWords.ts`). A task's own level is its Difficulty (the fact strip's label); a model is "a model for hard tasks", and one in two levels "takes hard and normal tasks". High, Medium and Low are the reasoning's words and never name a level; "slot", "bucket" and "rule" stay unsaid |
| thinking level, effort (minimal, low, medium, high, xhigh) | "Reasoning", with the words None, Minimal, Low, Medium, High, Extra high, and "Model's own" where the app sets none; why it is lower is "one step lower for Quick care" or "at the most this model offers" |
| Firstmate 3000, FM3000, Firstmate, for the app | Infinitary, the app's name: the app, the program, its window, its version, what is installed, updated, opened and quit, and what sends notifications. "Launch Infinitary when you sign in", "Update Infinitary on Mac mini". No other name for the app is said |
| Firstmate, FirstMate, First Mate mid-sentence, the Firstmate, for the agent the person talks to | first mate, a common noun in lowercase, never a name: "your first mate" in words a person reads ("Tell your first mate about yourself"), "Your first mate" at the start of a sentence, "my first mate" in the person's own voice ("Notify me when my first mate needs me"), "the first mate" where "your" reads wrong (a role, a list of who did what, text the models read), and "First mate" as a short label (a column, a row, a tag, a menu item, a card's author). The person and the app both say it: "Welcome to Infinitary, captain. I'm your first mate." |
| crew, crewmate | allowed: the app's own words for the first mate's helpers, the metaphor the character carries |
| project key (FM3K-9) | allowed, in mono: it is how the person refers to the row |
| clone | allowed: the word for bringing a project to this computer from where it lives; "cloned", never "copied" |
| pull request, PR | allowed: "pull request"; "PR #N" in mono, a link to its page wherever the surface takes a click (`components/cards/TaskRecord`, "Pull request links"). On a plain Git host the change is the pushed branch; a project kept on this computer has a local branch |
| the checks; CI, green, red beside them | allowed: "the checks passed", "the checks failed", "the checks are running". "CI", "green" and "red" may sit beside "the checks"; they do not replace it |
| Continue: | allowed as a filing's title prefix, the app's own convention. Only the verb around it changes: "starts once it is merged" |
| where a project lives, by name (GitHub, GitLab, git.example.com) | allowed after "on", for a project whose changes are offered there: "on GitHub", "merged on GitHub", "on git.example.com" - the provider's name is the person's, a host's address is the thing itself. Never on a project kept on this computer or one whose changes merge locally, and never as a stand-in for "where it lives" in a sentence about a host in general |

In Settings → Projects, “Ask before merging” is on for “Asks first” and off for “Merges on its own”; the persisted `autonomy` flag keeps its opposite polarity.
The collapsed badge and feed describe that flag, not the visual switch position.

**How a line reads.**
Lead with what happened, then what it means or what to do, in one sentence each: "The checks failed on the pull request.
Your first mate is fixing it."
Never a bare noun phrase ("CI red" with no "checks"), never a code or a path where a sentence would do, never an exclamation, never an apology.
The thing named is the person's: "your project", "your plan's allowance", "your sign-in".
A number is mono and carries its unit.

**Five sentence habits** (contract 4.58, FI3-542; `CARD_AUTHORING` carries them to every card author).
They were taken from a controlled-English standard for technical manuals after a side-by-side trial on five real cards, and they are written here in this project's own words.
The standard's dictionary was not adopted: it has no "pass", "fail", "fix", "now" or "why", so it would have replaced the words the table above asks for.

1. One fact per sentence, in at most 25 words.
2. One thing keeps one name.
   Where two things share a number, each takes its full name: "stable 1.4" and "alpha 1.4-alpha.2", never "1.4" for both.
3. A sentence names who or what did the work: "I updated three tests", not "three tests were updated".
   A state ("the pull request is merged") is not a hidden doer.
4. Say the thing literally.
   No figure of speech: "the third number is higher", not "27 beats 26".
5. Three or more actions in a row are a numbered list.

**A card about a change** (INF-2326; `CARD_AUTHORING` carries it to every card author).
A card about a change says near its start whether people using the project will notice it, or whether it changes only how the project is built, checked or documented.
The merge card's What changed section says this effect first.

**A notification's words** (INF-5030's plan, arrangement A).
A card's notification, on the Mac and on a phone, has three parts, and one owner writes them (`CardNotifier`, `docs/phone-push.md`).

1. The bold line says what the card asks, then the project: "Ready to merge · infinitary".
   The ask is one word or phrase chosen from typed facts, never from the card's words: Ready to merge (a merge button), Merges on its own (a task that merges by itself), Reply (an author's answer), or the card's kind chip, Decision, Attention or Note.
2. The next line names the work: a change by its task's title, never by its pull request title; every other card by its own title.
3. The last line says what it does: a change's first What changed line, an author's answer to a reply, or the card's first sentence, never a heading, a drawing, a folded section or the app's own status lines.

The phone and the Mac shorten a line themselves; the app cuts only at a whole word, with an ellipsis, at what one push can carry.

**Brand words.**
Use: your own, craftsmanship, made with care, a record of every task, and studio in a sentence ("your own AI studio"), never as a name.
Never use: factory, autopilot, replace, 10x, "AI Studio" as a name, or words that make the crew sound small or limited.

**Where the table does not apply.**
Observe (a developer surface in development and alpha builds only), the record pane's evidence rows and the fact strip's identifiers, what the first mate and crew write (their cards, replies and reports), the corpus and the exporters, and everything under `docs/`.
Code comments and the AGENTS file keep their technical names; they are not the app.
Text only the models read may say "repository" and "remote".

**Evidence, never a filter.**
No banned-word lint enforces the rule: "the checks failed" needs the word "checks", and a word list would fight honest text.
A card the app itself writes is read by hand against the table, and the end-to-end spec that shows it fails when its words no longer match that reading (`tests/fixtures/plain-language/labels.jsonl`).
The five sentence habits are measured by a hand-scored sample of recorded cards in the replay gate (`clear_copy_share`, scored by `scripts/interaction-metrics.ts`), and no lint counts words or hunts for passives.
The rule for a card about a change is another reading of the same cards (`change_effect_share`).

Developer-facing commit subjects and pull request titles use conventional `type(scope): summary` or `type: summary` names (types: `feat`, `fix`, `chore`, `test`, `refactor`, `docs`, `perf`; open-ended scope).
This does not change the captain-facing words above: still say “commit” and “pull request”.
