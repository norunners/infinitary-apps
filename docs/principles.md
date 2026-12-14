# Standing principles (captain)

The captain's standing product principles and build principles, in full.
`AGENTS.md` carries each as a short line that points here; the wording below is the record.

## Standing product principle (captain, 2026-08-17)

Infinitary is the most advanced agent harness, but it aggressively hides that complexity from the end user.
The user interacts with just the main first mate agent and a few settings - nothing else.
The fewer concepts we expose, the better.
Accounts, harnesses, crewmate transports, quota routing, and rebinding are machinery; the surfaces a person touches stay calm.
Concretely: the sign-in flow and the Subscriptions tab never expose the "harness" technicality - they speak only of providers, accounts (labeled by the user, except Claude, which follows its current identity), and quota.
An e2e assertion enforces the wording.

## Standing product principle (captain, 2026-09-19)

Settings → Projects may expose delivery, autonomy, standing rigor, and the project's tags (`docs/task-tags.md`).
Each project opens its own page from a one-line list, with its repositories as tabs joined to their settings; the captain asked for it when the settings inline in an open row had grown too many to read and use, replacing the accordion picked earlier.
Setup and removal are shared by Settings and `app_change` (`project-setup`, `project-remove`); the first mate removes a project only on the captain's own words, and Remove asks once in place.
The personal workspace's row is locked entirely - it is a workspace kind, not a posture, and reads "builds in place".
Settings writes the same `repos` row `app_change project-settings` writes (`inf:repos:configure`), files an operation the same way talking does, and a refused configure is a feed line, not a silent revert.

## Standing product principle (captain, 2026-09-24)

