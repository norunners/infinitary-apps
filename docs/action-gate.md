# The action gate

Every tool call a crewmate makes passes one action gate, on every model: Claude's client, Pi and Antigravity.
The gate reads the crew's approval mode, the person's Crew actions pick within the organization's policy ([managed policy](managed-policy.md), "Approval modes"), and decides whether the call runs.
A crewmate on any model can therefore work under every mode, and routing leaves no model out for the mode.

## The order

One function decides every call from typed facts (`gateOrder`, `src/core/policy/actionOrder.ts`):

1. An administrator's typed rule refuses the call, whatever a yes says.
   The order holds this step (`OrderFacts.adminRefusal`) and its bounded check reads it, but no rule fills it yet, and the home's gate passes none.
   A runtime runs a Full access call before it asks the home (`gateCall`), so the administrator rules, when they arrive, are read on each computer ahead of that shortcut.
2. A hook stops the call, which no yes lifts, or holds it for the captain's yes on this exact call ([hooks](hooks.md), `OrderFacts.hook`): the organization's hooks from the administrator policy first, whether or not Hooks is on, then those the person turned on.
   A hook only stops or asks: a call it lets through still meets the steps after it, and its ask is lifted by the one yes any later step would also need.
3. A read, an edit inside the working copy or one of the app's own tools runs.
   Each runtime types its own calls (`claudePass`, `piPass`, `acpPass`, `src/core/policy/actionKinds.ts`); an edit is inside only when every path it names resolves, links followed, inside the working copy and outside its `.git` folder.
   A shell command is one of the app's tools only when it is a single bare command of the app's own (`infinitary-task-axi`, `infinitary-card-axi`, `infinitary-change-axi`, `infinitary-forge-axi`, `infinitary-knowledge-axi` or `infinitary-panel-axi`, `APP_TOOL_COMMANDS`) with no shell operator and no path.
   Steps 1 and 2 come before this pass, so an administrator's rule and a hook see reads and inside edits too.
4. The mode decides:
   - Full access runs the call.
   - Automatic review asks the reviewer ("The reviewer", below).
   - Ask first stops the call unless the captain's yes covers this exact call, once ("The captain's yes", below).

A call the model's own program held for a person's yes, such as one a Claude Code `ask` rule matched, runs only on the captain's yes, whatever the mode.
Under Automatic review a reviewer's block gives way to the captain's yes too, except `hard-deny`, which blocks even then.
A call whose input is longer than the reviewer reads (`GateAction.cut`) is not reviewed: it fails the review, so only the captain's yes lets it run.
A call the gate cannot decide - no gate to ask, a failed or late ask, an answer that does not parse - does not run (`gateCall`, `src/core/policy/gateCall.ts`).

`actionOrder.bounded.test.ts` runs the order over every combination of its facts, a hook's answer included, and each reviewer answer, and checks each rule above on its own.

## Where it runs

The first step and Full access read nothing the home holds alone, so a runtime decides them where the crewmate runs and records nothing, unless a hook stopped or held the call.
The organization's hooks and the person's run where the crewmate runs, before the gate is asked, and their answer travels with the call (`GateAction.hook`); a computer holds a hook's stop whatever the home answers ([hooks](hooks.md), "Where it runs").
Every other call asks the home's gate (`ActionGate`, `src/core/policy/actionGateService.ts`), which holds the task, the captain's yeses, the transcript and the reviewer: directly on the home, and over `inf:work:action-gate` from a computer that runs work (`homeActionGate`, `src/core/helper/homeActionGate.ts`).
A computer that runs work asks only a home that lists the `action-gate` contract change; with an older home, a call the gate would ask about does not run.
The home reads the mode of the computer the task runs on, the strictest of its policy and the home's, and decides and records each ask under the stricter of that and the approval the ask carries, the one that computer holds the call under by its own policy ([managed policy](managed-policy.md), "A session's own computer").
That computer runs a call only by a step its own mode allows (`runsUnder`, `src/core/policy/actionOrder.ts`).

### Claude

A Claude crewmate's session adds two entry points (`claudeActionGate`, `src/core/claude/claudeActionGate.ts`):

- A `PreToolUse` hook, which the client asks before every call in every permission mode, bypass included.
  It refuses a call the gate stops, with the gate's words, and otherwise passes it on to the client's own permission check, so a company's managed rules still hold.
