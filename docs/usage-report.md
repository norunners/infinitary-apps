# The usage report

Infinitary reports every provider's usage from its own ledger to the collectors a company or a person points it at, so a team's monitoring shows Infinitary's work instead of $0.
Each destination gets one format, and nothing is ever sent in two formats.

| Piece | Where |
| --- | --- |
| The destination shape and the sender | `UsageReportDestination`, `UsageReporter` (`src/core/usageReport/usageReporter.ts`) |
| The company's Claude Code setup as a destination | `companyDestination`, `companyUsageDestinations` (`src/core/usageReport/companyDestination.ts`) |
| The bodies as OTLP protobuf | `otlpProtobuf` (`src/core/usageReport/otlpProtobuf.ts`) |
| OTLP/gRPC to a collector, shared with Claude's forward | `grpcCollector` (`src/core/claude/otlpGrpc.ts`), `collectorChannel` (`src/core/claude/claudeReporting.ts`) |
| The person's reporting connection, and both destinations together | `usageConnection`, `usageReportRoutes` (`src/core/usageReport/usageConnection.ts`); its row, `UsageConnectionRow` (`src/renderer/src/settings/UsageConnectionRow.tsx`) |
| The two formats, from ledger rows and heard turns | `claudeCodeBodies`, `standardBodies`, `callSpan`, `wordsAttributes` (`src/core/usageReport/usageReportFormats.ts`) |
| A turn's prompts and replies, from its session records | `SessionWords`, `appSessionWords` (`src/core/usageReport/sessionWords.ts`), over `sessionOffsetAfter` and `sessionEntriesBetween` (`src/core/storage/sessionReader.ts`) |
| The rows it reads | what `UsageStore.record` answers it wrote (`docs/usage.md`, "What the ledger records") |
| Where it is built and hears turns | `homeUsage` (`src/core/storage/homeUsage.ts`), `EventSeam.attachUsageReport` (`src/core/eventSeam.ts`) |
| Its place on the outbound list | `docs/architecture.md` §1, "Usage report destinations" |

## Destinations

A destination is one place the report goes, with exactly one format, each signal's protocol (OTLP/HTTP with JSON, the default, or with protobuf, or OTLP/gRPC) and address (the full OTLP/HTTP address, or the collector's origin for gRPC), each signal's time limit, the headers it asks for per batch, and its own resource attributes (who and which team, as the company set them).
Its source owns where it comes from and which format it was saved with: a company's Claude Code reporting setup defaults to Claude Code's format, a connection the person adds to the standard one.
A destination may send its own way (`post`), as the person's connection does through Secrets.
With no destination, the reporter keeps nothing and sends nothing.

The company's Claude Code reporting setup (`docs/usage.md`, "A company's Claude Code setup") is one destination in Claude Code's format.
It takes the setup's per-signal protocols, addresses, time limits (`OTEL_EXPORTER_OTLP_TIMEOUT` and its signal forms, ten seconds by default) and certificate files, its headers (the header command's included, through `companyHeaders`), its `OTEL_RESOURCE_ATTRIBUTES` and `OTEL_SERVICE_NAME`, and the email of the person's own Claude Code login (`claudeLoginEmail`).
An administrator's managed setup comes first (`readManagedReporting`): Claude's own client reports there itself, and every other provider's calls go there too, from the managed tier's reporting keys laid over the launch environment and its own header command; a managed policy helper, whose answer is never known here, leaves it out.
Otherwise the person's own setup is the destination only where the receiver passes Claude's records on to it.
The setup is read again at most once a minute, when the reporter asks.
Settings → Usage names this destination's host as where the crew's usage goes, whichever protocol the setup names (`reporting`).
Each send's answer counts toward the collector's run of failures beside the receiver's forward (`recordCompanyAnswer`), so the line warns that the crew's usage is not reaching a collector of the person's own setup that keeps refusing, even while no Claude work runs (`docs/usage.md`, "What a person sees").

## The person's reporting connection

A person adds one reporting connection beside the cost limit in Settings → Intelligence: an OTLP/HTTP address, the headers the tool asks for, and which tool reads it, the standard format by default or Claude Code's.
Save is the consent to send there, so reporting starts once saved and nothing asks again; Remove stops it, drops what waits and forgets the headers.
The address is reached the way an MCP server's is (`docs/integrations.md`): its network class is read from every DNS answer on Save (`classifyCustomApiAddresses`) and held on every send (`guardedMcpFetch`), plain http only reaches a tool on this computer, an https address is checked against the computer's trusted list as a company setup's collector is (`computerRoots`; `docs/usage.md`, "Certificates"), so a collector on a company's own certificate authority that this computer trusts takes the connection too, and a signal's own address, such as `…/v1/traces`, saves as the base it sits under.
Header names and values follow a custom API's rules (`assertCustomHeaders`).
Each header value is a hidden Secrets entry marked as the connection's (`consumer` `usage-report`; `docs/secrets.md`, "App sign-ins"), and `userData/usage-connection.json` keeps only the address, its network class, the format, each header's name and reference, and `words` while prompts and replies are on.
An edit at the same address keeps a header whose value is left blank; a new address takes every value again.
A save that changes the address or the format drops what waits, which was built for the old one, and so does one that turns prompts and replies off, so words already gathered are never sent; an edit of the headers alone keeps it, and it leaves with the new headers.
A computer without Secrets saves a connection only without headers.

