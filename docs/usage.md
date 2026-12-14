# Usage

Settings → Usage reports the model usage the first mate records across the fleet: the first mate's own conversation, every crewmate's task work, and the model calls made for neither.
It answers how much, on which models, where it went and how much work finished, in tokens or in estimated US dollars.
The captain chose the Overview direction of FI3-925's prototypes, with estimated dollars offered and quiet milestones on (FI3-926).
How it looks and reads is the design skill's `components/usage/UsageTab.prompt.md`.

| Piece | Where |
| --- | --- |
| The ledger and its one writer | `usage_events`, `UsageStore.record` (`src/core/storage/usageStore.ts`) |
| Its daily totals, which the reads add up | `usage_days` and `usage_days_state`, `foldUsageDays` (`src/core/storage/usageDays.ts`) |
| The summary the tab reads | `UsageStore.summary`, run in the record process and served as `services.usage.summary` on `inf:usage:summary` |
| The read the tab subscribes to | `usage.summary` in the read catalog (`src/shared/reads.ts`) |
| Its recent tasks | `UsageStore.tasks`, served as `services.usage.tasks` on `inf:usage:tasks`, read as `usage.tasks` |
| Its cost per task | `UsageStore.taskCosts`, served as `services.usage.taskCosts` on `inf:usage:task-costs`, read as `usage.taskCosts` |
| Its Wrapped numbers | `usageWrapped` (`src/core/storage/usageWrapped.ts`), served as `services.usage.wrapped` on `inf:usage:wrapped`, read as `usage.wrapped`; shapes in `src/shared/usageWrapped.ts` |
| Its shapes and pure math | `src/shared/usage.ts` |
| What leaves the computer, and in which format | Infinitary's own usage report (`docs/usage-report.md`) |
| The tab, its words and numbers | `src/renderer/src/settings/UsageTab.tsx`, `UsageCostPerTask.tsx`, `usageWords.ts`, `usage.css` |
| The remembered unit | `appearance.usageUnit` (`src/shared/preferences.ts`), written through `setAppearance` |
| The two commands | `settings.usage` and `usage.unit` (`src/shared/keyboardCommands.ts`, `docs/keyboard.md`) |

## What the ledger records

Each session's `turn_end` carries reported usage (`FmUsage`, `src/shared/events.ts`), and `UsageStore.record` writes it.
A rolling Claude session can report each completed call before its enclosing turn ends; its final result carries only the unrecorded remainder.
A completed Pi context-shortening call carries its reported usage on the progress tool's `tool_end`, not a conversational turn end.
The session delivers one completion per call, including manual, threshold and overflow recovery; failed, aborted and unreported calls supply no usage.
A Codex crewmate on a computer whose app predates the Web search list still searches with its own `web_search`, whose call carries its search session's summed usage on its `tool_end` (`src/core/pi/codexSearch.ts`), with no request kind and no measured counts; a failed search that reported nothing supplies none.
A routed `web_search` that ran on a Codex or Claude plan row books that search's usage itself, under the task that asked and the account and model it ran on (`WebSearchService`, `docs/web-search.md`); one that ran on a computer that runs work is booked at the home with `inf:work:web-search-usage`, on that computer's account.
A `generate_image` picture books its picture session's usage itself, with the image tool's own tokens the Responses API reports apart (`tool_usage.image_gen`) added to its input and output and priced at `gpt-image-2`'s listed rates, or a Grok picture with the cost xAI reports for its request, under the task that asked and the account and model it ran on (`generateImage`, `docs/image-generation.md`); one made on a computer that runs work is booked at the home with `inf:work:image-usage`, on that computer's account.
The first mate and crewmate owners record it under the serving task, account and requested model, including calls settling while a task closes.
Usage subscribers refresh on these completions as well as ordinary replies.

- **Models.**
  Claude reports a running total for every model a turn called (`modelUsage`: the main loop, subagents, compaction).
  A client that resumes a session starts those totals from the ones it restored from the session's transcript, not from zero, so a result's first total after a resume is not that turn's spend.
  Each result of a current client also states the calls it counted since its previous result, model by model (`model_usage_since_last_result`), and the normalizer (`claudeEvents.ts`) reports that statement as each model's own share in `usage.models`.
  From a client that states none, the normalizer subtracts each model's last result totals instead.
  Local call reports (`claudeCallUsage.ts`) queue matched requests as they arrive, flush them at the next main `message_start` or result, and subtract those same counters from the result delta; the ledger writes each share once, named by the model Claude says served it, `model_source = 'served'`.
  Claude books a refusal fallback's retry under the model that answered it, so the turn a fallback happened in has a row for each model (`docs/claude-client.md`, "The model that answers").
  Without a statement, a reported total below its previously reported value means the client started counting over for that model, so its reported figures are the turn's own and its old baselines are discarded; a result reported twice spends nothing.
  An omitted field stays unknown for that result and retains its last known baseline until it returns, rather than resetting or charging its previous total again.
  Pi names the model the session asked for, so its rows carry `model_source = 'requested'`.
  A decision from a provider's decision model, such as OpenRouter's or OpenCode Go's, is the exception: its reply names the model that answered, recorded as `served` (`docs/decision-models.md`).
  A row written before migration 66 has no source: it names the model recorded then, and an older Claude row may sum several models.
  The app never splits such a row after the fact.
- **Known and missing.**
  A token category the session did not report stays null, never zero.
  Custom-provider turns carry an empty usage object when the server reports nothing, so the record still contributes to coverage.
- **Estimates.**
  `cost` is the session's own estimate in US dollars: Pi prices a message from the model's listed per-category rates (`cost_source = 'listed-prices'`, with `cost_input`, `cost_output`, `cost_cache_read` and `cost_cache_write`), and Claude makes its own estimate per model and turn (`cost_source = 'claude'`, no split).
  A provider's decision records the cost its reply states for the call (`cost_source = 'reported'`, no split).
  A model with no listed rates prices a message at zero, which proves nothing, so Pi's normalizer records no cost at all for it.
  The summary and the cost limit count a record as priced only when its cost is above zero, or zero from listed prices on a custom connection, so an older zero is never read as free (`PRICED_RECORD`, `src/core/storage/usageDays.ts`).
  That listed zero comes only from a custom model the person stated as free, since a catalog entry listing every rate at zero counts as no price; Pi's normalizer records it only when the turn measured tokens.
  Custom models take a name and price stated on their line, else listed price metadata from an exact model-id match in the local catalog (`docs/custom-api.md`); unpriced ids or unreported counts stay unavailable.
  Nothing is repriced: a record keeps the estimate it was written with.

## What a request was

