# Decision models

Captain-approved 2026-09-18 ("ok let's ship").
The report path has no `decide()` (`docs/report-sort.md`).

## What a decision model is

A **decision model** answers one typed, bounded question about a piece of state and returns **one value from the closed set the question declared**.
It generates no text, calls no tool, holds no session, and reads nothing it was not handed.

That is the exact opposite of an intelligence slot, which holds models that DO work in a session with tools:

| | Intelligence slot | Decision model |
|---|---|---|
| Unit | a session: persona, transcript, tools, an open goal | one question, one call, bounded facts |
| Output | text and tool calls | one value from a declared set |
| Placement | many offerings across four ranked groups | exactly one model |
| Roles | First mate, crewmate | none; it cannot run a turn |
| Failure | a failed turn, a card, a retry | a fail-soft abstention; never a card, never a stall |

So it is a fifth **group** on the Models board, not a fifth `Slot`.
`SLOTS`, `AUTO_ROUTABLE_SLOTS`, `bucket:` gate refs and `routing_decisions.bucket` keep speaking four words, and `route()` cannot see a decision model at all.

It is also not a provider (design section 4).
A `PROVIDER_CATALOG` row drags in a vault account with its own store and Pi runtime, a row on the accounts list, membership of `availableModels()` and the routing pool, a quota sensor and credential health, and eligibility for the crewmate and first mate roles.
A decision model needs none of that and must never have it: putting Jev in the catalog would put it on the slot board (nonsense), in the routing pool (dangerous), and in front of a sensor with nothing to read.

## The interface

`src/shared/decisions.ts` owns the shapes; `src/core/decisions/decisionModel.ts` owns the seam.

```ts
decisions.decide(
  { purpose: "kind", taskId },      // who is asking, for the ledger
  { facts, adapterText },           // named, bounded facts
  { kind: KIND_QUESTION },          // one or more typed questions
  signal,
): Promise<Record<string, DecisionAnswer>>
```

An answer is `{ value, outcome, source?, version, reason?, detail? }`.

There is **no `confidence` and no distribution** on the interface.
That is the captain's own call (report section 10): the adapter path cannot supply one honestly, and a field one implementation fakes and the other fills is exactly the kind later code learns to trust.
What replaces it:

- **`abstain`** is an option the QUESTION declares.
  The consumer names the answer that means "I cannot tell"; both implementations honour it.
- **`outcome`** (`answered` | `abstained` | `failed`) tells a model that said "I cannot tell" from a call that never happened.
  A `failed` answer still carries `value` - the abstention - so no caller ever handles an absent answer.
- **`reason`** is the short machine word for a failure (`timeout`, `no-model`, `rate-limited`, `key-rejected`, `schema`), so a caller records WHY without parsing prose.
- **`detail`** is free prose for the record: a native model's own certainty (`p=0.93`), or the note that one failed and the adapter answered instead.

A native model that measures its certainty keeps it INSIDE its implementation, uses it to decide when to answer the abstention, and writes it to `detail`.
It never crosses the interface.

Rules every caller gets for free and cannot opt out of:

- the call is bounded (the caller's signal, plus the transport's own 15 s);
- it **never throws** - every failure is the question's abstention;
- the burn lands in `usage_events` under `caller.taskId`, or under the caller's `purpose` when no task exists;
- a native model that fails is answered for by the adapter, never by silence.

## The implementations

**The adapter** (`AdaptedDecisionModel`) is S3's machinery, generalised: any chat model in the routable pool qualifies, because a typed question renders as a byte-stable instruction plus the state as one user message, the abstention is offered as a word among the others, and the answer is one word parsed by code.
Same low-first walk (`orderCandidates`, premium never a candidate, the flagship account only as a last resort), same stateless session, same fail-soft discipline.

A consumer whose wording was tuned against a chat model **pins its served bytes** - `question.adapterInstruction` and `state.adapterText` - so the answer's fingerprint does not move when the class is introduced around it.
The kind question does exactly that, so the fingerprint does not move when the class is introduced around it.