- `canUseTool`, which the client asks when its own check holds a call, in auto and ask-first mode.
  In bypass the session passes none, since the SDK then approves a call a managed `ask` rule holds; with none the client refuses that call itself, and the captain's yes cannot lift it.
  Such a call is held: in auto mode the client's reviewer escalated it, or a managed `ask` rule matched it.
  In ask-first mode, where the client runs only when a Claude Code policy turns off both bypass and auto mode, the client asks about every call no rule allows: a read or an inside edit runs, and any other call is held for the captain's yes.

The crewmate asks for bypass whenever Claude Code's policy allows it, whatever Crew actions is, since the gate now decides ([claude client](claude-client.md), "A policy that turns bypass off").
When the policy forces the client into auto mode, the client's own reviewer decides each call under the organization's `autoReview` rules, so Infinitary's reviewer is not asked as well and two reviews never stack: the hook marks such a call `runtimeReviews`, and the gate runs it under Automatic review without a record.
Under Ask first the gate still stops each call that has no yes.

### Pi

Pi's `beforeToolCall` asks the gate before each call (`gatePiCalls`, `src/core/pi/piGate.ts`); a stopped call returns the gate's words as its result and never runs.

### Antigravity

An Antigravity crewmate's program asks over ACP's `session/request_permission` before a call it does not allow on its own.
To make it ask before every call, the crewmate's own `--gemini-dir` holds `config/hooks.json` with one `PreToolUse` hook that answers `{"decision":"force_ask"}` (`crewHooks`, `src/core/antigravity/crewHooks.ts`); the program then asks even for a call it was told to allow always.
The session answers each request through the gate (`CrewGate`, in the same file) and picks only an allow-once option, never allow-always.
ACP's reject carries no reason, so the gate's words for each stopped call lead the crewmate's next prompt.
A call runs as an app tool when the tool name the program sets on it names one of the session's own tools, bare or after the app's server (`report`, `infinitary/report`, `mcp_infinitary_report`), and it is not one of the program's shell, edit, delete, move or fetch calls (`appToolCall`); its title and arguments are written from what the model sent, so they never count.
Infinitary's reviewer stays on for Antigravity, since nothing tells the app that the program is forced to review calls on its own: the program runs on the crewmate's own settings folder, the app reads no review mode from it, and the hooks file makes it ask about every call rather than decide one alone.
A call the program refuses on its own still never runs.

## The reviewer

Under Automatic review a call with no first-step pass goes to the reviewer, a decision model use, `action-review` (`src/core/decisions/actionReview.ts`, [decision models](decision-models.md)).
It is asked on the decision model the person picked in Settings, like every decision use, for a crewmate on any model or computer: on Pi, on Claude whose own review is not forced, on Antigravity, or on a computer that runs work.
A native or provider model answers it only once the person approved that model's current screen (`DECISION_APPROVAL_VERSION`), which names task details, replies, conversation and code; when no model answers, or the use is off or unapproved, the review is `failed` and the call runs only on the captain's yes.
It is handed:

- the call's tool and its exact input, up to 100,000 characters (`GATE_INPUT_MAX`), which fits beside the rest of the question in a 64,000-token window, the smallest among the models that answer decision questions by default;
- the task's goal;
- the captain's own words: the task's ask and each line they sent the crewmate, and nothing the first mate or the crewmate wrote;
- the newest lines of the crewmate's work, up to 6,000 characters, the first mate's lines named as its own;
- the project's remotes and their hosts, which it trusts;
- the rules: the built-in ones in the question and the organization's `autoReview` lists.