The connection batches for ten minutes rather than five seconds, merging the reporter's batches into one request per signal, because every send with headers is one brokered use, and each use writes a line to Secrets' history, which is kept until the person deletes it; at quit the app waits for the last sends, the reporter's and then the connection's, for at most five seconds in all (`QUIT_SEND_MS`), so a collector that answers gets what waited and one that never answers holds quit no longer.
Its broker (`usage-report`) declares `signIn`, binds the saved address and each signal's body by digest, applies the headers inside Secrets and answers each signal's HTTP status; a body never reaches the journal.
A connection without headers sends through the same guarded fetch with no use.
A connection in Claude Code's format also carries Claude's own work, from the ledger rather than Claude's records (`claudeFromLedger`), since nothing passes Claude's records on to it; those rows have no line or commit counts.
Each record carries the person's Claude Code sign-in email as `user.email`, in either format, when this computer has one, so a tool's per-person view counts their work; the email is read again every minute.
Prompts and replies go only when the person turns on the connection's switch ("Prompts and replies").

When the company setup (`companyDestination`) already sends to the same host, over whichever protocol it names, the connection sends nothing there, so a tool never counts the same work twice.
Hosts are compared by name without the port, since one collector often listens on two.
Settings → Usage adds a line naming the connection's host (`reporting`'s `connection`).
When a send does not get through, the line turns to a warning that the crew's usage is not reaching that host and why (`refusal`, `reporting`'s `connectionRefusal`): the collector could not be reached, the connection could not be made secure, which asks the person to have this computer trust a company's own collector and reopen the app, since the computer's list is read once per run, or it answered with a refusal, which points at the address and headers.
It warns from the first such send, unlike a company setup's line, because a failed send already lost up to ten minutes of usage and the next try is ten minutes away; the next send that gets through, a save or Remove brings the plain line back.
Each signal's answer, a collector that never answered included, comes back through the broker, so a send with headers says why as one without does; the signals after one that got no answer share its failure rather than each waiting out its own time limit.

## The two formats

Both are written from the same ledger rows, so every number equals Settings → Usage.

- **Claude Code's format**, for a company whose panels read Claude Code's own reports.
  Claude work is Claude's own records, passed on unchanged; the reporter never repeats a row whose provider is the Claude client (`anthropic-claude`), so nothing is counted twice.
  Every other provider's calls go under Claude Code's names: `claude_code.cost.usage` in US dollars, `claude_code.token.usage` by `type` (`input`, `output`, `cacheRead`, `cacheCreation`), and a `claude_code.api_request` log event with the model, the four token kinds and `cost_usd`.
  Each carries a `provider` attribute, so a panel that checks spend against Anthropic's bill filters by it, and `user.email` from the person's own Claude Code login when there is one, as Claude's records do, so a per-person panel counts that person's other work too.
- **The standard format**, OpenTelemetry's conventions for AI calls at version 1.37.0, pinned on every scope's schema address because those names are still marked in development.
  All work, Claude's included: `gen_ai.client.token.usage` as a histogram by `gen_ai.token.type`, provider and model, and `infinitary.cost.usage` in estimated US dollars, since the conventions define no cost.
  The conventions name only `input` and `output` token types; cache reads and writes go as `cache_read` and `cache_creation` rather than folding into input, because a provider's input count may or may not include them.
  Traces hold one `invoke_agent` span per first mate or crewmate turn, a `chat {model}` span per ledger row, a child of its turn or a trace of its own for a call outside any turn, such as a reply check, and an `execute_tool {name}` child span per tool run; context shortening and provider retries are not tool runs.

Every metric, event, model call span and turn span is grouped by `infinitary.role` (`firstmate`, `crewmate` or `other`) and the task's saved kind of work (`infinitary.work_kind`); a tool run's span carries the tool's name and call id.
Nothing carries a task title or project name, and only a connection with prompts and replies on carries words.
`service.name` is `infinitary` unless the destination's own attributes name another.
Metrics are delta sums: each batch says only what it adds.

A session ends a step per model call, so a turn is not one session step: it opens at the session's first words or tool run and ends where its owner settles it, when the first mate is no longer busy or a crewmate's task is no longer running; a crewmate step that failed marks its turn failed, while the first mate's failed steps are not broadcast, so its turn is never marked failed.
The ledger keeps no call timing, so a model call's span runs from the previous call in its turn, or the turn's start, to the moment the call was recorded.
A turn that never ends, such as a session that crashed, is forgotten after six hours; a task that finishes ends its open turn.

## Prompts and replies