Each Pi request's usage says what the request was (`FmUsage.request`), and the ledger keeps it in `usage_events.request_kind`, `pause_ms`, `reread`, `assumed_lifetime`, `woken_by`, `measured_counts` and `request_calls`; a request that never had an accounting record goes in `usage_requests` instead, with its kind, calls, pause and wake.
The session reports it as `observed` beside the event's usage, never in it, so Settings, usage reporting and cost limits stay as they were, a home without this change records nothing for it, and no cost limit is checked for it.
A bounded question's request, a program's or an adapted decision's, carries it the same way: Settings keeps the one accounting record it always kept, the last attempt's that carried usage, and Observe also counts, with its own counts, each request with no usage and each marked attempt a later record replaced (`QuestionTurn.observed`); a replaced unmarked attempt, such as a refusal its provider measured nothing for, adds nothing.
A `usage_requests` write that fails is logged and dropped, so the answer or the next event still goes; an accounting write fails as it always did.
The Pi session marks it as its events arrive (`piSessionEvents`, `src/core/pi/piEvents.ts`); every fact is typed, and nothing reads a message's words.
Every request the session's runtime sends passes `observeRequests` (`src/core/pi/requestObserver.ts`), which keeps the retention it sent, when it ended and its usage.
Pi writes zero for a count the provider left out, so which counts the provider actually reported come from its raw stream, read per protocol by exactly the fields Pi's adapter for that protocol reads (`usagePresence.ts`); a custom connection and a local model state their own counts without passing their raw replies on.
Pi replaces a request's counts with each usage snapshot the provider sends, except Anthropic's `message_delta`, which updates the counts it names, and the reading follows the same rule, so only the snapshot Pi kept says what was measured.
The ledger's count columns keep the figures Settings has always read; `measured_counts` names, for every record of a request (a turn, a dropped attempt, a summary), the counts the provider's reply itself reported, so a count it left out is never a measured zero in Observe and a reported zero stays one, priced or not.
A record whose counts were not read (Claude's, a protocol with no reader, or one written before the column) keeps null there, and Observe falls back to the counts the record holds.
A reply with no usage chunk is not a request with no usage: Pi's own adapters start every reply's usage at zero, so such a reply keeps the record it always had, with an empty `measured_counts`, and Observe counts none of its counts as measured.
Only a request that went through with no usage object at all (a provider whose reply carries none) had no record before, so Observe alone counts it, in `usage_requests`; a failed request its provider measured nothing for, such as one refused before it streamed or a custom connection's attempt with unknown counts, keeps the record it always had, with no request kind and an empty `measured_counts`, so it takes no wake and Observe counts none of its zeros as measured.
A custom connection's own usage, price and context size come from its earlier presence reading, so this measurement never changes them or when the session compacts.

- **Kind.**
  `turn` is a conversation request, from `turn_end`; `summary` is a context-shortening call, from the progress tool's `tool_end`.
  A summary call is known by the request itself: Pi's built-in compaction asks the runtime for retention `none` on every summary call, and no turn or cache warm asks for it, so a warm running beside the summary is never one of its calls.
  That is the retention Pi asked for, not always the one sent: a custom connection sends its own configured retention, which may be `none` on a turn or short on a summary, and the pause is judged against what was sent.
  Every subscription to a session shares the running summary's start and the current request's predecessor (`PiSessionShared`), so a listener that subscribed mid-request (a disposed crewmate's closing listener) records the summary's calls, once, and the turn's pause, as the listener it replaced would have.
  The first listener to read Pi's summary completion ends that summary for all of them, so a later completion with no start of its own, such as an overflow recovery's failure, never takes its calls again.
  A summary Pi makes in several calls (a split turn's history and turn prefix, or a retried call) stays one record of Pi's combined result, the unit Settings counts, and keeps each call's own counts and measured list in `request_calls` (`FmUsage.requests`), which Observe counts as one request each; when a later call fails, Pi leaves no combined result and Settings no record, so the calls that went through are Observe's alone, in `usage_requests`; a failed call counts there only when its provider measured something, a reported zero included.
  `warm` names a request that only keeps the provider's prompt cache alive; Pi's warm requests reach the ledger only once they are recorded at all.
  A record with no request kind (Claude's, a native decision call's, a Codex crewmate's web search, or Pi's from before the columns) keeps a null kind, which Observe shows as not recorded.
- **Pause.**
  A turn's `pause_ms` runs from the end of the conversation's previous request that went through to this request's start.
  A reopened conversation's first turn measures from its newest saved request; a failed or cut attempt is never the previous request.
- **Re-read after a pause.**
  `reread` is 1 when the pause was longer than the model's cache lifetime and the cache read covered under half the request's prompt (input, cache read and cache write together), and 0 when either fails.
  A pause no longer than the lifetime is 0 whatever the counts; past it, the known counts decide when they can, and `reread` stays null when a count the provider left out could change the answer, or when the request asks for no cache.
  Where the protocol reports a prompt total with its cache reads and writes inside it (OpenAI's `prompt_tokens` and `input_tokens`, Mistral's `prompt_tokens`, Google's `promptTokenCount`), the read is judged against that total, with no separate write count needed; otherwise a cache read smaller than the reported rest of the prompt is under half.
  The lifetime is the model's listed lifetime for the retention the request sent (a custom connection's own setting, else the request's own tier, else long when `PI_CACHE_RETENTION=long`, else short); the ChatGPT sign-in's models list none, and are measured against the five minutes the app measured on that sign-in (`CHATGPT_SIGN_IN_CACHE_LIFETIME_MS`, "The Codex prompt cache" in `docs/model-lists.md`); another model that lists none is measured against an assumed five minutes (`UNLISTED_CACHE_LIFETIME_MS`), and `assumed_lifetime` is 1 on that verdict: a re-read judged so is only a possible re-read, which Observe counts apart from re-reads judged against a listed lifetime.
  A summary and a saved cache warm are requests too: the next turn's pause runs from the newest of their ends, the summary's newest call that went through counting even when a later call failed, and an older end never replaces a newer one.
  Pi saves no compaction for a summary whose later call failed, so the session saves that call's end as an `fm-request-end` custom entry (`REQUEST_END_ENTRY`), once per end, and a reopened conversation measures from the newest end among its saved requests, whatever order they were saved in.
  A save that fails is logged and leaves the summary's outcome delivered.
  A retried attempt, whose usage arrives without its message, is a `dropped` turn with no pause.
- **What woke it.**
  The first turn request of a run that went through records the kind of inbox message that started the run in `woken_by` (`wakeKindOf`, `src/core/orchestrator/wakes.ts`): the oldest row's typed wake kind under any carrier that only brings pictures, a kept merge or a response request along, else the origin its emitter stamped, else the sender of the steer that rode the row (`firstmate`, `captain` or `supervisor`, from its `steered` event), else `guidance`; the captain's live words are `captain-turn`.
  A dropped attempt leaves the wake to the retry, and later requests in the run keep null, so a null wake is a pause inside a run or a record that names none.

Settings → Usage does not read these columns; Observe's session detail shows them (`docs/dev-observe.md`).

## Claude calls during a turn

Rolling Claude sessions use the client's standard OpenTelemetry request-cost export, not its experimental live usage request.
`ClaudeCostReports` (`src/core/claude/claudeCostReports.ts`) owns one lazy receiver per factory on the computer running the session, bound to `127.0.0.1` with an unguessable path per client attachment.
The client keeps its five-second default log batching; the app makes no allowance request or transcript-history scan for these reports.
With no company setup ("A company's Claude Code setup" below) it disables content, metric and trace exports for this app-owned path.
It projects only required request-cost fields, and never persists the raw export, prompts, identity metadata or endpoint secret.
The last attachment removes its route and stops the receiver; a failed startup or malformed export never fails the model prompt.
A reporting choice in the host environment other than a company setup's keys, an exporter the receiver cannot carry (one other than OTLP), a managed reporting setting, a policy helper or an unavailable policy read keeps result-only accounting rather than overwriting that configuration (`claudeCostPolicy.ts`).
The policy read loads no personal settings or credential.

A provider request ID must join a completed SDK-streamed call to the client's price; model IDs use the existing canonical model-name owner.
A repeated content block or export counts once, exports can arrive in either order, and settling a result forgets its pending request IDs so a late report cannot charge it again.
A price arriving during text or a running tool is not a turn boundary; queued charges wait for the next main request or result so live text, tool records and runaway state are not cleared mid-turn.
Result-boundary charges follow the ordinary failure classification, and cost rounding uses the client's cumulative counter scale rather than only a small turn delta.
Counters and prices never match calls by equal amounts or arrival-time guesses.
A resumed attachment gets a fresh receiver route and request set, without replaying earlier session-file rows.
Calls without a usable ID or streamed completion, model-label mismatches and advisor iterations whose price cannot be split remain on the ordinary terminal path.
The ordinary result normalizer keeps its cumulative-counter and restart rules; live recording does not replace it or fetch a second total.
A failed or interrupted turn still records the measured calls and its final unrecorded remainder.

A delivered report can trigger the existing cost-limit owner before the turn ends, but this is not a hard time or dollar ceiling.
Batching, a missing report and the next safe stopping point can delay the hold.
If live reporting is unavailable, the existing terminal report still records spend; if the client crashes without that report, it cannot supply the missing usage either.

## A company's Claude Code setup

A company that reads Claude Code's own usage reports (OpenTelemetry) usually has each developer keep the setup in their own Claude settings file's `env` block or in their shell, as Claude Code's guide says.
Infinitary reads that setup and passes Claude's own records on to the company's collector, so work done here counts there (`src/core/claude/claudeReporting.ts`).
Every other provider's work reaches the same collector, and a managed setup's, in Claude Code's names through Infinitary's own usage report (`docs/usage-report.md`).

- **Where it is read.**
  The keys are `CLAUDE_CODE_ENABLE_TELEMETRY` and every `OTEL_*` key, from the app's launch environment, then the login shell, then the person's own settings file, a later place winning, as Claude Code lays its settings file over the environment it started in (`readClaudeCompanyReporting`).
  The login shell's keys come from the same one-time ask that reads its search path: awk prints only those keys inside the shell, so no other variable reaches the app (`readLoginShellPath`, `src/core/userBin.ts`).
  The settings file's `otelHeadersHelper`, a command that prints a JSON object of headers, is read too; each attachment reads the setup again.
- **Who sends.**
  Claude's client reports only to the app's local receiver: the setup's keys leave the client's environment, and the receiver's take their place.
  With a setup that exports logs or metrics over OTLP, the receiver also takes the client's metrics, each signal in the encoding the collector takes (JSON for `http/json`, protobuf for `http/protobuf` and `grpc`).
  It prices each call from the logs as before, so cost limits stay live (a batch over 1 MiB is passed on unpriced, up to the collector's default 20 MiB), and posts each batch's bytes unchanged to the collector, over OTLP/HTTP or as one gRPC call on a channel kept between batches (`collectorChannel`, the same one the usage report uses); the collector's answer goes back to the client's exporter, a gRPC status OTLP names retryable or no answer as 503 and any other as 400, so the client's own retries apply and a repeated batch is priced once.
  The setup's other keys, such as `OTEL_RESOURCE_ATTRIBUTES`, an export interval or the switches that put prompts in the logs, reach the client unchanged, so the company receives what Claude's client would have sent; traces stay off.
- **Headers.**
  The setup's static headers and what its header command prints (run with the session's environment, at most once each 29 minutes, as Claude Code runs it) ride each post; they are held in memory only, redirects are not followed, and a failed command sends without its headers, leaves one log line without its output and runs again after 10 seconds.
- **Certificates.**
  A secure collector is checked as Claude's client checks it: against the file `OTEL_EXPORTER_OTLP_CERTIFICATE` names, which replaces every other authority, or else against Node's own list with any `NODE_EXTRA_CA_CERTS` and the computer's trusted certificates as Node read them when the app started, less those past their end date.
  `OTEL_EXPORTER_OTLP_CLIENT_CERTIFICATE` and `OTEL_EXPORTER_OTLP_CLIENT_KEY` are sent as a pair, over OTLP/HTTP and gRPC alike; each key's signal form (`OTEL_EXPORTER_OTLP_LOGS_CERTIFICATE`) wins over the general one, an empty one reads as unset, and a path resolves against the folder the client runs in.
  A file that cannot be read, or a pair that does not fit, is left out with a log line, as the client leaves it out with a warning.
  The usage report's posts to the same collector go the same way (`docs/usage-report.md`, "Sending"), so every other provider's work reaches it too.
  A gRPC address with no scheme (`collector.example.com:4317`) is secure unless the setup's `OTEL_EXPORTER_OTLP_INSECURE` is `true`, as in Claude's gRPC exporter.
- **A managed setup.**
  An administrator's managed setup reaches Claude's client directly and cannot be overridden; there the receiver stays off as before and Infinitary passes nothing on, so nothing is counted twice.
- **What a person sees.**
  Usage shows a line naming where usage is reported (`usage.reporting`, `companyDestination`'s `reporting`): the host the usage report sends every model's work to, over whichever protocol the setup names, an administrator's managed setup included; each computer that runs work follows its own setup for Claude work, which the line says.
  The read keeps `claudeOnly`, the mark an older build set for a setup over gRPC, so a window still words that build's line; this build never sets it.
  When a collector of the person's setup keeps failing, its first and latest failure a minute or more apart with no batch taken between them (`REFUSAL_LASTS_MS`, past one batch's retries within the client's ten-second export limit), the line turns to a warning that the crew's usage is not reaching it and why: it could not be reached, the connection could not be made secure (an untrusted certificate, or a client certificate it turned away or missed), or it answered with a refusal.
  The receiver's forward and the usage report both feed that run (`recordCompanyAnswer`), so a collector that keeps refusing warns even while no Claude work runs.
  One failed batch followed by no more work stays quiet, and the next batch the collector takes brings the line back (`lastingRefusal`).
  A managed collector's answers to Claude's client never reach the app; its line warns instead when the app's own kept batches for it, the crew's usage and errors, keep failing for a minute with none taken between them, and says the app keeps them for up to seven days (`managed`; docs/usage-report.md, "Kept until the collector takes it").
  A reporting connection the person added in Settings → Intelligence gets a second line naming its host (`usage.reporting`'s `connection`; docs/usage-report.md, "The person's reporting connection"), which turns to a warning from its first send that does not get through, saying why (`connectionRefusal`).

`claudeReporting.integration.test.ts` holds this on the client the product would run, boxed, with stand-in collectors over OTLP/HTTP JSON, protobuf and gRPC and a header command: the collector gets the client's own batches byte for byte, the token and cost counters among them, the person's resource attributes on logs and metrics, prompts only where the person's `OTEL_LOG_USER_PROMPTS` asks, and a managed setup leaves the collector empty.
Collectors on a certificate authority of their own, over OTLP/HTTP and gRPC, take only the setup's client certificate and get every priced call; one the computer's trusted list vouches for is reached with no certificate key, and an untrusted one is named as not connecting securely.
`usageReporter.integration.test.ts` holds the same for the usage report: a Codex call reaches a collector that takes only the setup's client certificate and one the computer's trusted list vouches for, a certificate authority file renewed in place is used from the next batch, and an untrusted collector drops the batch with a log line saying the connection could not be made secure.
`usageConnection.integration.test.ts` holds it for the person's reporting connection: one the computer's trusted list vouches for gets the batch with its kept header, and an untrusted one gets nothing and the connection names it as not connecting securely.

## Daily totals

The summary, the recent tasks, the cost per task and Observe's `byTask` add up daily totals, never every ledger record (INF-4393 measured 100 to 380 ms of main-thread time per read over 226,027 records).
`usage_days` holds one row per local day, task, provider, recorded model, model source and price source, with each amount column already summed: records, reporting counts, tokens, the priced estimate and its parts, and the first and last moment.
An estimate nothing on the row priced stays null, so adding rows up again answers exactly what adding the records would.
`usage_days_state` says through which ledger row the totals are folded and in which time zone their days were counted.
Before each read, `foldUsageDays` adds the records written since its last fold to their days' rows, whoever wrote them, an older build included.
When there is no fold yet, or the time zone differs from the one recorded, it counts every day again from the ledger, once.
The totals are derived, never a second ledger: they add no migration or saved-data format, the first read on a connection makes their tables, and an older build ignores them.
Nothing deletes or rewrites ledger rows; a writer that did would have to count the days again.

## Off the main thread

The summary, the recent tasks, the cost per task and the Wrapped numbers run in the read-only record process (`src/core/recordReads/`), never on the main thread that handles clicks and keys and runs the core (`usageReads`, `src/core/storage/homeUsage.ts`).
While the tab is open each re-runs after every model response and task change, and on a long record each one took 15 to 200 ms (INF-6716).
The core folds the daily totals first, as their one writer, and then hands the read to the process, which cannot write.
The process answers the summary's and Wrapped's models by their recorded ids, and the core names them as Settings does (`nameUsageSummary`, `nameUsageWrapped`).
Settings → Intelligence's cost limit row counts its recent task families there too (`appCostLimitView`, `src/core/storage/homeUsage.ts`; "The cost limit"): the count reads every ledger record of the last 30 days, so on the main thread a long record held the window with each read (issue #1144).
It reads the ledger itself, not the daily totals, since its 30 days are a rolling window rather than whole local days, so it needs no fold first; the core passes the limit and the window's first moment, and a read the process fails counts on the main thread, so a saved limit still answers with its count.
A host with no record process runs these reads on the main thread.

## The summary

`UsageStore.summary(query, { now, names })` answers one period (`7d`, `30d`, `all`) and one kind of work (`all`, `task`, `firstmate`, `other`) in tokens and dollars at once, so switching the unit asks nothing new.
The summary reads the task contract and routing fields it needs for work kind without assembling the full saved task shape.

- **Work.**
  `firstmate` is the first mate's own task id; `task` is any record whose task is on the record, its supporting model calls (classifiers, decisions made for it) included; `other` is everything else, a call made for no task or for a task the record no longer has.
  Usage is never dropped for want of a task.
- **Days.**
  The ledger is grouped by local calendar day; a period covers every day through today, which is still partial, and all time starts on the first day anything was recorded.
  A day with no records is no activity, not a measured zero.
- **Amounts.**
  Every amount carries the four token categories, each counted once, the records it sums, how many reported tokens, per-category reporting counts (`tokenReported`), the known estimate over the priced records, and how many were priced and split by category (`usageAmountSchema`).
  A token category no record reported reads Not available, distinct from a reported zero.
  Coverage counts include explicit zeros and use all records as their denominator, independently of pricing.
  Older homes may omit `tokenReported`; clients disclose unavailable coverage rather than inferring it from the any-token `counted` flag.
  An amount with nothing priced has a null estimate, which the tab shows as Not available; a model's row names the tokens it recorded beside it, so usage the app has is never shown as nothing.
  The total, the days and the models each add up to the same aggregate (`usageStore.test.ts`).
- **Models.**
  One row per provider and recorded model, never the newest model of a task, named by the name Settings gives it (`modelNames`) and its provider's name, a connected custom API by its connection name.
  `attribution` is the weakest naming among its records, and `priceSources` where its estimates came from.
- **Where it went.**
  `where` holds the first mate, each project's task work, and other work.
  A project carries its subtotal and the same usage by the kind of work its tasks' shapes saved (`tasks.shape_json`): plan, research, retrieval, reproduce, implement, fix, chore or review.
  A task with no saved kind, `unclear`, or a kind the list does not know is null, other task work in its project; nothing guesses a kind from a title.
  A task whose project the record no longer has sums under a null project.
  The first mate, the project subtotals and other work add up to the total, and a project's kinds add up to its subtotal, never to more.
  Each model's `where` is the same grouping over that model's records alone.
  `places` still names the first mate, other work and the largest tasks by tokens and by estimate, for the published summary's clients; the tab reads `where`.
- **Finished work.**
  A task counts as finished when it is done, not an operation, has a crewmate and started, closed within the period; `finishedEver` counts the same over all retained history.
  Dropped tasks and unstarted grouping parents never count.

## Recent tasks

`UsageStore.tasks({ period, scope, limit, sort }, { now })` answers the tasks with recorded usage in the period and work.
The default is newest created first; Highest cost orders the whole matching set by its known estimated dollars before the limit, with unknown estimates last and creation time and task ID breaking ties.
Only `all` and `task` work has tasks; the first mate and other work are never one.
A tie on the moment a task was created breaks by task id, so a longer read lists a shorter one's tasks first, in the same order, and a refresh neither repeats nor skips one.
It answers the first `limit` of them, at most `USAGE_TASKS_MAX`, and `matching`, how many there are.
Each task carries its key, title and project, when it was created, its amount over the period alone (its supporting model calls included once), and how many records reported each token category (`reported`) and how many priced records split their estimate into each (`costReported`), so a category no record reported is told from a measured zero.

## Cost per task

`UsageStore.taskCosts({ period }, { now })` answers each task that finished in the period, and in the week before it, with what it spent over its whole life (INF-6217's plan).
It shows whether tasks in a project take more work than before, as complexity or debt grows.

- **Finished.**
  The summary's rule: done, not an operation, with a crewmate, started and closed.
  A task counts at the moment it closed.
- **Reviews.**
  A review is a task under the one it checks whose saved kind is review.
  It, and anything under it, adds its tokens and estimate to the task it reviews and is never a task of its own, so Reviews is not one of the kinds.
  A separate task filed under a finished one is a task of its own and adds nothing to it.
- **Each task.**
  It carries when it closed, its project (null when the record no longer has it), its saved kind, and its tokens and known estimate with its reviews'.
  Tokens are null when no record reported any, and the estimate is null unless something was priced above zero.
- **The window.**
  Each point is the median of the selected tasks that closed in the `COST_WINDOW_DAYS` (7) days before it, with the middle half of them as a band around it.
  The period draws `COST_POINTS` (150) evenly spaced windows from its first moment to now; the week before the period gives its first point a full window.
  A window with fewer than `COST_MIN_TASKS` (5) tasks has no median, and the line breaks there instead of reading 0.
  All time starts on the local day of the first finished task.
- **The unit.**
  It follows the tab's unit; a task with no value in it is left out and the legend counts the ones in the period.
- **Readouts.**
  Median now is the window ending now, At the start the period's first window with a median, and Change the one against the other as a whole percent.
- **Filters.**
  Projects and Kinds pick from the projects and kinds the period's tasks name, most tasks first; no box ticked is All.
  Each opens a solid menu under its row, even on the see-through window, and only one is open at a time: a press anywhere outside it, or focus moving past it, closes it.
  They start at All on every opening of the tab and stay through a new period, work or unit.
- The section shows when the work is all or task work, since the first mate and other work have no finished tasks.
- The medians are `costSeries` in `src/shared/usage.ts`, pure math over the read; Values gives each local day's window, today ending now.
- It sends no alert and changes nothing on the phone's Usage page.

## Wrapped

`usageWrapped(usageStore, { period }, { now, names })` answers what the crew did over one period, `year` (from January 1), `30d` or `all`, for a picture a person may post (INF-8916's plan).
It answers counts and measures only: no project name, task title or card text.
A number nothing in the record feeds is absent, never 0, a count of none included.

- **Tasks finished.**
  The summary's rule (`FINISHED_TASK`), the same count the summary gives the period; all time is `finishedEver`.
- **Days.**
  Every local day of the period with how many tasks finished on it, so they add up to tasks finished; all time starts on the first day anything was recorded or a task finished.
  `firstDay` and `lastDay` are the period's first and last local days with a ledger record or a finished task, absent when it has neither, so a short record can draw its own days instead of an empty year.
  Best day is the weekday with the most finished tasks, the earlier weekday on a tie, and the longest run the most days in a row with a finished task.
- **Changes merged.**
  Changes whose receipt says they merged in the period, dated by the receipt, else by the change's last write.
- **Decisions.**
  Cards the captain answered with one of the choices they offered, read as the closing offer showed them (`CardStore.resolutionHeadsSince`), on a card that recommended one (`default`).
  A choice the first mate or a crewmate made is recorded as `script:<id>`, and a card read, put away or withdrawn closes on no action, so neither counts.
  A card the host authored reads as an attention, never a decision (`cardPresentation`), so a stalled task's Nudge, the inbox's Got it or an approval never counts.
  Each is kept or changed (`keptRecommendation`): changed when the captain chose another action, wrote words of their own, or picked away from an option a question proposed; a staged preview's settings, a skipped question, a typed field and a pick on a question that proposed nothing never change it.
  Which questions proposed an option is read, only for a card with a changed answer, from the body the closing offer showed (the offer `resolutionHeadsSince` names by `offerId`), else the card's own, by the card check's own question reader (`proposedQuestions`, `src/shared/cardQuestions.ts`): a question proposed one when it marked an option recommended or arrived with one picked, so past answers read the same as new ones.
  A question a card's own script builds while it runs is not in the saved body, so a pick away from its recommended option reads as kept.
- **Tokens and estimated cost.**
  The ledger's total over all work in the period, added as the summary adds it, so the estimate is the one the tab shows, never repriced.
- **Crew time.**
  For each task, the time from one model response to its next, each gap counted up to `CREW_GAP_MS` (5 minutes), given to the model of the response that ended it; the ledger keeps when a response arrived, never how long the work took, so it is an estimate.
  Each model's share is its whole percent of crew time, the largest remainders rounded up so the shares add up to 100 (`wholeShares`).
- **Peak crew.**
  The most tasks, the first mate aside, with a model response in one five-minute window (`PEAK_CREW_WINDOW_MS`).
  Crew time and peak crew read each ledger record of the period once, since no daily total keeps response times, so the catalog reads Wrapped when it opens, when its period changes and every `WRAPPED_POLL_MS` (10 minutes), never after each response.

### The picture

Usage's Wrapped button, at the end of the tab's header from the first finished task, the top bar's December door, a first mate card's Open Wrapped and Open Wrapped (`usage.wrapped`) in command search open the Wrapped view in place of the tab (`UsageWrapped.tsx`; the design skill's `components/usage/Wrapped.prompt.md`).
Each door asks for the view before the tab draws (`wrappedAsk.ts`), so it never waits on the usage summary.
The computer draws a 1080 x 1350 PNG on a canvas from the read (`wrappedDraw.ts`), the same pixels it shows, copies and saves; nothing is uploaded or posted for the person.
Its options are Look (Tiles, Year ring, Crew orbit), Colors (Deep space, Ember, Daylight), Period, Name on the picture, Reset numbers, Save picture…, which opens the system's save sheet in Downloads with the picture's name (`inf:app:save-picture`), and Copy picture.
The app remembers the options: the core keeps the last look, colors, period, name and order in a row of their own (`appearance.usageWrapped`, the `usage-wrapped` row), and the view opens on them, or on the approved plan's settings before any are saved (`WRAPPED_DEFAULTS`: Tiles, Deep space, this year and the plan's order of numbers).
A saved value this build does not know falls back to the plan's, and the order always holds every number once (`wrappedChoices`).
Beside the picture a list only screen readers read names every number the period has, drawn or not.

The rules for which number goes where are pure and shared (`src/shared/wrappedPicture.ts`):

- The numbers are Tasks finished, Best day, Est. cost, Overruled (the share of decisions where the captain changed the recommendation), Crew hours, Peak crew, Merged, Longest run, Models, Decisions and Tokens; one the read leaves out never shows, and cost and tokens show only above zero (`presentNumbers`).
- A look shows the first numbers of the order up to its room (`LOOK_ROOM`: Tiles 5, Year ring 4, Crew orbit 4); its largest place goes to the first number that can lead (`LEAD_NUMBERS`), never the best weekday, the longest run, the decisions made or the models used, and Crew orbit's to Peak crew while the read has it (`shownNumbers`).
- Each number on the picture is a button; it opens a menu of the numbers that, swapped with it, land in that very place (`placeChoices`), so every choice changes the picture and a look offers only what it has room to draw.
  Picking one swaps the two in the order (`swapNumbers`), which the other looks keep, and Reset numbers restores the plan's order.
- Longest run shows on the picture only, never in the tab, and always with its unit in days.
- A record that spans fewer than 100 days (`SHORT_RECORD_DAYS`) draws only its own days instead of a mostly empty period (`drawnDays`).

Its words come from the catalog in the app's language, the picture's too, and each line shrinks to fit its place.
The estimate draws short where the language has a short form ($1.4K) and in whole dollars where it does not (1.445 $ in German), and the name keeps its own direction, so `@crew` reads `@crew` on an Arabic picture too.
"Wrapped" is the feature's name in every language.

### The December door

In local December, from the first finished task, the desktop top bar shows a Wrapped door left of the update and Settings buttons (`WrappedDoor.tsx`; INF-9541's plan, part 1, whose answer was December only, the window unchanged the other eleven months).
It reads "Wrapped 2026", the year the window's clock is in, until Wrapped opens that December by any door; then it is a quiet icon with Wrapped's mark, like the top bar's other icons, for the rest of the month, and in January it is gone.
The rule is pure and shared (`wrappedDoor`, `src/shared/wrappedDoor.ts`): December runs from local December 1 00:00 through December 31, as Usage's days are local, and the window moves its clock on at each local midnight.
Opening the view keeps that day (`appearance.usageWrappedOpened`, the `usage-wrapped-opened` row, `YYYY-MM-DD`), which a view sends only once its hello lists `usage-wrapped-opened`; a look written without it keeps the saved day.
The window learns whether a task ever finished from Usage's own summary (`finishedEver`), read only in December and only until the first one shows.
The door is hidden while Settings is open, and in a window whose first mate is too old for Wrapped.
The first mate can answer an ask to see Wrapped with a card whose action opens it (`{ kind: "open", target: "wrapped" }`); a view or phone whose hello does not list `card-open-wrapped` gets the card without that button.

## The tab

The captain's design (FI3-925, Overview): the header with the Tokens / Estimated $ switch, Period and Work, three readouts, the daily bars with their Daily values table, tokens per model beside Where it went, a model's details, and the milestone strip.
FI3-993 took the lines from between rows, grouped Where it went by project, and added Recent tasks under the milestone strip.
INF-6217's plan added Cost per task under the daily bars.

- Where it went lists the first mate first whenever the work includes it, "No activity" when it has no record, then each project by its subtotal with its kinds of work beneath it under category names (Plans, Research, Lookups and explanations, Issue reproduction, Implementation, Fixes, Maintenance, Reviews, Other task work), then other work.
  Projects and kinds go largest first in the unit shown, those with no value in it after, and names break ties.
- Recent tasks lists ten tasks, then ten more each time See more is chosen, each with Input, Output, Cache read, Cache write and Total in full in the unit shown.
  A category no record reported reads "Not available", and one some records reported says how many; in dollars only an estimate's recorded parts appear, never a total split after the fact.
  The list starts over at ten when the period, work or sort changes and stays as it is when the unit does; a read that fails keeps the tasks shown and offers Try again.
  Sort starts at Newest when Usage opens, stays selected while the tab remains open, and uses estimated dollars even when tokens are shown.
  A view of an older home retains Newest and does not offer an unsupported sort.

- The unit switch changes every amount together, within Usage only; counts stay counts.
  The core keeps it (`appearance.usageUnit`); Usage opens in estimated dollars until the captain picks tokens (`DEFAULT_USAGE_UNIT`).
  Period and Work start over at the last 30 days and all work on every opening.
- Token totals count known categories only; with incomplete coverage the total's readout says it holds reported categories only.
  Model details show each category’s reporting count beside its value, including zero reporting records.
- Estimated dollars are approximate pay-as-you-go value, never a bill, a share of a subscription, an allowance or savings; a partial total says how many records it covers.
- Milestones count finished tasks at 1, 10, 25 and 50 over all retained history, and keep the last reached after 50.
  There are no streaks, scores, notifications, token targets or anything that rewards spending more; the header's Wrapped button opens the Wrapped view, whose picture alone may show the longest run of days.
- A computer that controls a first mate shows that first mate's Usage, read there, and its two commands work the same (`docs/view.md`, "Settings on a view").
- It re-reads after every model response and task change while it is open.

## The cost limit

A task, and everything under it, that passes its cost limit stops at a safe point and asks the captain before it spends more (INF-3112's plan, built by INF-3131).
The limit is an amount in the same estimated dollars the ledger keeps, or no limit, and it is a ceiling, never a forecast.
The first explicit answer wins, read live: the task itself, the nearest task above it, its project, then the app (`CostLimitStore.taskLimit` and `effectiveCostLimit`).
A raised amount or No limit on a task covers its parts unless a part has its own answer.
The app's own limit starts at $50, the captain's choice drawn from their own ledger, and lives in Settings → Intelligence (`CostLimitRow.tsx`), whose row also says how many of the task families that spent anything in the last 30 days would have asked under it (`CostLimitStore.recent`, counted in the record process: "Off the main thread").
Settings → Projects adds Cost limit to the Tasks group of each repository's settings on its project's page: Follow app, Own amount or No limit, saved through `project-settings` as `costLimit` (`null`, `{ usd }`, or `{ none: true }`).
The first mate changes the app's value through the asked `cost-limit` action and a project's value through the existing asked `project-settings` action, with the same authority and trail as the controls.
Task Info shows Spend as "$12 of $50", or "$12 · No limit", in its compact fact strip.
Resting the pointer on the amount or focusing it with Tab shows the limit's source and explains that the estimate includes all parts.
It counts unpriced responses explicitly rather than calling them free, and reads through `TaskDetail.cost` from `CostLimitStore.familySpend` and `effectiveCostLimit`, never a second ledger.
An older home without this reading shows no Spend row.
An open record refreshes after model responses (including a part's), project configuration and app-setting actions.

| Piece | Where |
| --- | --- |
| The limit's shape, the default and the card's words | `src/shared/costLimit.ts` |
| The app's limit | `SettingsStore.getTaskCostLimit`, served on `inf:settings:cost-limit:get` and `:set` |
| Task and project limits, and the holds | `cost_limits` and `cost_holds`, `CostLimitStore` (`src/core/storage/costLimitStore.ts`) |
| The crossing, the card and its answers | `CostLimits` (`src/core/orchestrator/costLimits.ts`) |

- What a task spends is its own ledger records and those of every task under it, its parts, pieces and review included (`CostLimitStore.familySpend`); the first mate's own conversation counts against no task.
- After each model response is recorded, `CostLimits.recorded` walks from the outermost open task down and holds the first whose family spend reached its limit.
  A task whose limit is no limit, or whose captain's words passed the `cost-limit` hold (`docs/delivery-rigor.md`, "The holds"), is skipped.
- A hold stops every running turn in the family at its next safe point, as an update does (`stopSafely`), and holds their lanes so nothing new is delivered (`CrewFacts.laneHeld`).
  This Mac cannot ask a crewmate on another computer for its safe stop, so its turn stops as Interrupt stops it: a request still waiting on this Mac ends at once, and a change it had sent reports that it may already be done (`docs/helper.md`, "Lost contact").
  A turn already past its limit when the response arrives can spend up to one more turn's cost before it stops, and the card says so.
- The host raises one card, `card-cost-<task>`, which the first mate answers: Allow more raises the task's own limit by one step, the nearest answer above it or its project's or the app's limit, past what it has spent; No limit for this task lifts it; Stop here sends the family's started work to the backlog with its work kept.
  The first two resume each stopped turn with a `turn-resumed` row.
- The captain's words move it too: `update_task`'s `cost_limit` sets the task's own limit, `none` lifts it and `follow` returns it to the nearest answer above it, then its project's or the app's, and the `override` passes the hold for the task's current version.
- Responses the ledger could not price add nothing to the spend, and the card counts them.

## Keys

Usage works from the keyboard (`docs/keyboard.md`).
Open Usage (`settings.usage`) opens Settings at Usage from anywhere with focus on the unit switch; Switch Usage units (`usage.unit`) switches the unit and opens Usage.
Neither has a default key.
In the tab the unit switch takes the arrows, Tab reaches Period, Work, Daily values and each model; Enter or Space on a model opens its details with focus on Close details, and Escape closes them and puts focus back on the model, leaving Settings open.
Each recent task's key is a link to that task in two parts, each a Tab stop of its own (FI3-1271, #311; the design skill's core rule "Task keys"): resting on or focusing its number part opens the task's summary and its project part the project's, and a click or Enter leaves Settings and opens the task on the main view.
Under the daily bars Tab reaches Cost per task's Projects and Kinds; Enter or Space opens one, Tab moves through All and each choice and Space ticks one, Tab past the last choice closes it, and Escape closes it and leaves focus on its row with Settings open.
Its Values table, also a Tab stop, gives every day's median, middle half and task count, so nothing the line shows needs a pointer.
Open Wrapped (`usage.wrapped`), with no default key, opens Usage's Wrapped view with focus on its Look; from the tab the Wrapped button at the end of the header, a Tab stop after Period and Work, does the same, and so does the top bar's December door, a Tab stop in the top bar, or a card's Open Wrapped.
In the view Tab reaches Back to Usage, each number on the picture, then Look, Colors and Period, which take the arrows, Name on the picture, Reset numbers, Save picture… and Copy picture.
Enter or Space on a number opens its menu with focus on the number shown there; the arrows, Home and End move through it, Enter or Space picks one and puts focus back on the number, Escape closes it onto the number, and Tab past it closes it.
Escape anywhere else in the view leaves for Usage with focus on the Wrapped button; a view the top bar's door opened leaves Settings instead, with focus back on the door.
Tab reaches See more under the recent tasks, past their keys; Enter or Space adds the next ten and puts focus on the first of them, and the count under the list is announced.

## Tests

- `src/core/claude/claudeEvents.test.ts` ("a turn's usage, model by model"): each model's share, running totals, a resumed client's turns from its own results (`tests/fixtures/claude-resume`), a result reported twice, a client that starts over, a turn that names no model.
- `src/core/pi/piEvents.test.ts`: the listed-prices estimate and its split, and no cost for a model with no listed prices.
- `src/core/storage/usageDays.test.ts`: one daily row per day, task and model; records written after a fold, by this writer or straight into the ledger, answer as a full recount does for every period; a changed time zone counts the days again.
- `src/core/storage/usageStore.test.ts`: one row per served model; the summary reconciles days, models and where it went to one total, names models and places, groups by project and saved kind, counts finished work, filters, and answers an empty ledger; recent tasks in order, ties, limits, the period and each category's reporting; cost per task with its reviews and what sits under them, the week before the period, unpriced and silent tasks.
- `src/core/storage/usageWrapped.test.ts`: across seeded generated homes, in every period, kept plus changed is every decision counted, tasks finished and the estimate are the summary's, the days add up to tasks finished, the models' shares add up to 100 and peak crew counts no more tasks than answered; and a known record's weekday, run, crew time, peak crew and merge, and an empty home with no numbers.
- `src/shared/usage.test.ts`: the sliding median, its window, too few tasks, the change, tasks left out and the Values days.
- `src/shared/wrappedPicture.test.ts`: a bounded check over every set of numbers a read can answer, each look, every place and every choice its menu offers from the plan's order (and two swaps deep with all numbers present): a swap keeps every number once, the choice lands in its place and changes the picture, the lead can lead, Crew orbit keeps Peak crew, and a look is full; plus the plan's opening order, the lead's menu, absent numbers, a short record's days, and saved options read back with unknown values falling back to the plan's and a saved order kept whole.
- `src/renderer/src/settings/wrappedWords.test.ts`: the longest run carries its unit, singular and plural, a number with nothing recorded has no figure, an estimate below the language's short forms draws whole dollars, and the corner stamp names each year when the two dates fall in different years.
- `src/core/storage/settingsStore.test.ts`: Wrapped's options keep their own `usage-wrapped` row, and the day it last opened its own `usage-wrapped-opened` row, through a look written without them.
- `src/shared/wrappedDoor.test.ts`: the December door at a minute either side of December 1 00:00 and January 1 00:00 in Los Angeles and Tokyo, and a bounded check over every hour from the last day of 2026 through the leap year 2028 in both zones, with no task finished or one and no opening, one this December, last December or this November, against the calendar Intl reads.
- `src/core/connection/taskAllow.test.ts` ("Open Wrapped"): a view or phone without `card-open-wrapped` gets the card without the button, listed or pushed.
- `src/core/storage/settingsMigrations.test.ts` ("migration 66").
- `src/renderer/src/settings/usageWords.test.ts`: every printed word and number.
- `src/renderer/src/settings/UsageTab.test.tsx`: the recent tasks while a read is out, after one fails, with nothing to list, and with more to show; cost per task's line breaking where a week has too few tasks, and no line at zero.
- `src/core/storage/costLimitStore.test.ts` and `src/core/orchestrator/costLimits.test.ts`: the cost limit's spend, its 30-day count, the crossing, the card and each of its answers.
- `src/core/core.settings.test.ts`: the first mate changes app and project limits through their catalog actions, task/project/app precedence, and invalid amounts leave the saved limit unchanged.
- `tests/e2e/cost-limit.spec.ts`: the app default, project choices and persistence by keys, plus family spend and a live limit update in task Info.
- `tests/e2e/usage.spec.ts`: a real first mate turn lands in the ledger, and the captain opens Usage in dollars, switches units, filters, opens and closes a model's details and finds the unit kept after a reload, all by keys; over a seeded ledger, Where it went lists the first mate, each project and other work, and See more adds ten tasks at a time by keys, kept across a unit switch and started over by a new period.
  Over five seeded weeks of finished work, Cost per task opens in dollars, its median matches the read, a project and a kind are picked and Escape closes a filter, Values lists every day, and the filters start at All again, all by keys.
  Over the same weeks, Open Wrapped draws the plan's order and only the record's own days, the lead's menu offers only what fits there and a pick swaps the two, each look shows what it has room for with Crew orbit led by Peak crew, Reset numbers restores the order, colors, a name and the period redraw it, Save picture… opens the save sheet in Downloads and writes a 1080 x 1350 PNG where it was pointed while Downloads stays empty, Escape returns to the Wrapped button, and reopening shows the options left there, all by keys.
  With the window's clock in December, the top bar shows Wrapped 2027, Enter on it opens Wrapped, Escape comes back to it as an icon that stays one after a reload, Usage's header holds the Wrapped button and the milestone strip none, a card's Open Wrapped opens the view, and with the clock in November the door is gone; a home with nothing finished shows no door in December.
  `tests/e2e/usage.ts` holds its hooks and the seeded ledgers.
- `tests/browser/usage-cost-filters.test.tsx`: over the same five seeded weeks, Cost per task's Projects and Kinds menus close on a press outside, on opening the other and on Tab past the last choice, stay open for a choice ticked inside, and paint solid where the see-through window gives the section's boxes 55% fills.

## Historical context-shortening records

The recording fix applies to new completed calls only; opening an existing session does not replay or import its saved usage.
Historical recovery requires a separately approved import, not a migration or an automatic rewrite.
A recovery proposal must inventory app-owned saved compaction entries read-only, identify each call by session and entry ID, and verify its task, serving account, requested model and original completion time from saved facts.
Duplicate copies of a session or branch must resolve to the same call identity; a new call with identical usage is still a different call.
Only original reported token categories and cost parts may be imported, with absent categories left unknown and unpriced zero estimates left unpriced.
No model, account, tariff or completion time may be guessed from a task's current settings.
Ambiguous attribution, malformed entries and calls already represented in the ledger must be held out and listed with reasons.
The proposed import must preview affected task, day, model and project totals, retain provenance per call and demonstrate an idempotent second run on a disposable database before approval.
The current ledger has no historical compaction identity, so equal amounts or nearby timestamps alone cannot prove a call is missing or already recorded.
No historical import is implemented or authorized by the live recording fix.

## Reported thinking counts

Pi's optional reasoning count crosses the shared turn event and is stored in `usage_events.reasoning`.
It is already part of output tokens, so existing category totals and price calculations never add it again.
Missing remains null in saved records; there is no separate Usage column or historical repricing.

### Operations

Where it went groups a task whose saved deliverable is operation as “Operations”, ahead of its saved kind.
Other tasks retain their saved kinds and labels, including past lookups; no kind or usage ledger row is rewritten.

## Amazon Bedrock

Amazon Bedrock records usage per model and account using the built-in agent's listed prices.
Its row in Intelligence says it is billed by use on the AWS account (`BEDROCK_BILLED`), and its month follows as every pay-per-use row's does ("A pay-per-use account's month").
Requests refused before inference write no record, so they do not change the estimate.
The estimate covers only work Infinitary records, not other AWS users, credits or charges; the AWS bill is final.

## A pay-per-use account's month

An account Infinitary reads no allowance for and that bills by use says on its row in Intelligence what it spent this calendar month (INF-9941's plan, part 1): OpenRouter, Amazon Bedrock and each custom connection without an allowance reader (`rowSaysMonth` and `spendParts`, `src/renderer/src/accounts/accountSpendWords.ts`, drawn by `SpendLine`).
The phone's Intelligence page adds the same words to a signed-in row's state line (`phonePages.ts`); it draws no custom connection's month.
`UsageStore.monthlySpend` reads every account's records from the first of the local month to now: the sum of the records `PRICED_RECORD` counts as priced, as Usage and the cost limit read them, null when none is priced, and how many records had no price and how many reported no token counts at all.
Its store keeps the last read and adds to it only the records written since and the records it held, dated after that read, that have come due since, so an allowance refresh reads the new records, never the whole month again, since a whole month's read holds the main thread for as long as the month's records take to read from disk.
It reads the whole month at its first read, when the month's first moment moves (a new month or another time zone), when the clock goes back and when the ledger's newest record precedes the last one it held; a read inside a write that may still roll back keeps nothing.
The home adds that list to each allowance snapshot it stamps (`QuotaSnapshotView.spend`, `homeQuota.ts`), so it is as fresh as the last allowance reading, every five minutes or on a Retry (`REFRESH_INTERVAL_MS`, `quotaService.ts`), and opening Intelligence shows the last one.
The home books a computer's placed turns on the account that computer bound (`docs/helper.md`, "Its own sign-ins"), so a connection's copy on a computer that runs work reads its month from the home's list too; a computer's own snapshot carries none.
The line gives the estimate in dollars, "No estimate this month" when nothing was priced, and "Nothing recorded this month" with no records; it counts the replies with no price and those with no tokens, and never reads either as free.
A custom connection's model that neither the person nor the catalog prices for input or output is `unpriced` in its view (`customApiAccounts.ts`); the line names it, or counts several, and on a connection whose prices are edited here its **Add prices** button opens Edit with that model's Name and price open and its first price focused.
A connection a file or the first mate's computer defines keeps its prices locked, so its line names the model and offers no button.
The estimate is a guide to what the work cost, never the provider's bill.
A month spending budget takes this same read; a day or week budget reads the same sum over its own period, from its start each refresh, at most seven days of records (`UsageStore.spendBetween`); the row adds what it spent of the budget (`docs/quota.md`, "A spending budget").