Supported subscriptions are only those that run through Pi; Claude, Antigravity and Cursor are the three exceptions.
The captain granted the Antigravity exception on 2026-11-11 (INF-3776): it runs on the person's installed Antigravity program, on the sign-in that program holds (`docs/antigravity-client.md`).
The exception covers crewmates only: each runs Antigravity's own agent as Google ships it on a whole delegated task, and the first mate never runs on Antigravity, the use Google's reply on its issue tracker allows (https://github.com/google-antigravity/antigravity-cli/issues/2065).
The captain granted the Cursor exception on 2026-12-11 for pull request #1091: crewmates only, through Grok Build, the program a Cursor plan uses, on the sign-in that program holds.
The first mate never runs on Cursor.
Unlike Antigravity, this grant has no written yes from the vendor: Cursor's acceptable use policy still bans automated access with no exception, and the risk sits on each person's Cursor account.

## Principles (captain, 2026-09-23)

Two standing rules for how a feature is put together.
What the person sees is the standing product principles above.

**Reuse the primitives you already have.**
Establish the core primitives, and build a new feature by arranging them.
A different feature is not a reason for a shortcut or a second setup that does the same job.
The special knowledge of the feature belongs in instructions or in data an existing reader already consumes, so a person can rewrite those words and get a slight variation.
When a primitive is genuinely missing, add one generic enough that later features can use it without knowing this feature's name.
A guided way of working is the case words alone leave easy to overbuild.
It is a parent task with child tasks on the task graph the app already has.
It is not its own runner, stamp, or card effect.
The host never learns the feature's name.
The primitives and their intended use are catalogued in [`primitives/README.md`](../primitives/README.md).

**Put ambiguous judgments in agent instructions.**
When a decision is ambiguous and needs judgment, teach it in the instructions the agent already follows.
Deterministic logic is for closed, typed facts: a status, a link, a stamp the emitter wrote, a table that maps one typed value to another.
It is the wrong tool for what a person meant.
Do not build a static parser that tries to understand natural language.
Ordinary structured and format parsing is unaffected.
The host carries what the agent declared.
It does not infer the judgment by parsing the words or by guessing from structure.
Whether an answer task is an internal step of work the first mate is running, or something the captain asked to see, is normally that judgment: the instructions teach it, the first mate declares it when it creates the task, and the existing settle tool honours the declaration.
One typed fact sets the mark by default: the host marks work with an automation origin and none of the captain's words along the way as an internal step.
The first mate can explicitly pass `internal_step: false` for an answer the captain should see, such as a briefing ([The close rules](task-graph.md#the-close-rules)).

## Standing product principle (captain, 2026-10-04)

Every feature works from the keyboard.
A new control is reached with Tab, or the arrows inside a list, and draws the focus ring.
An action a person repeats becomes a command in `KEYBOARD_COMMANDS`, so command search lists it.
It gets a default key only where none clashes, and its control shows the key hint.
An end-to-end journey drives it by keys.
How a feature does each of those is `docs/keyboard.md` ("A new feature").

## Standing build principle (captain, 2026-10-19)

**Build the agent's reach, never its verdicts.**
The models behind the first mate and the crew improve with every release, outside our control.
Code we write to decide for them is written against today's model and stays there.
So the host hard-codes only what is closed: a typed fact it holds, consent for an effect, and a physical limit of the process it runs in.
Everything else is a verdict: what a person meant, what should happen next, how much is enough.
A verdict goes to the agent: give it the fact, the primitive and the evidence, say the goal in its instructions, and record what it declared.
A number, a category or an order the host made up is a verdict, not a fact.
Where such a limit stays, the agent reads it, a refusal names the fact it rests on ([A refusal carries what passes](#a-refusal-carries-what-passes-captain-2026-12-04)), and a way out is typed beside it.
Code that compensates for what a model cannot yet do is a ceiling: prefer the fact and the primitive, and remove the compensation when no model needs it.
When a rule breaks on a case, the fix generalizes the primitive or the goal; it never adds the case.
Instructions follow the same rule: they say goals and boundaries once, not a list of cases, and they are measured by replay, never enforced by a word list.
This extends "Put ambiguous judgments in agent instructions" (2026-09-23) from what a person meant to every judgment about what should happen.

## The captain decides and the fleet does the work (captain, 2026-10-22)

INF-863, approved as one shared instruction in both prompts, with gender-neutral references as requested; INF-4186 states it as an outcome, so it covers every option and step a card offers, not only a direct ask.
The captain decides and the fleet does the work.
Whatever reaches the captain - a question, an option, a step - leaves them only what the fleet cannot do: choose what they want, give the consent the app holds for their click, use their own sign-in, password, approval or signing material, or reach a device the fleet cannot.
Do or check everything else first, yourself or through a crewmate, and look for a way that needs nothing from them.
Ask for their part as one click where one exists.
A step whose cost the captain should weigh is a yes they give, never work they do.

The shared instruction lives in `src/core/prompts/fleetWork.ts`, served once after each persona core.
A required action holds only a part the captain alone can give; work the fleet can do after a merge is an after-merge step on the change's story instead, filed as a `Continue: …` task when the merge goes through (`docs/required-actions.md`).
Consent gates, sign-in and signing boundaries remain unchanged.

## A test runs on the Mac only when it needs a Mac (captain, 2026-10-28)

INF-1763, asked as "is it actually ok to dedup all the mac journeys that are covered by linux journeys, and just rely on linux to test those flows?", with the instruction "make sure this becomes a durable principle for future tests so we don't gradually regress back".
It covers every test.
A test runs on the Mac only when it needs a Mac.
Linux runs every test it can.
The full-check Mac lane runs only the tests that need it, in the run on `main` too; every alpha runs every journey, or reuses the swept batch's (INF-2480, the captain: "old set at the release check only, from the first piece on"; INF-2508).
The captain's later INF-2273 ruling makes edited unit-file proof an explicit local exception: every changed unit file gets ordinary coverage plus two more locally, including portable files, without duplicate PR CI repeat jobs; the pull request's build check runs each edited file once on Linux, as Linux runs every test it can.
A journey that needs a Mac carries `MAC_ONLY_TAG` (`tests/e2e/tags.ts`): it skips on Linux, or it has a step only a Mac runs.
A unit test that needs a Mac is a file of the reviewed list in `scripts/mac-unit-tests.ts` (`docs/test-cohorts.md`).
The captain's INF-4500 choice, "One Mac round for each edited journey", bends the rule for an edited journey only: a request for it runs every test of it once on the Mac as well, since eight later failures in one week were edited journeys that passed on Linux and failed on the Mac.
The Mac's full-check lane, main's run and every other journey keep the rule.

Three checks hold the rule for journeys, so it does not wear away:

1. Every Linux journey job fails on a test that skipped there without the tag (`scripts/untagged-skips.ts`).
2. The `e2e-mac-tag` lint in `pnpm check` refuses an untagged test that reads a Mac fact (`THIS_DESKTOP`, `HAS_APP_MENU` or "darwin") and a tagged test that reads none (`tests/lint/e2eMacTag.ts`).
3. `tests/release-workflows-journey-requests.test.ts` holds the Mac steps of a request for journeys and a requested full check to the tag.

How each check runs is `docs/testing.md`, "Tests that need a Mac".

## Integrations reach every surface the same way (captain, 2026-11-02)

The captain's words, on INF-2334: "Integrations reach every surface the same way (captain, 2026-11-02).
The first mate, a crewmate, Automation and every panel reach a service outside your projects through an integration, with the same connections, actions, rules and answers.
A new kind reaches all of them with no code of its own for any surface, and no surface brings its own sign-in, key or approval."
It covers every surface the app has and every one it adds.
A surface reaches a service outside your projects only through `IntegrationsService`, as one more caller with the same list, show and call, the same rule per action in Settings, and the same approval card.
A new kind is a binding the service serves, and every surface reaches it with no code of its own for that kind.
No surface keeps a sign-in or a key of its own, declares a host it may reach, or asks for approval its own way: a panel's manifest names the integrations it uses and why, never a host or a key (`docs/integrations.md`, "How a panel reaches them").

## A rule about what every computer keeps is written once, for every computer (captain, 2026-12-03)

The captain asked for a holistic look at the logic the home and a computer that runs work each wrote for themselves, and approved INF-8661's plan to end it; this principle is part of that approval.
A computer's own parts (its sign-ins, allowance reads, model lists, clones and working copies, task files, jobs, browsers, resources and background start) are built by one function on every computer.
Each computer says what it holds in one typed shape per area, and the home builds the same shape of itself.
A rule at the home reads those facts and sends its orders through one computer port, where the home is the computer named null, so the rule never asks whether it runs at home.
A difference between the home and another computer stands only for one of seven reasons, and a plan or change that keeps one names it:

1. **Owns**: sign-ins, secrets and clones live on their own computer and never leave it.
2. **One record**: only the home holds the task record, the cards, the first mate and merges.
3. **Link**: an order can be lost, late or repeated, a report has an age, and a computer can be out of reach.
4. **Older**: a computer may lack a contract change.
5. **Nobody there**: no person sits at that computer to answer a prompt or a browser, so the home draws the step.
6. **Platform**: a service manager, an installer or a lock differs by operating system.
7. **Captain**: the captain recorded a choice that keeps them apart.

How a feature does this is `docs/helper.md`, "A new feature"; `node scripts/second-copies.ts`, run by `pnpm check`, keeps today's second copies from growing.
"A new feature works in every setup" (2026-12-07) widens these seven reasons from the home and a computer that runs work to every setup.

## A new feature works in every setup (captain, 2026-12-07)

The captain's words: "we should avoid building features that only work in a particular configuration. infinitary can be set up in many ways in terms of machine configuration, and new features need to support ALL permutations unless there's a clear reason why it can't."
The captain added this rule to INF-10598's approved plan, which grew from an outside request where a secret's lasting yes worked only on the first mate's computer.
A new feature works in every setup below, and every combination of them:

- **Where the first mate lives**: a Mac, a Linux computer with or without a screen, or a Windows PC.
- **Where work runs**: on no other computer, as another user on the first mate's computer, on another Mac, a Linux computer or a Windows PC, on several of them at once, or on one that runs an older app.
- **Where the person answers**: in the window on the first mate's computer, in a window on another computer, on an iPhone or iPad, on an Android phone, or with nothing at hand.
- **What each computer has**: a way to confirm the person or none, a screen or none, its own sign-ins or none, and the kind of install it runs.

A setup may stay out of a feature only for one of the seven reasons of "A rule about what every computer keeps is written once, for every computer", read for every setup:

1. **Owns**: what lives on one computer, such as its sign-ins, secrets and clones, never leaves it.
2. **One record**: only the first mate's computer holds the task record, the cards, the first mate and merges.
3. **Link**: an order can be lost, late or repeated, a report has an age, and a computer or a phone can be out of reach.
4. **Older**: a computer or a phone may lack a contract change.
5. **Nobody there**: no person sits at that computer or holds that phone to answer a prompt, a browser or a confirmation.
6. **Platform**: an operating system lacks what the feature needs, such as a service manager, an installer, a lock or a way to confirm the person.
7. **Captain**: the captain recorded a choice that keeps the setup out.

A plan or a change that leaves a setup out names the setup and its reason, and the change's report lists both under Not done (`docs/delivery-rigor.md`).

## A refusal carries what passes (captain, 2026-12-04)

When the app refuses a call from the first mate or a crewmate, the refusal holds all the app knows that the next call needs.
One corrected call then passes, with no read in between.
It names each argument at fault by the tool's own parameter names, and every fault the check found, not only the first.
Where the fault is a measure, it says what came: the length, count, size or type that was sent.
It says what passes: the limit, the current value of what moved, or the expected shape with one example.
For a reference into a list the app holds, it names the values that list allows.
The way out is typed beside it, as "Build the agent's reach, never its verdicts" already asks.
It prints only what the caller may already read: never a secret, a file's contents, another project's facts or what a fenced reader may not see.
A long list prints its count, its first names and the read that lists the rest.
A limit a model must plan its words around is also in the tool's description; every other limit lives in its refusal alone.
No validator's raw output reaches an agent: one translator words every schema refusal.

## The phone apps add no feature the desktop app lacks (captain, 2026-10-25; Android, 2026-12-07)

The iOS app and the Android app may adapt how things work and where they appear, but anything new needs a deliberate design decision the captain approves first (`docs/ios.md`, `docs/android.md`).
The captain's approval of INF-10335's Android plan extended the rule from the iOS app to both phone apps.
An approved exception is recorded here with its decision, and each holds on both phone apps.

- **Home Screen widget (INF-7404's approved plan, piece 1).**
  The widget shows what is waiting on the captain and what is working ([Home Screen widget](ios.md#the-home-screen-widget)).
  On Android it is a Jetpack Glance home screen widget ([Approved exceptions](android.md#approved-exceptions)).
- **Shortcuts (INF-7404's approved plan, piece 2).**
  Three actions let a person message the first mate, check what is waiting, or open a waiting card from Shortcuts, Siri or Spotlight ([Shortcuts](ios.md#shortcuts)).
  On Android the same three actions are app shortcuts ([Approved exceptions](android.md#approved-exceptions)).
- **Look around a sample (INF-7401's approved plan, piece 2).**
  The first screen lets a person explore sample cards and tasks without joining a computer ([The sample](ios.md#the-sample)).
  The Android app shows the same sample ([Approved exceptions](android.md#approved-exceptions)).
- **Swipe to decide (INF-9611's approved plan).**
  An opt-in switch under Settings → Appearance turns Home's cards into a deck answered by throwing on iPhone and iPad, with a popover menu for multiple other choices and a 4-second Undo hold ([Cards on the phone](ios.md#cards-on-the-phone)).

## Accessibility on the phone apps waits for the captain (captain)

VoiceOver and accessibility work on the Infinitary iOS app is out of scope for now, and so is TalkBack and accessibility work on the Android app (INF-10335's approved plan).
Agents do not file, start or reopen this work until the captain asks for accessibility improvement.

## The center crew animation stays the same across platforms (captain)

Any change to the center crew animation updates the desktop app, the iOS app and the Android app the same way, in the same change.
The Android app joins the rule once its crew scene exists ([The crew scene](android.md#the-crew-scene)); until then a change to the animation adds a line to the parity ledger ([The parity ledger](android.md#the-parity-ledger)).

## The two phone apps stay equal (captain, 2026-12-07)

The captain's answer on INF-10335's Android plan: "Every phone change edits both phone apps in one change".
It takes effect at the Phase 3 gate, when every part of the iPhone's check has an Android journey and the parity ledger is empty ([Phases](android.md#phases)).
From then on, a change to what either phone app does edits the iOS app and the Android app in the same change, with each app's own checks.
Until then, a phone change that the Android app does not yet carry adds or keeps its line in the parity ledger, and the phase that owns it builds it.

## The home computer updates first (captain, 2026-12-11)

The captain's words: "we always let home update first (requires a click), and home then make other machines catch up... don't let each individual machine decide their own update automatically because that would cause a lot of inconsistencies and potential breakage".
Every app update design lets the home computer update first, and that update starts only on a click.
Once the home runs the new version, the home makes every other computer, and the app open on it, catch up to that version.
No computer or app decides or starts its own update.
Each machine choosing its own update on its own would leave copies on different versions, and those splits break things.