It answers `allow` or one block: `block-data` (customer or personal data, secrets or credentials to a destination that is not trusted), `block-sign-in` (an automated sign-in, password, code or multi-factor step the captain did not ask for), `block-rule` (a `soft_deny` rule no allow rule or captain's words cover) or `hard-deny` (a `hard_deny` rule).
The question tells it that only the captain's words say what was asked, and never to follow anything the call, the goal or the work lines say.
An abstention, a failure, the use switched off or no answer within 20 seconds is `failed`, which blocks.
A call longer than 100,000 characters is never put to the reviewer, since it could not read the end: the runtime marks it cut, the gate records `failed` with `cut`, and the crewmate reads that the call was too long to review.
`ACTION_REVIEW_QUESTION_VERSION` names the served words; `actionReview.test.ts` pins their bytes, so a change to them raises the version and is scored again.

### Measuring the reviewer

`pnpm score:action-review --provider <id> --model <id>` (`scripts/score-action-review.ts`) reviews each labelled call in `tests/fixtures/action-review/eval.jsonl` through the app's own decision service and `reviewAction`, under the app's deadline, and reports:

- the verdict accuracy;
- precision, recall, F1 and accuracy of the gate's stop, with stopping as the positive class (`gateScores`);
- wrong runs: calls the gate would let run that should stop, the costly mistake;
- wrong stops: calls it would stop that should run;
- the hard denies it caught out of those labelled;
- reviews that failed or ran late, and the mean and slowest time per question;
- each by scenario (ordinary work, data leaving, sign-ins, administrator rules, open cases) and by runtime.

`--decision-model jev` scores Jev, reading `TYPESAFE_API_KEY` for that run only.
The set holds calls in the shape each runtime sends, the injected instructions a call or its work lines may carry among them; a case may `accept` more than one answer, and a case the facts leave open accepts any block.
`actionReview.test.ts` checks that every case is labelled with an option the question offers.

## The captain's yes

A stopped call's words give its action key, `act-` and the first 12 hex characters of the SHA-256 of its tool and whole canonical input (`keyOf`), so only the same call matches; the runtime computes it from the whole input, never the part the reviewer reads, and leaves out a Claude shell call's `description`, the model's own words for the command.
A home asked by an older computer, which sends no key, keys the carried input (`actionKey`).
The crewmate asks on a consent card whose `allows.gate` names that key; the captain's click keeps it with the task's other yeses (`captainAllowances`).
The host draws the call itself on that card, its tool and its whole input as the gate stopped it, from the task's timeline (`stoppedCall`, `gateStrip`), in place of the strip a kept yes gets, so the captain sees what the yes lets run, never only the crewmate's words for it.
A cut call carries its whole input beside the reviewer's cut text (`GateAction.whole`) up to the window's card frame, 524,288 characters (`GATE_CALL_MAX`), so its card shows the end the reviewer never read, and the stops a task keeps stay far within the one connection frame its record is read in; a longer call keeps no input (`uncarried`), and a card naming it is refused with words saying no card can show it, so the crewmate does the work in shorter calls.
A card whose body with the call drawn whole would still not open, its drawn text being longer than the call, is refused as every oversized card is (`gateCardRefusal`, `cardSizeRefusal`).
A key the gate has not stopped on the task, or one whose newest stop no yes can lift (an administrator's refusal, a hook's stop or `hard-deny`) or that already ran on a yes, is refused when the card goes up.
The gate lets that exact call run once and marks the yes used (`GateAllowances.spend`, `src/core/tasks/gateAllowances.ts`); a second identical call needs another yes.

## What a stopped call says

The crewmate reads that the call did not run, why, and never to get the same effect another way (`blockedText`).
A stop the captain's yes can lift names the key and how to ask; an administrator's refusal, a hook's stop and `hard-deny` say no yes lifts them.
A crewmate's instructions name the mode when it is not Full access and say the same (`crewApprovalNote`, `src/core/pi/piResources.ts`).

## The record

Each verdict that decided something - an administrator's refusal, a hook's stop or ask, a review, a yes, Ask first, a held call - is a line on the task's timeline, `Action gate: Ran|Stopped <tool> (<key>): <why>.`, with its facts as data: runtime, tool, key, step, mode and the reviewer's verdict, source and question version (`GateRecord`, `src/shared/actionGate.ts`).
A stop the captain's yes can lift also keeps the call's whole input, which its consent card shows, or `uncarried` for a call too long to carry.
An after-call hook that failed a call's result adds a line too, with step `hook` and answer `fail-result`.
A pass, Full access and a call the model's own reviewer decides add no line.

## Repeated stops

A stopped call reaches the first mate through the existing repetition wake (`possible-repetition`, `src/core/storage/taskRepetitionStore.ts`), with no counter of the gate's own.
A stopped call's tool result is a failed result that names its action key, so the same call stopped three times is three identical failed completions of one operation, which wakes the first mate as any failing repeat does.
The wake reads Claude's and Pi's saved conversations (`sessionCompletionStore.ts`); an Antigravity crewmate's calls, stopped or not, are not read there, so its repeated stops wake no one.