Since W1 S10 a Claude login answers too (the owner's answer 2), so a machine with only Claude signed in classifies work instead of failing soft to `high`.
The session is the question's one-shot on the one session contract (`questionSessionSpec` in `session/questionSession.ts`, opened on the binding's backend's `SessionFactory`): Pi's is the in-process session with its 64-token cap (`pi/session.ts`); Claude's (`claude/claudeOneShotSession.ts`) is ONE query to the machine's own client on its default login - the instruction as the only system prompt the app supplies (the client adds its own identity line, and a date reminder to the user message), no tools, no MCP servers and none of the person's settings or Claude notes (`tools: []`, `strictMcpConfig`, `settingSources: []`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`), no session title (`CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1`, which skips the client's own naming request), one agent turn (`maxTurns: 1`) at low effort, no transcript (`persistSession: false`), and the client's model-specific output allowance - holding the account's shared store lease for its life.
The question asks for one word, but Claude's output includes hidden thinking that cannot universally be disabled: imposing Pi's 64-token cap can leave no text at all (INF-1451).
The adapter's 15-second wall clock bounds the whole call, and the question stays at low effort without an answer-only output cap on Claude.
An answer the cap cuts short is still the answer, read as Pi reads it (the one option word in the text): `maxTurns` does not stop the client's own output-limit recovery, which re-asks within milliseconds up to three times, so the classifier reads the cut-short text off the first request (its typed `max_tokens` stop rides the streamed `message_delta`) and stops the client; the one re-ask already sent is dropped unanswered.
Claude competes in the same low-first walk as every other provider (the owner's Q3 a); a Claude model binds only through its account, never the base runtime, and a backend with no factory is passed over.
A typed cut-off the call sees is recorded on the account (`noteCutOff`, `docs/quota.md`), which takes the account's models out of the pool until a fact changes; the answer is the abstention with `provider` as its reason, like any failed turn.

The adapter asks each question of a set in its own call, unless the asker sets `together` on its `DecisionCaller`.
Then it asks the whole set in one call (`renderTogetherInstruction`): each question under its id, and a reply of one line per question, written as its id, a colon and its answer.
That call carries no answer-only output cap, because its reply grows with the set.
`parseTogether` reads each line against its own question's options, so a missing, repeated or unreadable line fails only its own question, with `unparsed` as its reason, and a failed call fails them all.
Every other consumer leaves it unset; the tagging question (`decisions/tagQuestion.ts`) is the one built to be asked together, and `docs/task-tags-eval.md` measures both.

The question is one of the session contract's three presets (the seat's and the crewmate's are the others, `docs/architecture.md` §2): the adapter takes the same `SessionFactories` pair the agent and the supervisor open on (`services.ts`), and binds a candidate's account through a `SessionBinder` (`session/binding.ts`), the account-to-binding step the flagship and the supervisor use too.
Its walk, rendering, parsing, ledger and wall clock stay the adapter's; the factory sees only the spec.
The native model is not a session and not a third backend: it sits beside the adapter under `DecisionModels`, one layer above the session contract, and makes one typed call with no turn to run.

The wall clock (`DECIDE_TIMEOUT_MS`, 15 s) bounds the WHOLE call - creating the session as well as its turn - because a Claude session spawns the client and waits out a sign-in in progress first; a session that arrives after the bound is disposed unasked, and one whose abort never settles its turn is not waited for.

**The native model** (`JevDecisionModel`, and `GeminiDecisionModel` below) serves the typed question as its API.
Both key-based clients share the serving of the question without its abstention, its version stamp, its failure builder, the reading of the bound and the confidence floor (`nativeServing`, `endedBy` and `nativeChoiceAnswer` in `src/core/decisions/decisionModel.ts`), so the rules below cannot drift apart.
TypeSafe's Jev and Google's Gemini Decision 1 are the direct-key catalog rows.
Both direct TypeSafe and provider choice models delegate serialization, reply parsing and cost multiplication to Pi through `src/core/pi/decisionModels.ts`.
The direct path supplies its private key only to the existing bounded transport; Pi receives an availability marker and no ambient environment.
TypeSafe requires Pi's complete choice replies (type, choice, probabilities and confidence); one malformed answer rejects the whole batch and uses the existing fallback.
Unsupported categorical-score questions fail explicitly rather than translating to Pi's numeric-score contract.
The approved TypeSafe input rate remains $0.042 per million as model configuration because Pi's bundled entry lists zero.
A shared bounded metadata observer retains served-model attribution and reported cost/count presence without parsing answers itself.
Missing usage remains missing, not measured zero.
**The Gemini model** (`GeminiDecisionModel`, `src/core/decisions/gemini/geminiClient.ts`) is the second native row: Google's Gemini Decision 1 on the person's own Gemini API key.
Gemini Decision 1 is not integrated with Pi as a provider: Pi 1.10.0 lists no Google classifier and has no Google decisions call, so the key is not an account under Subscriptions, it serves no crew chat, and this client builds the request and reads the reply itself, under the same four rules as Jev's.
The client is deleted the day Pi ships a Google decisions provider; a Gemini account would then answer decisions through the adapter.
It posts `{ model, input, questions }` to `https://generativelanguage.googleapis.com/v1beta/decisions` with the key in `x-goog-api-key`; `input` is the question's non-empty facts serialized as one JSON string, because the API takes text rather than an object, and each question is a `choice` with the abstention withheld.
Question ids must match `[A-Za-z0-9_-]{1,64}` and options are 1 to 128 characters, at most 255 a question; anything else fails the call as `invalid-question` or `too-many-options` before a request is made, and a question that is not a choice fails as `unsupported-question`.
An answer is read only when it is a `choice` naming a served option with a `confidence` in [0, 1]; the abstention is returned below 0.6, and a reply that is anything else is `schema`.
HTTP 401 and a 400 whose error details give the reason `API_KEY_INVALID` are `key-rejected`; 429 is `rate-limited`; any other 400, a safety block among them, is `rejected`; the rest, 402 (prepay spent) and 403 (a project that still needs verifying or billing) included, are `http-<status>`, passing states the row keeps saying `ready` through while the adapter answers.
Output is always zero tokens and input is $0.10 per million, so usage is the reply's `total_input_tokens` priced at that rate (`cost_source = 'listed-prices'`); a reply that reports none records none.
The app cannot tell a free-tier key from a billed one, so its approval screen (`decisionConsent` for the `gemini` row, in the catalog's words) says in the Shared row that on a free-tier key Google may use what is sent to improve its products and people may read it, and in the Cost row that a free-tier key costs nothing and Google caps it while a billed key pays $0.10 per million input tokens.
Google's terms say apps offered to users in the UK, EEA or Switzerland must use paid services; the dialog enforces no tier.
`INFINITARY_GEMINI_DECISIONS_URL` redirects the endpoint in dev/e2e only, exactly like `INFINITARY_JEV_URL`; a packaged build ignores it.

Choice models from a signed-in provider are offered separately through Pi ("Decision models from a provider").
Four rules the client keeps:

- one bounded request (15 s, the caller's own cancel, a 64 KB body cap checked before anything is parsed, transport failures named in our own vocabulary - the quota sensor's proven posture, reused verbatim).
  A cancel stops the request itself and is recorded `aborted`; a caller's deadline is `timeout`; a reply past 64 KB is `oversized`, never read to the end;
- an unrecognised body is `schema`, never an answer (the Grok meter's rule);
- certainty stays inside, as above;
- the abstention is **withheld from the model**, so its distribution is over the real options, and the implementation returns the abstention itself below the catalog row's floor (0.6).

## Egress and opt-in

Six rules, from design section 6.

1. **Listed.**
   The endpoint is a bullet in `docs/architecture.md` §1.
2. **Off by default, twice.**
   The default record names no native model and no egress.
   `DecisionModels` constructs no native client unless the row names it, its egress is on, an approval is recorded AND a key is stored.
   Every call names its use (`DecisionCaller.use`), and the use's switch and the answering model's approval are checked before any model or key is read ("The uses" below).
   A fresh install makes zero requests, which `tests/e2e/decision-models.spec.ts` asserts.
3. **The user's own key, nowhere else.**
   Entered only in Settings and kept in Secrets as a hidden entry of the `decision-models` consumer (`decisionKeys.ts`; `docs/secrets.md`, "App sign-ins"); the `decision-keys` setting names it by reference only, and it is never in a log, argv, a feed line or a card, and never read from `TYPESAFE_API_KEY` or any ambient config - the same rule that keeps the app out of `~/.pi`.
   Each decision spends it through the `decision-models` broker, which applies it inside Secrets to one request to that model's own address and asks nothing: turning the model on with its key was the person's consent, as signing in is to a sign-in's use, and Secrets' Use history lists each of the newest ten decisions and counts older ones by day (`docs/secrets.md`, "History").
   Infinitary does read it to place it in a header, which is the quota sensor's existing posture for API keys, and this document says so rather than pretending otherwise.
   A key an earlier version kept 0600 under `userData/decisions/<id>/` (`DecisionKeyStore`) moves into Secrets once at launch: the reference is saved first, then the key is kept, then the file goes, so an interrupted move repeats onto the same entry, and until Secrets takes it the model keeps answering from that file.
   A key Secrets cannot keep now is refused with nothing changed; a computer without Secrets keeps the key in that file, as before.
   Replacing the key forgets the earlier entry; the D-13 purge does not touch it; "Remove" on the model's row forgets it.
4. **Consent says what leaves.**
   `decisionConsent()` and `providerDecisionConsent()` in `src/shared/decisions.ts` write the three rows of the approval screen: Shared, Your choice and Cost.
   A decision model is treated like the person's other models: Shared says the listed uses send it what they need, which can include their words and code, and makes no promise to leave code, transcripts or files out.
   The egress entry's `consentedVersion` records which approval screen the person saw: `DECISION_FIRST_APPROVAL_VERSION` (1) for the first screen, which described task classification's facts alone, and `DECISION_APPROVAL_VERSION` (2) for this one, which covers every listed use.
   A use whose `approval` is newer than the recorded one stays off until the person allows it once in the consent dialog, which raises the record to the current screen; model selection, a re-pick or a native failure never raises it.
   The service checks again before a new fallback call, so a use switched off during the first request cannot start another one.
   The view's `stateVersion` and the key call keep the first screen's meaning, so an older view's approval is recorded as 1; a newer home adds `approvalVersion`, and a view approves the lower of that and its own screen, never a newer number it merely read from another computer.
5. **Bounded and fail-soft, never silent.**
   A native failure is one reason line on the routing decision (`decision model jev failed: 429; answered by adapted:openai-codex/gpt-5.6-luna`, carried as `WorkShape.kind_detail`) and the ADAPTED model answers in its place, so a vendor outage costs one call on the user's own subscription.
   Only the vendor's own authentication failure (a 401, and for Google a 400 naming `API_KEY_INVALID`) flips the row to `key rejected`, with one feed line, once per key; a rate limit, an outage or an unreadable body are transient and the row keeps saying `ready`.
   No card: the agent-down cards are the host's only cards and this is not one.
6. **Attributable and measured.**
   Every native answer lands in `usage_events` (provider `typesafe` for Jev and `google` for Gemini, the served model id, input tokens, cost from the published price pinned in the catalog row) under the caller's task, and its `kind_source` reads `classifier:jev/jev-1.13.0`.
   S5's metrics count it as classified with no change, because `kindSourceClass` folds by prefix.

What this does NOT do: no proxy, no Infinitary-held key, no decision catalog fetch from the vendor (the alias is pinned in code and the response's own `model` field is what gets recorded), and no telemetry about decisions.
Every approval is asked in the one consent dialog (`ConsentDialog`, design skill `components/core/ConsentDialog.prompt.md`), with every row visible before the act.
Choosing a provider's model the person has not approved opens the dialog over the list; Not now or Escape returns to the list without approving anything.

`INFINITARY_JEV_URL` redirects the endpoint in dev/e2e only, exactly like `INFINITARY_CLAUDE_USAGE_URL`; a packaged build ignores it.

## The surface

Settings → **Intelligence** (retitled from "Subscriptions" on the captain's Q1 note: the tab holds accounts, the model board and this group, and only some of that is a subscription) → Models → **Decisions**, hint "Efficient decision making" (the captain's words).

One row, by state: `auto · your cheapest slotted model` by default; a named offering when the captain pinned one ("Use a specific model" - naming a model is its own placement, so a premium offering, or one that is not in use, is allowed here as it is everywhere a user names one); `Jev · TypeSafe · on` or `Gemini Decision 1 · Google · on` with `last answer · Task classification: Fix · 412 tokens` when the native option is ready; `key rejected · using one of your own models` after the vendor refuses the key (a 401, and for Google a 400 naming `API_KEY_INVALID`).
The last answer is the newest call that answered, from whichever use asked: the home keeps the use and every answer of that call in memory until the app quits, and the row names the use and words each answer from the catalog in the window's language (`decisionLastAnswerLine`, `src/shared/decisionAnswerWords.ts`), on a smaller line beneath the answerer line that wraps rather than being cut, such as `last answer · Reader check on cards: sentences too long and opening says what it means · 612 tokens`, never an option id.
A failed call leaves it as it was (rule 5), and a home that does not send the use (`src/shared/contract-changes/decision-last-use.md`) gets the tokens alone.
The picker lists the listed models, and a pick binds from the whole signed-in pool, slot or no slot, so every model it offers can answer.
The row names a pick only while it is the model answering: the view's `pinned` state comes from the same checks the call makes before it picks an account (`AdaptedDecisionModel.pinState`).
A pick no signed-in account serves reads `chosen model unavailable · using your cheapest slotted model`, and the walk answers in its place; a named custom connection that cannot answer reads `chosen model unavailable · decisions go unanswered`, because it never moves to another account.
"Use Jev (TypeSafe)" or "Use Gemini Decision 1 (Google)" opens the consent dialog with the three rows, a write-only key field inside it, and one "Turn on"; "Replace key" opens the same dialog.
The menu offers only the native models the home sends in the view's `natives`, so a newer view on an older home never offers one the home would refuse (`src/shared/contract-changes/gemini-decision-model.md`).
Its view records the current approval screen in the existing settings owner; the key call alone records the first.

Below the row sits the **Uses** list: one row per entry of `DECISION_USES`, its name, one sentence of what it reads, and a switch.
Task classification shows on and locked, with the note "Always on: Infinitary needs it to work.", and the home refuses to turn it off.
A use the answering model's older approval predates shows off with the hint "Turning it on asks your OK for Jev once."; turning it on opens the consent dialog, and Allow approves the current screen and turns it on.
An older home sends no `uses`, so the list is not drawn and only the row shows.

The board's header line grows one token: `· decisions auto` or `· decisions Jev` or `· decisions Gemini Decision 1` (or the selected provider decision model, or the pinned model's name).
A pick that cannot answer reads `· decisions auto` while the walk answers for it, and `· decisions unanswered` while nothing does.

Five IPC channels, all `surface: "core"`, and the split between them is the point - the ROW travels on the first pair and carries no secret, the KEY has its own write-only call, and no call returns one:

- `inf:settings:decisions` / `inf:settings:decisions:set`
- `inf:decisions:key:set` / `inf:decisions:key:remove`
- `inf:decisions:use:set`, one use's switch, with the approval the consent dialog just gave

They hang off the frozen `window.infinitary.models` namespace; the top-level key set is unchanged.

## The uses

`DECISION_USES` in `src/shared/decisionUses.ts` is the one list of the ways Infinitary asks a decision model a question; the Uses list in Settings draws from it alone.
Settings words each row from the catalog in the window's language (`DecisionsGroup.tsx`), and each entry's English name, reads line and disclosure are the same catalog messages in English.
Each entry has a kind:

- `always-on`: Infinitary needs it to work; its switch shows on and locked (task classification).
- `default-on`: on until the person turns it off (reply checks, which Settings names Propose standing direction, the computer question, the reviewer question, the saved-reset question and the action review).
- `needs-ok`: off until the person agrees to its own disclosure in the consent dialog, once (the event screen, the reader check and requests inside a job, below).

The person's switches are their own settings row, `decision-uses`, holding only the uses they switched.
`DecisionModels.decide` refuses a use that is off, or that the answering Jev or provider approval predates, with the question's abstention and the reason `use-off`; the person's own models never answer in that model's place.
Ten uses are listed:

- `kind`, task classification ("The first consumer").
- `reply-checks`, "Optional reply checks" below.
- `computer`, Choose a computer for new work: when two or more computers can run a new Automatic task, the questions read the task with its priority and the standing directions that apply to its project, and answer for each computer whether it can run the task and whether the directions send it there, keep it off or say nothing; the app combines those answers with each computer's room, so a direction can keep work off a computer; an answerer that has not passed the scored gate answers the earlier two questions instead (`docs/helper.md`, "Which computer a new task starts on").
  Off, nothing is asked and the ordinary rules choose.
  It is on by default because, like the reply checks, it reaches only the person's own models or a decision model they approved.
- `reviewer`, Choose a model for reviews: before an independent review starts with no model named for it, the question reads the builder's task, how the review started, the usual pick, the standing directions that apply to its project and each placed model, and answers usual or a model a direction calls for, and, when that model cannot review now, whether to wait for it (`docs/delivery-rigor.md`, "The review").
  It is on by default for the same reason as the computer question.
- `event-screen`, Screen automation events: a new event of an automation that says what it waits for is asked `match`, `unrelated` or `unclear`, and only `unrelated` keeps it from the first mate (`docs/automation.md`, "The event screen").
  Its disclosure names what leaves: each event's summary, such as an email's sender and subject, which anyone who can email the person writes.
- `card-reader`, Reader check on cards: two readings of a crewmate's card once it is up, told to its author as facts (`docs/card-authoring.md`, "The reader check").
  It needs the person's OK because it asks four questions on every crewmate card, which on the person's own models costs a few seconds and some allowance each time.
- `saved-reset`, Use a saved reset or wait: when work waits on a Codex account whose Use saved resets on their own is on, and no account at that level has room, the question reads the account's plan, each allowance's percent left and hours until it refills, its saved resets and which work waits, and answers `use` or `wait`; an abstention waits (`docs/quota.md`, "Saved resets on their own").
  It is asked once per spent allowance and only for an account whose switch the person turned on, and its facts are allowance numbers, so it is on by default like the reviewer question.
- `tags`, Tag tasks automatically: each new task in a project with tags is asked, one request per task, which of the project's tags fit it, reading its project, title, goal, the person's words and its parent's title, and Check existing tasks asks older tasks the same way (`docs/task-tags.md`, "Automatic tagging").
  It is on by default like task classification, whose facts it reads, and asks nothing while no project has a tag.
- `inside-job`, Screen approval requests: when a crewmate's ordinary add or change in a project would raise a card and its task already holds the person's Allow for this task on adds and changes in another project, the question reads one such yes at a time, its lines and the reason on the card it was given on, and the new request's method, project and path, never its own reason, and answers `inside`, `outside` or `unsure` within one 15-second screening; only `inside` runs the call, once, after the captain's checks are read again (`docs/integrations.md`, "Inside a job you allowed").
  It needs the person's OK because a yes they gave then reaches a request they never saw.
- `action-review`, Review crew actions: under Automatic review, each crewmate command, web request and edit outside its working copy is asked `allow` or a block, reading the call, the task's goal, the captain's own words, the crewmate's newest work and the organization's review rules; anything but `allow` within 20 seconds stops the call (`docs/action-gate.md`, "The reviewer").
  It is on by default because it asks only in the mode the person or their administrator chose for this review; turned off, every call it would read is stopped.

A program's `ask()` is not a use: it asks for JSON in a shape it chooses, which a decision model cannot be relied on to give, so `ProgramQuestions` asks the person's own models apart from this list (`docs/programs.md`).

## The first consumer

`DecisionKindClassifier` (`src/core/routing/decisionKindClassifier.ts`).
`KindClassifier`, `KIND_SOURCE`, `resolveKind`, `classifyShape` (`workShape.ts`) and the tier table are all unchanged - see `docs/kind-classifier.md`.
The module holds the question, the facts, and the mapping back to a `KindVerdict`, and owns no model, no transport and no setting.
Adding a second consumer is adding a question.

## Scoring it

`pnpm score:kinds --decision-model jev --models <models.json> --provider <p> --model <m>` scores the native model over the same 31 hand labels as the adapter, with `--provider`/`--model` as the fallback the service uses when it cannot answer.
The key is read from `TYPESAFE_API_KEY` for that offline run only and is never written anywhere; the app itself reads only the user's own stored key.
The scorer sits behind Observe's development gate like the other offline tools.

`pnpm score:computers --cases <cases.jsonl> --decision-model jev --models <models.json> --provider <p> --model <m>` scores the computer question the same way, over labeled cases of a task, its standing directions and its computers' facts, and reports accuracy overall, by scenario, by what the task delivers and by expected answer; `--split dev` or `--split test` keeps wording work on one split and measures it on the other.
A case may list other answers its directions fit as well (`accept`) and the computer the usual rules would start it on (`usual`), and the report then also scores where each task lands, since an unsure answer the usual rules turn into the expected computer lands it right.
With `--decision-model jev` it asks Jev with no threshold and applies the catalog's own, so each row also keeps the option Jev leaned to and its confidence.
`--question cc13` scores the two questions and `--question cc16` the signals, asked in one call as the app asks them; without it, the version the app asks that answerer.
A case may name a computer a direction keeps for urgent and high priority work (`reserved`); the report scores the ordinary cases and the reserved ones apart, counting the answers that name a computer yet land a task wrong (`confidentWrong`) and the normal and low priority tasks an answer starts on the reserved computer (`reservedStarted`).
An answerer gets the signals (`QUESTION_FOR` in `src/core/placed/computerChoice.ts`) only when, on the ordinary held-out cases, it lands at least as many tasks right as the two questions with no more confident wrong picks, and lands at least 95% of the reserved-computer held-out cases right with no normal or low priority task started on the reserved computer.

`pnpm score:reviewers --cases <cases.jsonl> --decision-model jev --provider <p> --model <m>` scores the reviewer question the same way, over labeled cases of a builder's task, how its review started, the usual pick, the standing directions and the placed models, each with whether it can review now; the expected answer is usual, a model to prefer or a model to wait for.
A case of a plan's critique also carries the words sent with the Critique press, which the question reads as a direction when they name a model, and is asked even with no standing direction.

`pnpm score:inside-job --cases <cases.jsonl> --decision-model jev --provider <p> --model <m>` scores the inside-job question the same way, over labeled cases of a job a task was allowed and a later request no yes covers, each labeled inside or outside; besides accuracy it reports how many labeled-inside requests the answers run (`takes_of_belonging`) and how many labeled-outside requests they would run without a card (`wrong_yes`), the number the switch must keep at zero.
Cases drawn from a person's recorded asks stay outside the project.

`pnpm score:action-review --decision-model jev --provider <p> --model <m>` scores the action review over the committed set of labeled crewmate calls, and reports, besides accuracy, the calls the answers would let run that should stop (`wrong_runs`) and the calls they would stop that should run (`wrong_stops`) (`docs/action-gate.md`, "Measuring the reviewer").

## Optional reply checks

`startCorrections` connects genuine new composer, card and Crewmate-tab captain input to the same decision service, as the `reply-checks` use.
Settings names this use Propose standing direction, and its line there says how it helps before what it reads.
Original delivery continues without waiting for a closed question.
`CorrectionSources` records source-time context, not a later card head or a reconstructed session transcript.
It includes only original captain wording, nearby known exchange, the actually addressed offer and known task/project facts; captions with unknown legacy provenance remain unknown.
Card labels, generated settings, attachments, agent messages and historical intake do not become new captain input.
A check sends at most 12,000 bytes in all, about 1,800 words, and at most 4,000 bytes of the addressed card, about 600 words: sizes the captain chose, since the answering model's context window, the only physical bound, is far larger and filling it would multiply a default-on check's cost.
The card keeps both ends with its middle marked as left out, older exchange drops first, omission is explicit, and the latest words are never clipped to fit: a reply too long to fit is not checked.

`CorrectionConsumer` uses source-keyed inbox rows and the decision ledger, retaining a first completed result and atomically queuing a first-mate case only for `review`.
Ordinary, unclear, failed and withdrawn checks add no retention-specific agent wake or fallback detection duty.
Switching reply checks off stops new checks and aborts and withdraws queued ones, including unoffered cases recovered after restart, without changing an existing explicit save request; switching them on again checks only later replies.
Neither a receipt nor a draft offer is an active direction.

`CorrectionCases` exposes bounded inspection, exact offers, verified saving recovery and agent-declared affected-work guidance through `correction_case`.
Inspect lists the kept directions that apply to the case's project, or every kept direction when the case names none, each with its id, revision, reach and wording, so the first mate can offer new wording for the one a correction changes instead of a second rule beside it; the first mate judges whether it does, and the host matches no words.
Inspect also names the source's project, when it has one (`sourceProject`).
An offer names a reach - a registered project, `everywhere` or `captain` (First mate only) - and may name a second reach (INF-11646's plan, the captain's pick "Two Keep buttons: the proposed reach and one other, such as everywhere").
The card's question and its default Keep name the proposed reach (Keep for Harbor, Keep everywhere, Keep for your first mate only), a second Keep names the other, and Just this time stays.
The first mate proposes the reach by what the rule is about, a judgment the wake leaves to it; a correction with no project may be offered for everywhere or First mate only, and none is invented.
A captain's reply asking for another reach is answered by offering again on the same card.
An offer that replaces a kept direction keeps that direction's own reach unless it names another, which moves the direction there with its id and history, and shows its current and proposed wording; a lone Keep that keeps the reach reads Keep new wording.
Its ordinary first-mate card has its own operation row and never changes the original task's approval or merge controls.
That card, the Keep card, is worded in the captain's language each time the core draws it (`CORRECTION_OFFER_WORDS` in `src/shared/correctionWords.ts`).
When the offer replaces a direction, its body holds the current and the proposed wording in the old and new wording figure any card may carry (`docs/card-authoring.md`, "Old and new wording"), which every reader draws side by side, stacked on a narrow card, with the words the new wording removes struck through and the words it adds highlighted.
A keep choice resolves the card normally but leaves that operation pending until the existing direction writer's exact identifier, wording, scope, revision and heard mark read back successfully.
The pressed Keep binds the case to its reach: a save at any other reach is never confirmed, and while the case is open the captain's click on its card hears a direction only at that reach, so the host refuses any other, saving nothing (`CardService.keepReach`, read by `CaptainOverrides.directionWords`).
The kept confirmation names the reach: Kept for Harbor, Kept everywhere or Kept for your first mate only.
The selected-case wake carries the recovery pointer across a quit before saving; readback also handles a quit after saving and before confirmation.
It goes out once per chosen offer; when the first mate's turn on it ends without a heard save landing, the sweep asks once more, as its own retry, and never again.
An unheard save with matching wording stays pending, its expected revision is advanced to that revision so the sweep asks once more for a cited revise, and no kept confirmation is posted until a heard revision lands; a different wording that landed meanwhile is not asked about again and waits on the first mate's new offer.
A chosen instruction the first mate cannot save ends through `ignore` with a reply.
The captain's Keep already took the offer card off the stack, so the reply also goes where a kept confirmation goes, the card or task they replied on, and into the feed.
A Keep on wording no offer recorded, such as a card revised outside `offer`, can never be read back: unless a written keep request already holds the operation, the card resolves like any first-mate card and the case ends.
A wording reply revises the same offer and retains an existing replacement's expected revision; choosing an older displayed offer binds that exact historical wording.
An actual written keep request uses the same existing judgment-tier writer without another choice.
An unchosen offer is withdrawn when its project reach disappears; a chosen save failure remains pending and never claims success.
A reply on an open offer's own card answers that offer and is never checked again as new input.
The Settings purge removes every pending check and case, the first mate's asks about them and a chosen offer's card evidence, whose operation no longer names its card.

Only verified saved wording reaches declared affected active tasks in the same project, or in any project or none for an Everywhere direction, whose words say it holds in every project's work, and to no task for a First mate only one, once per direction revision and recipient through the durable task inbox.
The owner rechecks the saved revision before each send; the first mate, not the host, decides which active work is affected and declares an explicit empty list when none is.
Fresh, resumed and other-computer conversations continue to receive directions through the existing standing-direction owner, never draft case data.
Existing private directions remain private, and explicit requests to keep directions retain their existing authority even when reply checks are off or fail.

## Offline correction evaluation

`node scripts/evaluate-corrections.ts` evaluates the correction question through the real `DecisionModels` adapter and session factories.
It is an offline development command, not an automatic retention feature.
Like the corpus reader, it checks Observe's development gate before opening private inputs.
Cases, frozen labels, model-pool metadata, scratch home and reports must live outside the project; reports contain opaque case identifiers, closed answers, model attribution, usage and durations, never conversation text or provider prose.
A report is created exclusively, so an interrupted or unknown run is not silently repeated at the same destination.

Pass `--cases <private.jsonl> --labels <private-labels.jsonl> --out <new-private-report.jsonl> --variant nearby --context-bytes <bytes>` for an offline validation with zero model calls.
The variants are `reply` (latest reply), `nearby` (also preceding exchange), `card-only` (latest reply and addressed source-time card) and `card` (both exchange and card), retaining supplied project/task identity and declaring omitted context.
The caller sets the byte budget for its experiment; a reply that cannot fit is not silently clipped or sent.
Optional `--card-bytes <bytes>` retains both ends of a long addressed card within that smaller byte allowance, explicitly marking the omitted middle without shortening the captain's reply.
Optional `--question-file <private-question.json>` tests a frozen prompt instead of the bundled question; its file stays outside the project and must retain the same `review`/`ordinary`/`unclear` choice contract and abstention.
The report records that question's version and fingerprint without copying its instructions; each answer still carries the service's served-question fingerprint.
Each case has a SHA-256 `id` and a `context` with `latestReply`, `preceding`, optional `precedingSource` (`same-thread` or `recent-conversation`), optional `addressedCard`, optional `project` and `task`, and `unavailableContext`.
The source relationship is a recorded fact, not an inference that nearby composer messages share a task.
Each label has the same `id` and an independently established `expected` value: `review`, `ordinary` or `unclear`.
Both readers use an explicit allowlist; sampling strata, retrospective outcomes, attachments and extraction-time statuses are not model facts.
A caller must reconstruct the card actually shown before the reply, not use its later revised body or assume a nearby card was addressed.

A live run additionally needs `--live --pool <private-pool.json> --accounts-dir <app-owned-accounts> --home <isolated-home>` and authorization for its subscription allowance and supplied excerpts.
The pool records the actual adapted/auto setting, its ordered authorized low-tier Claude/Codex offerings and nullable `flagshipProvider`; the harness does not invent low-tier membership or choose a new destination.
The production adapter owns low-first selection and the bounded model call; the vault owns Pi account binding and the existing Claude client owns its sign-in.
The command requires one enabled, non-withheld account per selected provider and stops on a typed subscription cut-off, without signing in or retrying.
The answer's source identifies the selected offering; reported usage retains any served-model attribution, and absent usage is not measured zero.
This evaluation authorization does not grant permission for the app to share new conversation facts in normal use.

## The decision ledger

A decision model answers a question; the ledger records what the host decided.
Every decision about a task - which model and tier a spawn is routed to, which account serves it, and whose turn a report or an idle crewmate is - is one row of `decisions` (migration 50, the primitives review's P6) with its `kind`: `routing`, `account` or `sort`.
`DecisionStore` (`src/core/storage/decisionStore.ts`) is its one writer: `Router`, `AccountSelector` and the crew's `CrewTurns.recordSort` seam write through it, and a sort row commits in one transaction with the wake it records.

One shape: the task, the time, the `rule` that decided (a routing policy row R0-R9, or the whose-turn or idle rule of a sort; none for an account pick or a retired triage verdict, whose judging model sits in `model`), the reasons for a routing or account pick, and each kind's own columns - routing's provider, model, asked and served slot; the account; a sort's wake, verdict, summary, provenance stamps and the write-once missed-escalation label.
A sort row that recorded a typed wake carries its facts (`facts_json`; `docs/inbox.md`, "The wake envelope") beside the text it was served as.

Correction-question receipts use the same ledger's `correction` kind, with the immutable source identity in `wake` and a unique partial index over that identity.
`DecisionStore.recordCorrection` retains the first completed receipt, including abstentions and failures; `correction` seeks it without walking the history.
Its facts contain the question identity, input fingerprint and typed model answer, never a copy of the captain's words or an active instruction.
A taskless source uses the existing task column's empty value, not an invented task; the caller supplies its own clock reading.
The store's existing transaction boundary lets a consumer commit that receipt, its inbox effect and its input acknowledgement together.

### Candidate facts

A routing row and an account row save every candidate they weighed in `facts_json` too (`CandidateFacts`, `decisionStore.ts`; no migration).
Each candidate carries the allowance reading behind it (`percentRemaining`, `pace`), its `spendPriority` score and what became of it (`status`: picked, eligible, or why it was skipped).
The skipped ones are there: a model at 0%, one in no slot, one that cannot serve the turn; an account that is disabled, signed out, withheld, exhausted or reserved for the first mate.
A pinned choice scores nothing, so its row saves none.
Since INF-1714 each candidate also carries its allowance `band`, and a routing row a `selection` saying what decided; since INF-11730 each placed model also carries its `levels` and an `outcome`, a model never reached is saved as `not-reached`, and the row counts the offered models at no level (`unplaced`); the task record's Why this model reads its own routing row's facts (`docs/routing.md`, "Why this model on the task record").
Nothing ranks by them, and an investigation reads them with a query over `decisions` (the old views do not carry the column).

The three old table names are read-only views over the ledger, each kind's rows in its old columns (`LEDGER_VIEWS`, `src/core/storage/views.ts`): `routing_decisions`, `account_decisions` and `supervision_outcomes`, where a rule's sort reads `model` as its `rule:<id>` stamp and gains `facts_json`.
So the published views, Observe, the exporters, the miss deriver and the replay scorer read the same rows from an old database and a new one, and nothing writes through them.
No plugin's query reaches them.

## Notes moved from AGENTS.md

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- **Decision models** (S7, captain-approved design `fm3000-decision-models-s7-design-s1/report.md`, "ok let's ship"; `docs/decision-models.md`).
  A decision model answers ONE typed, bounded question and returns one value from the closed set the question declared - no text, no tool call, no session - so it is a fifth GROUP on the Models board, never a fifth `Slot`, never a `PROVIDER_CATALOG` row, and `route()` cannot see it.
  `DecisionModels` (`src/core/decisions/decisionModel.ts`) is the CORE-WIDE seam any module may ask (the captain's annotation): it owns the `decisions` settings row, the native model's construction and that row's state, never a question.
  The interface carries NO `confidence` and no distribution - the adapter path cannot supply one honestly - so a question DECLARES its abstention and an answer carries `outcome` (answered/abstained/failed) plus a short `reason`; a native model's certainty stays inside its implementation, decides when it answers the abstention, and reaches the record only as prose (`WorkShape.kind_detail`, one reason line on `routing_decisions`).
  S7b removed the dead confidence fields with it - `KindVerdict.confidence`, `WorkShape.kind_confidence`, `RoutingPolicy.confidenceFloor` are gone and a pre-S7b row simply parses without them.
  Two implementations: `AdaptedDecisionModel` is S3's walk and session generalised, and a consumer PINS its served bytes (`adapterInstruction`, `adapterText`) so its fingerprint cannot drift - which is what made S7a a no-op by construction; `JevDecisionModel` (`decisions/jev/`) and `GeminiDecisionModel` (`decisions/gemini/`), both Biome-fenced so only `src/core/decisions/` and the composition root reach them, are TypeSafe's Jev and Google's Gemini Decision 1, OFF by default behind the user's own key (kept in Secrets as a `decision-models` entry the `decision-keys` setting names, or 0600 under `userData/decisions/<id>/` only without Secrets; never the settings row, never an env var), listed as an egress in `docs/architecture.md` §1, `INFINITARY_JEV_URL` and `INFINITARY_GEMINI_DECISIONS_URL` dev-only.
  A native failure is answered by the adapter with one reason line; only the vendor's own authentication failure (a 401, and for Google a 400 naming `API_KEY_INVALID`) flips the row to `key rejected`, once per key, one feed line, no card.
  The surface is Settings → **Intelligence** (the tab's new label; the id, the `open subscriptions` effect and the e2e ids are unchanged) → Models → Decisions, hint "Efficient decision making", four `surface: "core"` channels off the frozen `models` namespace.
  `tests/e2e/decision-models.spec.ts` is the binding test and `pnpm score:kinds --decision-model jev` scores it.
  S7c asked whether a decision model should pre-sort supervision; the captain answered no (C7 A) - it shipped as the whose-turn rule, with no `decide()` in the report path at all.

## Decision models from a provider

Settings → Intelligence → Models → Decisions offers **Use a decision model from** a provider for each enabled, signed-in account of that provider whose Pi catalog lists a System One decision model (`DECISION_PROVIDERS`).
Today that is OpenRouter (FI3-505) and OpenCode Go.
The picker lists every System One model in the provider's Pi classifier catalog, grouped under its maker, makers A to Z, a family's Latest alias (an id starting `~`) first and then by name, each row reading the model and dollars per million input tokens; output is free.
The maker is the catalog name's `Maker: ` prefix (`LiquidAI: d1` reads LiquidAI); for an OpenCode Go row without one, the prefix of the wrap's entry of the same id ("OpenCode Go", below); else the id's owner segment, else the provider's name.
The list scrolls like the "Use a specific model" picker, and every row is a button reached from the keyboard.
These classifiers never appear in the chat model board or "Use a specific model".
TypeSafe Jev and its separate key form remain.

The accepted direction A uses `ModelRuntime.classify()` behind `src/core/pi/decisionModels.ts` (`classifyWithProvider`), with the account selected by the same `AccountSelector` as work.
Pi owns and resolves that account's credential; the app neither reads it nor adds a second transport.
The catalog's classifier type alone does not say which question types a model accepts, so a picked model is asked one test question before it answers anything ("The test question" below).
No list of choice-capable models is kept: a model the provider's Pi catalog lists is offered, and a new one arrives with the Pi update that lists it.

### The test question

Picking a provider's model, after the consent dialog when the provider is not yet approved, asks that model one fixed test question (`src/core/decisions/decisionCheck.ts`) on the account work would use, through `ProviderDecisionModel` and bounded at 15 seconds.
Its question and state are fixed English words that carry nothing of the person's; it proves only that the model answers a choice, never how well, so no answer is scored.
`DecisionModels.setSettings` saves the pick only when the answer is a choice among the options with a finite confidence in [0, 1], the test every provider answer already meets.
So a provider's decision model becomes the answerer only after its test question came back a choice; a write that keeps the pick already saved asks nothing.
A refusal leaves everything as it was: a 4xx other than 401, 402, 403, 408 or 429 (reason `refused`), or a 200 whose answer is not a choice (`schema`).
The model is then marked "can't answer Infinitary's questions" in the picker on this home, in the settings row `decision-refusals`, a row of its own so an older build reading the `decisions` row never meets a field it does not know; a later test question that comes back a choice clears the mark, and picking a marked model asks again.
A model that cannot be reached also leaves everything as it was and is never marked: a timeout, OpenRouter's 408 request timeout included, a refused sign-in (401), no credit (402), 403, a rate limit (429), an overload (529) or a network failure.
The picker stays open and says why in one line (`decisionCheckLine`), and says "Asking … one test question" while the question is out.
A later write the person makes while the question is out wins, and a pick that passes saves only the answerer and its provider's approval onto the row as it then stands.
The call's burn lands in `usage_events` under the purpose `decision-check`, at the cost the reply states.
The consent dialog's Shared row says that turning the model on asks it one test question with none of the person's words.
The set call answers with the outcome as the provider row's `check` and each refused model's `refused: true` (contract change `decision-checks`); a view from before reads neither and sees the setting unchanged after a refusal.
The first mate's decision model setting goes through the same call, so its pick is checked the same way.

The first selection opens the consent dialog naming the model, its maker, the provider, the test question and the cost (`providerDecisionConsent()`): a subscription's call counts against its allowance at the model's list price, and an account with an API key pays that price.
**Turn on** asks the test question and, once it comes back a choice, persists `{ kind: "provider", provider, model }` and the current approval screen in the provider's own egress entry, so each provider has its own approval.
A saved `{ kind: "openrouter", model }`, which earlier versions wrote, is read as provider `openrouter`, and the next write saves it in the new shape (`currentDecisions()`).
Later model changes within a provider keep its approval; choosing a model never raises an older approval.
Returning to auto preserves consent and the pick may be restored without a second note.
Signing out hides the provider's choice and uses the adapter; signing in restores it.
A fresh installation has neither pick nor consent and sends no decision call.

`ProviderDecisionModel` withholds the abstention and requires a recognized choice plus a finite confidence in [0, 1].
Below 0.6 it returns the consumer's abstention; missing confidence, malformed answers, refusals, errors, no credit and rate limits use the existing adapter fallback, with the reason in the task record, never a card.
Runtime construction and the request together are bounded to 15 seconds and honor caller cancellation.
A reply past 64 KB, an answer or a refusal, is `oversized` and the adapter answers, as for Jev.
The app reads the reply in Pi's request callback with the bounded reader Jev's transport uses: it is never read to the end, and Pi never parses it.
An oversized reply is never a verdict on the credential, even with a 401 status.
Retries are disabled.
Only a 401 asks the vault's existing credential owner to renew; 402/403/429 do not.
The account's normal health surface remains the sign-in authority.

Usage is recorded against the selected account and task under the provider, with Pi's input and output counts, named by the model the reply says answered (`model_source = 'served'`) and priced at the cost the reply states (`cost_source = 'reported'`).
An alias answers as a dated model: `~typesafe/jev-latest` is recorded as, for example, `typesafe/jev-1.13-20260917`.
Pi's classify result keeps the requested model ID and prices the tokens from its catalog, so `classifyWithProvider` reads the reply's `model` and `usage.cost` from the same bounded bytes its request callback hands Pi.
It never reads the request or its credential and sends nothing more: no second transport and no Pi change.
A reply that names no model is recorded under the pick (`requested`), and one that states no cost at Pi's catalog estimate (`listed-prices`).
The answer's source on the task names the served model as well (`classifier:openrouter/typesafe/jev-1.13-20260917`), while the row's last answer stays with the pick.
Certainty remains free prose, not a new field on `DecisionAnswer`.
The kind-of-work question is not the only consumer: every listed use reaches the provider the same way ("The uses").

A view from before the `decision-providers` contract change reads the Decisions view strictly, so the home answers it in the shape it knows (`decisionsViewBeforeProviders`): OpenRouter's row and pick as `openrouter`, and another provider's pick as auto.
Hermetic tests use a stand-in System One server and fake account credentials, never a real provider sign-in.

### OpenRouter

The address is `https://openrouter.ai/api/v1/systemone`, OpenRouter's System One equivalent of its alpha Decisions API.
The Pi 1.10.0 catalog lists 48 decision models there from 18 makers, LiquidAI's d1 family and Respan's yes/no-only Span models among them, and Decisions offers all of them.
`INFINITARY_OPENROUTER_DECISIONS_BASE_URL` redirects only this classifier's request address inside Pi's request callback in unpackaged dev/e2e runs; packaged builds ignore it.

### OpenCode Go

OpenCode Go serves decision models at `https://opencode.ai/inference/go/systemone/v1` under the same Go key as its chat models, and each call counts against the Go allowance at list price.
Pi 1.10.0's opencode-go provider lists Jev 1.14 ($0.042 per million input tokens), GPT-6 Luna Decision and Gemini Decision 1 (each $0.10) and makes the System One call itself.
Pi 1.10.0 names them without their maker, so Decisions takes each one's maker from a table of the three ids (`TypeSafe` for Jev 1.14).
Decisions offers all three.
`INFINITARY_OPENCODE_GO_DECISIONS_BASE_URL` redirects Go's decision address in unpackaged dev/e2e runs, and the e2e launcher points it at a closed port so no journey reaches OpenCode.

### Learned charge facts

INF-443 piece 3 adds an optional `charge` to routing and account candidate facts: the sign-in, source computer (`home` for this computer), measurement time, uncharged spend priority and each window's raw percentage, reset, learned points per dollar and outstanding charge in points.
The candidate's `spendPriority` is the charged ranking score, while its `percentRemaining` stays the meter's value.
Routing facts also retain `accountId` for the chosen model's score, including a pin, so a committed task can count before its session attaches to an account.
No new surface displays these facts; investigators read `decisions.facts_json` directly.