The person's connection has a switch, off by default, that adds each turn's prompts and replies; a company setup never gets them, whatever the switch says.
With it on (`words` on the destination), each first mate or crewmate turn carries what its task's session records wrote after its previous turn ended, read through the one session reader, so every provider's turn reads alike: Pi's session file, the app's copy of Claude's transcript, or Claude's own file while it holds more than that copy (`crewSessionFiles` for a crewmate, `seatSessionFiles` for the first mate, whose own file is the copy written last across every Claude account's folder, `newestClientTranscript`), since Claude's client writes a turn's tail after the app copied it and a first turn can end before any copy exists.
The words are the prompts and steers the session was sent, and its replies' text and tool calls with their arguments; never its thinking, its instructions or a tool's result, and never Claude's own queued notices or interrupt lines.
A turn with no task (`other`) carries none.
Nothing written before the switch was seen on is read: a task's first turn after that starts there.
Keys and passwords the observer's redaction recognizes (`redactObserveText`, `redactDeep`) are hidden before any cut; then each text part longer than 8,000 characters keeps its first and last 4,000 or so, since a served prompt puts the app's context first and the words a person typed last, and each call's arguments are cut at 2,000 as JSON, a longer one going as its cut JSON text, so ten minutes of turns stay within what a collector takes in one request.

- **The standard format**: the turn's `invoke_agent` span carries `gen_ai.input.messages`, the prompts, and `gen_ai.output.messages`, the replies with their `tool_call` parts and a finish reason, each a JSON string as the conventions allow on a span.
  Each is at most 32,000 characters: the prompts keep their first messages and the replies their last.
- **Claude Code's format**: `claude_code.user_prompt` with `prompt` and `prompt_length`, `claude_code.assistant_response` with `response`, and a `claude_code.tool_result` per call with `tool_name`, `tool_use_id`, `tool_input` and, when the turn heard the call run, `success` and `duration_ms`, as Claude Code names them.
  A turn read from Claude's transcript goes there only where Claude's own work does (`claudeFromLedger`), so nothing repeats what Claude's own client reports.

A turn's words are read five seconds after it ends, since its session writes its last lines, and the app's copy of Claude's transcript catches up, at the turn's end; a destination with words gets that turn's span a batch after the others get it plain, and the app reads every ended turn's words as it stops.
Each session file keeps where the last turn's read stopped, so a long session is read back from its end once, then only by what each turn appended.
A saved switch is ignored by a build without it, which sends no words.

## Sending

The reporter runs on the computer that keeps the ledger, whichever computer the session ran on.
A batch goes five seconds after its first row or span, as Claude's client batches its own reports, and once more as the app stops.
Each signal is one request in its destination's protocol, with the destination's headers, over connections kept open between batches: an OTLP/HTTP post of JSON or protobuf (`application/x-protobuf`, written by `otlpProtobuf`), or one unary OTLP/gRPC Export call carrying the same protobuf message.
Redirects are not followed, and a request gives up after the destination's time limit for the signal, ten seconds unless its source names another; a gRPC call sends it as `grpc-timeout`.
The protobuf comes from a table of opentelemetry-proto's field numbers rather than a generated package; a body field the table lacks throws, so it is never sent silently wrong, and that batch drops with a log line.
A secure signal the reporter posts itself, to a company setup's collector, goes the way Claude's forward sends to a company collector (`collectorAgent`, `postOtlpHttp`; `docs/usage.md`, "Certificates"): with the certificate files its source names for it, or else checked against the computer's trusted list, so a collector on a company's own certificate authority, or one that takes only client certificates, gets every provider's work as it gets Claude's; a relative file path resolves against the folder the app runs in.
The kept connections are made again when a certificate file changes, even at the same path, so a certificate renewed in place is sent from the next batch; the old connections close once idle, so a batch in flight on one finishes.
A refused or unreachable destination drops that batch with one log line naming its host and the HTTP status or gRPC status code, and the failure (`secure-connection` where the connection could not be made secure), never a header value, and the person's connection says so in Settings → Usage too ("The person's reporting connection" above); recording a row never waits on the network.
Nothing is retried, so a batch never reaches a collector twice; the ledger and Settings → Usage keep every row.

Over gRPC (`grpcCollector`, on the `@grpc/grpc-js` package, which Claude's forward uses too), each destination signal keeps one channel to the collector's origin: it disconnects after 30 seconds with nothing to send, never holds the app open, and is made again when the address or a certificate file changes, as the HTTP connections are.
A secure origin is reached with the same certificate files and trusted list as OTLP/HTTP, and an address with no scheme is secure unless the setup's `OTEL_EXPORTER_OTLP_INSECURE` is `true` (`docs/usage.md`, "Certificates").
Headers go as lowercase gRPC metadata; one HTTP/2 forbids or gRPC sets itself (such as `connection`, `host`, `te` or `content-type`), or one gRPC metadata cannot carry, is left out with one log line naming it, never its value.
The calls name `infinitary` as their user agent and follow the proxy settings gRPC reads from the environment (`grpc_proxy`, `https_proxy`, `no_grpc_proxy` and their kin). grpc-js keeps only a failed connection's message, never its code, so a secure origin's failure is called `secure-connection` when that message names a certificate or the TLS handshake, and `unreachable` otherwise.
