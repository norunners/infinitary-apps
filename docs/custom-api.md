# Custom API connections

## Accepted contract and delivery

FI3-337 consolidates the captain's FI3-327/FI3-334 choices.
The feature supports public, private/VPN and local HTTP/HTTPS, with connection-scoped organization CA approval for private HTTPS.
FI3-1312 (captain's direction A) removed the questions an address already answers: the network class is read from the address on Save, Save is the approval to send to the address it shows, and Save checks everything.
A server that needs no key gets none, wherever it is: an empty key field means no key.
FI3-974 adds the person's own extra request headers (captain's choices: one row per header, a Secret switch on each, stored beside the key, and headers may stand in for the key); "Extra request headers" below.
FI3-485 extends HTTP to public addresses (captain chose direction B), behind independent unencrypted approval and a stronger public-internet warning.
Chat Completions, Responses and Anthropic Messages are explicit protocol choices.
Anthropic Messages (FI3-1754) runs Pi's own Anthropic adapter through the same guarded transport: `POST {base}/messages` with `x-api-key` and `anthropic-version: 2023-06-01` (fixed keys send no `Authorization`), and `GET {base}/models` the same way; token commands send both credential headers as described below.
The base address ends in `/v1` like the others, and Pi's adapter is given a base without it because it appends `/v1/messages` itself.
Responses defaults to `store:false`; only connection-specific retention consent can permit omission, never `store:true` or server-saved continuation.

The complete connection flow is exposed from **Intelligence → Add account**, first setup and a connection's **Edit**, using the same bounded, focus-contained dialog (`CustomApiDialog`); Escape closes the dialog alone, not Settings around it.
The same form adds a connection for a computer that runs work, from that computer's Add account row (`docs/helper.md`, "Its own sign-ins").
The form is drawn here and that computer reads the address, checks each model and keeps the key; this Mac keeps no copy.
A connection saved there shows Edit and Disconnect only, and never offers the first mate's own model.
A connection here can also be used there, keeping its settings in step ("On other computers" below).
P1's guarded transport remains the only custom request boundary; P2–P4 add its account, model, lifecycle, scoped certificate and Responses integration.
Built-in providers and the person's `models.json`/auth configuration are not repointed.

A named connection receives an app-generated `fm-custom-<16 hex>` provider identity and its own account.
Model names and addresses are data, never paths.
The account owner writes one unencrypted private `custom-auth.json` under 0700 account directories with mode 0600.
Pi receives only an in-memory availability marker, never the key, ambient credentials or connection-owned auth/model files.
The provider-name pattern is reserved for app-owned connections.

## P1: guarded transport

`src/core/pi/customApiPolicy.ts` owns canonical base addresses, network classes, literal bearer validation and safe errors.
`customApiTransport.ts` owns the actual native Node HTTP/HTTPS requests, without mutating global fetch, agents, proxy settings or trust.
A transport captures one destination and credential source; there is no address/key setter and no credential getter.
Constructing one sends nothing.
`close()` is terminal, cancels DNS waits, aborts requests/streams and releases the captured key.
This is a transport lifetime, not the account Pause policy.

- Public mode accepts publicly routed HTTP/HTTPS; private mode accepts private IPv4, unique-local IPv6 and shared-address VPN HTTP/HTTPS.
  A DNS change into another class is refused.
  Local mode permits hostnames as well as the exact `127.0.0.1` and `[::1]` literal forms; every request must resolve only to loopback addresses, and a later DNS change outside loopback fails closed.
  The name remains the HTTP Host and TLS identity, so a local server can route by its own name without a Host override.
- Nobody chooses the mode: `readCustomApiDestination` reads it when a draft is prepared, from every DNS answer of the address's name, or from the literal address (`classifyCustomApiAddresses`).
  All answers must fall in one class; answers in two classes, a forbidden range or no answer at all are refused as `destination`, and a name that does not resolve as `network`.
  The class read is stored with the connection and held on every request as an explicit choice was.
  A same-address edit keeps the class the connection was saved with, including one chosen explicitly before FI3-1312, and a changed address reads its own.
  A name that later resolves into another class fails closed, as before.
- A refused name says what DNS answered (`answers` on `inf:accounts:custom:address`, each with its kind: this Mac, the organization's network, the public internet or reserved), and the form names them in its sentence.
  A proxy app's stand-in answers (198.18.0.0/15 in fake-IP mode) or a DNS filter are the usual cause of a reserved answer for a public name.
- The person may make an exception for that one address (INF-3100's follow-up, captain's choice): a checkbox under the address, off by default, offered only for a name whose every answer stays clear of this computer, the unspecified address, link-local, multicast and the known metadata services, directly, IPv4-mapped or through NAT64.
  Save then sends `addressException`, the canonical address shown, and the owner refuses an exception for any other address or for a literal address.
  An excepted connection is held as the public class, and every request checks its answers against that same never-excepted list instead of a class.
  The connection's block shows **Address exception**, the line under the address reads "Exception made for this address", and Edit keeps the checkbox ticked for that address; unticking it on a same-address edit holds the connection to its class again.
  A computer that runs work without this change ignores the field and keeps refusing the address.
- The full base path/port are preserved; no `/v1` is invented.
  Operation URLs return a suggestion for confirmation.
  Credentials, queries, fragments, backslashes, dot segments, repeated inner path separators and encoded/non-ASCII paths are refused conservatively.
  This first boundary deliberately does not support encoded or non-ASCII base paths; a future relaxation requires unambiguous normalization and tests, not bypassing approval.
- Every request validates **all** DNS answers (including mapped IPv4) before connecting, hands native lookup only those checked IPs and uses a fresh connection.
  One checked IP keeps an explicit address family; several go to Node's own multi-address connect, which tries the next checked IP when one refuses or does not answer within Node's attempt timeout.
  So `localhost` reaches a server listening on `127.0.0.1` alone even when its first answer is `::1`, and the other way round.
  The request is written only on the connection that answered, so nothing reaches an address that refused.
  The original host remains the HTTP Host and TLS verification identity.
  No DNS retry, redirect, proxy, alternate endpoint or ambient credential is used: another checked IP of the same answer is not an alternate endpoint.
- Link-local, unspecified, multicast, reserved/documentation/transition ranges and known metadata-service addresses are refused.
  This cannot identify every internal service or protect against a malicious approved server.
- HTTPS explicitly uses Node's bundled normal roots with hostname/chain/expiry checks.
  Ambient extra roots and global-agent modifications do not grant approval.
  Private HTTPS may append explicitly reviewed, locally supplied public CAs to this transport only ("Organization certificates" below).
  Private keys, remote downloads and client certificates are refused.
  There is no certificate bypass.
- The only request operations are `models` and `model/info` (GET), `chat/completions`, `responses` and `messages` (POST).
  Callers cannot supply request headers or an alternate URL; the only extra headers are the connection's own, captured at construction ("Extra request headers" below).
  A no-key connection sends no Authorization header of its own, in any mode.
  A bearer key is printable ASCII, at most 8 KiB, without outer whitespace; shell/environment-looking values stay literal.
  No auth file, environment lookup or other account is read.
- A generation request may carry 1 MiB plus six bytes per token of its model's documented context (FI3-563), plus the encoded pictures it sends, so a large-context model is never cut off at a fixed size first.
  That bound is a connection size limit, not a token estimate: a tool call's arguments travel as JSON text inside JSON, which at most doubles them, and the 1 MiB covers the model name and fixed fields.
  A larger request is refused as the context overflow before anything is sent, so a rolling session can shorten the chat and retry.
  Whether the request fits the model's context window is left to the server and to compaction, not decided before anything is sent.
  Listing is bounded by 15 seconds and a 1 MiB reply, and each connection-check request by 60 seconds, including DNS and streaming, and a 1 MiB reply.
  A real turn's request (FI3-490) runs as long as the server keeps sending.
  It is cut off after five minutes without a reply byte (`stalled`; Pi's own HTTP idle default, which also covers the wait for headers), after one hour in all (`timeout`) or past a 64 MiB reply (`oversized`).
  Crewmates have no other time bound on a request; the first mate's own five-minute request bound (`docs/firstmate-runaway-hardening.md`) still applies on top.
- A reply, in a check and in a real turn, ends at its end event even when the server keeps the connection open (`guardFrames`): Chat's `data: [DONE]`, or its finish reason once the usage Pi asks for has arrived, in the chunk or its choice; Messages' `message_stop`.
  The reader then lets go of the connection, so a gateway that holds it open no longer keeps a check waiting for its bound or a turn for its five silent minutes.
  The reply ends there only when nothing but blank lines follows the end event in what has arrived; a Chat server asked for no usage ends at `[DONE]` or the connection's close, and a Responses reply ends at the connection's close.
  A slow/abandoned reader applies backpressure and is cut off by the same limits.
  Caller abort and terminal close apply before DNS completes and during streaming.
  Stream cancellation destroys the native request.
  Fixed keys have no automatic retries; token commands have the one 401 renewal described below.
- Redirects, 401 key rejection, 403 access refusal, 404 path/model and 429 rate limit are translated before their bodies are read, and a 429's only header read is Retry-After: whole seconds or a date to come, kept as `retryAfterMs` on the error and on the checked model (`customRetryAfterMs`).
  A generation request's other server failure is read only far enough to tell whether it is a context overflow, at most 16 KiB, and the text is then discarded.
  An overflow becomes the context refusal a rolling session already compacts and retries on, and any other wording stays a server failure.
  A 4xx among them is a refusal, and it also keeps the server's own reason, read from a JSON error's message or a plain-text body: one line, without control or direction marks, cut to `CUSTOM_API_REASON_MAX` characters, and dropped whole when it or the reason it was cut from carries the key, a token or a secret header value, raw or JSON-escaped (the transport's echo guard).
  A checked model carries the answer's HTTP `status` and that `reason` beside its `category`, never in the error's message (`custom-check-refusal-reason.md`).
  A model-list error is not read.
  Raw network/TLS errors and abort reasons are also discarded, without a raw `cause`.
  Successful replies expose only a validated JSON/SSE content type, not arbitrary headers, links or request IDs.
  Success content remains untrusted; a hostile server can disguise a key in generated output.
  Trust in the operator/model remains required.

## Setup, models and selection

1. The form asks for a name, the full base address, **Connect with** (an optional masked key or a token command), the protocol, optional **Extra request headers** and the models.
   There is no network question and no no-key checkbox.
   A live line under the address reads "Sends to (canonical address) · (network)" (`inf:accounts:custom:address`, DNS only, nothing sent to the server).
   Before the first answer its place is held blank and one line tall, so a one-line answer does not move the plain HTTP approval under it; after that, a changed address keeps the earlier answer's words until its own answer comes.
   On Edit at the same address the key field reads "Saved key kept · type to replace", beside **Remove saved key**; an empty key there keeps the saved one.
   Each model row has its check status, ID, context and output tokens, Reasoning profile, Cache retention and a remove button.
   A folded **Name and price** part under it takes an optional display name, four prices in US dollars per million tokens (input, output, cache read, cache write) and a **Free** switch that sets all four to zero (INF-6581's plan, piece 1); it opens on its own when the line already states one.
   **Fetch from server** lists the server's models above the lines; picking one adds its line with the limits the server states, and **Add by hand** adds an empty line.
   A listed model already added shows a check mark, and pressing it again removes its line.
   Above the listed models, **Filter models** narrows the list to the IDs that hold the typed words anywhere, ignoring case, beside a count of how many it shows ("12 of 41"); **Add N shown** adds a line for every shown chat model not yet added, each with the limits the server states, and reads **All shown are added**, disabled, when none is left, putting the keyboard on the filter.
   Escape in the filter while it holds words empties it and keeps the form open; the next Escape closes the form, as the app's other searches do.
   Unknown/zero limits block checks and use rather than inventing limits.
2. Save, with the address shown above it, is the approval to send the key, headers and content there: the form passes the displayed canonical address as `approvedDestination`, and the owner refuses any other.
   There is no Review step and no general approval checkbox.
   Plain HTTP keeps one checkbox under the address, remembered for that address; organization certificates appear when Save fails on an untrusted certificate in the organization class, with their own approval; Responses storage keeps one checkbox.
   An approval holds for the address it was given for: a changed address asks again, and the form's one-press /v1 correction keeps it.
   Key input stays in the form until the dialog closes.
3. Save runs four stages and stops at the first problem (`inf:accounts:custom:connect`, then `check` per model, then `save`).
   It checks the form, sending nothing; it reaches the server, reading the network, preparing a draft and reading the model list; it tests the models several at once ("Checking several models at once" below), with progress on each line and a count of finished models beside Save, such as "Checking 14 of 40"; and it saves checked and returns to the list, where first setup then asks which model the first mate answers with.
   Save tests only the models whose check no longer counts (INF-8364's plan, part 1).
   On an edit at the same address, or a retry after a failed Save, the owner keeps the credential revision while the key, the no-key choice, the token command and every secret header value stay as they were, keeps the storage revision while the storage choice does, and carries each saved check from the saved connection or the failed Save's draft whose model line still sends what it checked.
   `customModelProofMatches` then decides each model: an added model is the only one tested, a removed one costs nothing, a changed size, reasoning, cache or pictures setting tests that line alone, and names, prices and compaction test nothing.
   A changed key, token command, secret header value, address, protocol, visible header, certificate or storage choice tests every model.
   Reasoning a check discovered stays on its line when Save retries from that check's draft, as it does on the saved connection.
   A Save that changes nothing on a connection whose every check counts tests every model again, so Save is how a check is retried; until that Save's draft tests a model, a later Save from it, such as after Fetch from server, still builds on the checks it set aside.
   Once that draft has tested a model, a later Save builds on the draft, so a model whose check failed or never ran there is tested again rather than counted on its old check; as Save starts, each line shows Checked only where the prepared draft holds a check that counts.
   A line under Save says how many models Save will test and how many keep their checks.
   A failure keeps the form open and saves nothing, with a plain sentence beside the field at fault: the address (unreachable, redirected, refused, untrusted certificate, or nothing at the path, with a one-press `/v1` when the path has no version), the key (refused, needed, access refused), a model's line (sizes unknown, no tool call, too slow, not offered) or above Save (rate limit, server error, or a refusal with the server's own reason and no advice to try again).
   The line under it asks to fix the marked field only when a field is marked, the marked row when only a model's line is, and otherwise says only that nothing was saved.
   The owner returns each failure as a closed category (`customApiFailureSchema`, and `category` on a checked model), never text the form parses; `customApiFailures.ts` places it and words it, and no raw state word reaches the screen.
   A 404 is the model's when the model list answered, and the address's when it did not.
   A server with no model list still saves: its models' checks tell.
   After a failure that left model lines marked failed, and no field, one press of **Remove the failing models** removes those lines, so the next Save tests nothing the failed Save already checked.
   After a failure, a quiet **Save paused without checking** saves that attempt's draft unchecked, except on a same-address edit, which only a checked replacement may apply.
4. Listing (`GET {base}/models`) runs only on Fetch from server or Save, which are approvals to send to the address.
   It is bounded and keeps each listed ID with the context and output limits the server states (FI3-412, captain: "most expose all model info via /v1/models including limits and names").
   The limit fields read are `context_length`, `context_window`, `max_context_length`, `max_model_len` and `max_input_tokens` for context, and `max_completion_tokens` and `max_output_tokens` for output.
   They are read on the entry itself or under its `top_provider`, `metadata` or `model_info` object (LiteLLM).
   When none of them states a size, the entry's nested `limit` object (OpenCode's list) gives it: `context`, or `input` when no `context` is stated, and `output`.
   A `{ data: [...] }` reply and a bare list are both accepted.
   A limit that is not a positive whole number is unknown, and so is an output limit that is not below the stated context.
   A bare `max_tokens` is not read; beside `max_input_tokens` (Anthropic's list) it is the output limit.
   When the list answered and states no size for any model, as LiteLLM's `/v1/models` does, the owner asks the same approved address once for `GET {base}/model/info`, LiteLLM's model info, with the list's bounds, key and headers (outside issue #352).
   Each `data[]` entry whose `model_name` is a listed ID gives that model the sizes its `model_info` object states, read by the same fields and rules as a list entry's own; the first entry of a name that states a size wins.
   Only those sizes are read: `litellm_params` and every other field stay unread, and a name the list does not hold adds nothing.
   A missing, refused or unreadable answer leaves the list as it was and never fails Fetch or Save; it neither renews a token command's token nor marks it failing.
   A model typed without limits takes the listed ones; a typed number always stands.
   When a line has neither size, the server was asked (the draft read its list on Fetch from server or Save, or Save marked the line's sizes unknown) and stated none for it (the list, with its model info, holds no size for the line's ID), and its picked profile's catalog entry states a context window and an output limit, with the output below the context, the line offers that profile's sizes, naming the profile and both numbers (`CustomProfileSizes`).
   That holds on every form, the connection file's Approve and the first mate's computer's Use included, since a size the file states is never blank.
   One press of **Use these sizes** fills both fields as typed numbers the person can change, and moves focus to the context field; nothing fills without the press, and a line with either size typed, or whose ID the list sizes, gets no offer, even typed by hand after Fetch from server or with its listed sizes cleared.
   The catalog states the model's own limits, and a gateway in front of it may cap requests lower, so the offer says the server's own limits may be lower, and Save's check is still what proves the line.
   The profile list carries those sizes as `sizes` (`customCapabilityProfiles`); an entry stating only one, or an output that is not below the context, carries none.
   An entry typed `decision` or `embedding`, or whose `capabilities.tools.supported` is `false`, is listed as not a chat model: it shows **Not a chat model** and cannot be picked, by itself or by **Add N shown**, since every first mate and crew turn calls tools and its check could never pass.
   Typing its ID by hand still adds it, and Save's check decides.
   An entry's reasoning levels are read from five fields only: `reasoning.supported_efforts` (OpenRouter), `capabilities.reasoning.effort` (OpenCode and models.dev), each `capabilities.effort.<level>` whose `supported` is `true` (the Anthropic Models API), `capabilities.supports.reasoning_effort` (GitHub Copilot) and a flat `reasoning_levels`.
   Only minimal, low, medium, high, xhigh and max count, kept in that order once each; none, off and any other name mean no level, and so does a list naming only them.
   Listed levels are a suggestion Save checks, never an offered level: only **Find when checking** uses them ("Checked reasoning and cache settings").
   Listing never imports endpoints, headers, executable configuration, prices or any other capability claim.
   It never checks or activates a model, and saving still needs at least one model.
   Startup and Settings never wait for discovery.
5. Discovery, when selected, compares the first reply with up to four short probes before the offered-level check.
   A reply cut short without visible reasoning cannot establish the baseline.
   Each probe has 8 seconds and probing as a whole 32 seconds, so a stalled probe cannot consume the levels' time.
   A model's check uses fixed synthetic instructions and the in-memory `firstmate_echo` tool only: two text requests per offered reasoning level (once with no level when none is offered) followed by an optional tool-picture request, each request first sent with at most 128 output tokens (or the smaller documented output cap).
   Each level's two requests get their own 60 seconds (`CUSTOM_CHECK_STEP_MS`), and so does the picture request, so a gateway that takes 6 seconds a request saves a five-level profile's 11 requests.
   The whole check never runs past one step per level it may test, at least one, plus one for the picture (`customCheckBoundMs`): two minutes with no level, six with five.
   For **Find when checking** the levels counted are the listed ones or Low, Medium and High, whichever are more; its first reply and probes come out of that total, a found way's or listed levels' checks run inside it less one step, and that step is kept for the fallback's second request.
   A check that runs out of time at a level names it as a typed fact (`timedOutAt`: the level, which of the checked levels it was and how many there are), and the row says the model took too long at that reasoning level, such as High, level 3 of 5.
   A bounded check runs a set profile offering none to all five of Low to Max, and Find on Chat and Messages with none to six listed levels, against a gateway silent from each request on, one that never ends its reply from each request on, one taking just under or just over a minute or three quarters of a minute a request, and one taking just under half a minute a request, alone and silent from each request on, on a fake clock (`customApiCheckBound.test.ts`).
   The two text requests must finish valid text/tool/result replay.
   A reply that stops at that allowance having only reasoned (thinking blocks or counted reasoning tokens, with no words or tool call) is asked once more, that request alone, with room to reason: 2,048 output tokens or the smaller documented output cap, inside the same level's 60 seconds; a model that thinks by default spends its first 128 tokens thinking.
   A reply that reasoned to a request whose body carried no reasoning field (no level and no explicit off, `sendsReasoning`), the first try and the retry alike, marks that model **Reasons on its own**, saved beside the check and bound to its fingerprint like the picture result.
   The last sends a tiny synthetic picture of two digits through a tool result; only an exact answer marks that model **Reads pictures**.
   It replays the model's own first reply from the first level that passed, its signed thinking included, so a gateway that requires signed thinking before a tool call reads the picture too; the picture request itself names no level.
   A refused, incorrect or timed-out picture answer keeps the successful text check, so Save still succeeds.
   Cancellation still prevents activation.
   The picture result is saved beside the check, bound to its fingerprint; older picture-less checks remain text-only until the next Save, with no startup request.
   No project files, real tools or first mate prompts are sent.
   Cancellation aborts and prevents late proof/activation.
6. Checked save is **unselected**.
   The Settings list shows one block per connection: name, address, an **Unencrypted** tag for HTTP, a **Token command** tag when selected, status and any token-renewal failure instructions, then Edit, Pause and Disconnect, and one line per model with its status, a **Reads pictures** tag when proved, a **Reasons on its own** tag when its check saw it reason with nothing sent, and a first mate choice; a locked control says why.
   Crew use is set only on the Models board, which shows whenever any model can be placed, a custom API's alone included.
   Paused/unchecked/unplaced custom models never enter fallback/background pools.
   Crew-only placement does not open first setup.
   The existing first mate selector/readiness refresh through the typed `inf:models:changed` push (protocol 1.41), which also refreshes the custom list.

HTTP's checkbox names exposure of the key, prompts, project code and replies, and reply tampering that can direct work on this Mac.
Public mode additionally warns about the public internet; private mode warns that a company name can resolve to someone else's private server on shared Wi-Fi.
Each HTTP row says **Unencrypted**.
Address classes and forbidden metadata/reserved ranges still apply; “any address” means public as well as private/local classes, not a bypass of these protections.
HTTPS remains preferred.

Proof binds canonical destination/mode, opaque credential revision, explicit protocol/profile, model/limits, saved capability snapshot, cache retention, certificates and storage policy.
Relevant edits invalidate it; a failed listing never establishes model departure.
Envelopes count instructions, local history and tools and honor both the role's output cap and documented limits.
These estimates/checks prove interoperability, not model quality, server capacity or absence of truncation.
Every custom turn leaves a Usage record, even when the server reports no counts; unreported categories remain unknown, never zero.
A name or price stated on the model's line wins over the catalog, one price at a time: a price left blank takes the match's, else stays unknown.
Four stated zeros price the model at nothing: its turns record a zero estimate from listed prices, which Usage and the cost limit count as priced (`PRICED_RECORD`), while any other zero stays a price nobody knew.
An exact model-id match in Pi's catalog as this computer knows it (`CustomApiCatalog`: each Pi account's runtime and the custom catalog runtime, with the pi.dev catalog each last fetched, then the bundled list) supplies the model's display name and listed prices, where an entry listing every rate at zero lists none; the first match in catalog order wins if multiple providers list that id.
Only descriptive and price metadata is borrowed on its own: the approved destination, protocol, proven picture input and checked limits remain connection-owned, and a profile's catalog sizes reach a line only through the person's press of **Use these sizes** ("Setup, models and selection").
Pi normalizes input, output, cache-read and cache-write counts and calculates each category once from its listed price.
A presence-only observer restores missing categories to unknown after normalization and pricing; it never invents a cache count.
When input and output are reported without a total, Pi's context-token calculation supplies the compactor's total before unknown category markers are restored.
Reported reasoning tokens remain an optional subset of output in the event and saved usage record, never another token or cost category.
An unmatched id with no stated price, missing counts or missing rates leaves the estimate unavailable; nothing reprices older records.
Allowance remains unknown unless the connection has an allowance reader ("An allowance reader" below).

## Checking several models at once

Save's checks, the first-launch gate's fresh check and the background checks after a connection file or home change check up to four models at once (`runCustomChecks` and `CUSTOM_CHECKS_AT_ONCE`, `src/shared/customCheckPool.ts`; INF-8364's plan, part 2).
An address on this computer gets one check at a time (`customChecksAtOnce`): a server there often serves one request at a time, so a second check would only wait behind the first and spend its own time limit there.
The owner keeps the models whose check is in flight per draft, so a draft takes several checks at once, refuses a second check of a model already checking, and refuses Save while any check runs.
Each check keeps its own time: 60 seconds for each reasoning level it tests and 60 for the picture request, within its own whole bound ("Setup, models and selection").

- Save still goes past a model's own failure and stops every check at an address or key failure, and the gate's fresh check stops at its first failure: once a stopping failure is final no check starts, the checks in flight finish and report, and Save shows the first stopping failure.
- A refusal for rate limits (429) drops the rest of the run to one check at a time, waits as its Retry-After says once the checks in flight end, at most 60 seconds and 60 when it names none or cannot be read, then tries that model once more; a second refusal is that model's result.
- A model whose check ran past its time limit while another check was in flight is tried once more alone, after the other models, before it is reported too slow.
- A line still waiting for its second try when a stopping failure ends the run goes back to how it was before Save.

The pool's rules are checked by a fixed-seed property test over generated runs of outcomes and finishing orders (`src/shared/customCheckPool.test.ts`), and the owner's by `customApiParallelChecks.test.ts`.
A computer that runs work takes several checks of one draft at once only once it lists `custom-checks-at-once`; the home sends an older computer's checks one at a time (`DeviceSignIns.custom`).

## Token commands

**Connect with → Token command** replaces the fixed key with a command the person types in the connection form.
The command may use any syntax the system command interpreter accepts, including pipes and chained commands.
Save and Fetch from server show the full command and approve running it on the computer that keeps the connection, with the person’s access, as well as sending its token to the displayed address.
The command runs from that person’s home, not a project, with `hostEnv()`; it is unrestricted code, not a sandbox or protected Secrets recipient.
No project file, model reply, discovery list or Claude settings supplies this command.
Changing it or its interval creates a new candidate and requires the existing checked replacement flow.
The private connection record keeps command settings, never the produced token, and the view returns those settings for Edit.
Commands should obtain credentials rather than contain literal tokens themselves.

`customApiToken.ts` owns each transport’s in-memory token, expiry and shared in-flight renewal.
Before a request, an absent or expired token runs the command; **Refresh after (seconds)** defaults to Claude Code’s five-minute interval and accepts the lifetime the token issuer specifies.
The command may run for ten minutes, as Claude Code’s helper does; stdout is bounded by the existing 8 KiB bearer contract plus a line ending, validated as one token, and stderr and raw child errors are discarded.
It receives no input, so an expired corporate sign-in must be renewed outside Infinitary.
A 401 before a successful response runs it again and retries that identical request once; a second 401 fails safely, and a 403 never triggers renewal.
The optional `model/info` request is the exception: its 401 neither runs the command again nor retries, since the model list just took the same token ("Setup, models and selection", item 4).
Simultaneous requests share renewal and do not renew a token another request already replaced after a refusal.
A caller’s cancellation stops its wait, and Disconnect closes the transport, stops everything the command started (its process group on macOS and Linux, its whole tree through taskkill on Windows, `runBoundedCommand`) and clears tokens.
It runs with no console window on Windows.
A command’s detached children are not contained by this lifecycle.
No failed command falls back to a saved key or another account.

A command token on Anthropic Messages sends both `x-api-key` and `Authorization: Bearer`, matching Claude Code; the other protocols send bearer authorization.
A fixed Messages key continues sending `x-api-key` only.
The transport guards the current token and tokens used by running requests through response completion, failure or cancellation.
It also guards the last three retired tokens for 60 seconds after retirement or their last running request ends, whichever is later.
Expired history is removed by a timer, and fast rotation evicts older history without evicting active-request tokens.
Only this bounded window catches a later reply echoing a retired token; it does not retain all historical credentials.
The saved connection’s row reports a command failure with instructions to renew the organization’s sign-in or edit and save the command again.
Commands are approved by Settings, not a protected Secrets approval, and their output never enters Pi authentication state, Settings, task records or Diagnostics.
A home receiving a command from a view, and a work computer, must be on major 16 or later or advertise `custom-token-command` before a token-command connection is forwarded to it.

## An allowance reader

A connection on **Connect with → Token command** may also have an **Allowance reader**: a command that asks the hub how much allowance is left and prints one reading in the JSON Claude Code access's reader prints (`docs/quota.md`, "An allowance reader"; INF-8894's plan, part 2).
The field sits under the token command, with the same See the JSON format link, and Save shows the whole reader beside the token command and approves both; the owner refuses a reader on a connection with no token command (`CustomApiAccountOwner.prepare`), and the form offers none there.
The reader is kept with the connection's input (`CustomApiInput.allowanceReader`, additive) and returned in its view for Edit; it is no part of a check (`credentialOf`), so changing or removing it asks again and checks no model, while a Save that changes it is not an unchanged Save (`namedLinesOf`).
A Save that changes it reads that connection's allowance at once (`AccountVault.onAllowanceReaderChange`, `HomeQuota.readerChanged`), on the home and on a computer that runs work alike.
It runs, and its reading becomes the connection's row, exactly as an access account's reader does: the same runner, limits, five-minute interval and outcomes, with the connection's own provider id as the row's provider (`ownAllowance`'s `accounts` and `resolve`).
Without a reader, the block says what the connection spent this calendar month, names a model with no price and offers **Add prices** (`docs/usage.md`, "A pay-per-use account's month").
The connection's block in Settings, Intelligence then shows a Reader tag, the reader's windows and their age, and the reader's failure words while a run gives no reading (`CustomApiAccountsSection`, through `rowView`).

With a reading, a connection on the first mate's computer has its models join the home's quota catalog (`readerCustomModels` in `src/core/quota/homeQuota.ts`, `allowanceRowProviderOf` in `src/core/quota/catalog.ts`), so routing ranks them as measured, as any subscription's; without a reader, a connection with a spending budget is measured by its budget instead ("A spending budget" below), and one with neither, or before its first reading lands, stays models no allowance is read for (`docs/routing.md`).
A computer that runs work reads its own connection's reader and tells the home the row, which Settings draws under that computer with the same Reader tag and reading (`CustomAllowance`); routing ranks that connection's models on that computer by the row, as its own catalog (`computerPool`) reads that computer's allowance rows.
A turn the connection's server refuses with a 429, which the transport translates to a rate-limit failure (`customApiStream`, `CustomApiAccountOwner.onLimitRefused`), asks the reader at once and holds the account exactly as a refused access turn does (`OwnAllowance.limitRefused`): only a reading taken after the refusal counts, and only an account-wide window at 0% holds it.
An enabled connection on the home with a token command and no reader appears on the first mate's allowance line (`customTokenConnectionsWithoutReader` in `src/core/quota/homeQuota.ts`), so the first mate offers once to have a crewmate write its reader, and the crewmate's card button (`reader:<account id>` with `readerCommand`) opens Edit with its Allowance reader field filled in (`docs/quota.md`, "Offering a reader").
A home receiving a reader from a view, and a work computer, must list `custom-allowance-reader` before a connection with a reader is forwarded to it (`src/shared/contract-changes/custom-allowance-reader.md`); an older one is refused with words that ask to update it there.
`customAllowanceReader.integration.test.ts` runs a real reader, token command and transport against a stand-in gateway; `customApiKeptChecks.test.ts` checks, over seeded edits, that a reader-only change keeps every check.

## A spending budget

A connection with no allowance reader can take a spending budget instead (`docs/quota.md`, "A spending budget"): US dollars per day, week or month, counted from each model's price on every computer, which routing paces the connection to as it paces a measured subscription.
On the first mate's computer the block's **Budget** button opens the sheet under its head, and Edit holds the same field under the models, saved once the connection saves (`CustomApiForm`'s `budget`); neither shows on a computer that runs work, whose copy counts against the home connection's one budget.
A budget needs a price or Free on every model: the sheet names each model with neither and keeps Save off, and Edit asks before anything saves, after the connection's draft names its unpriced models.
A connection whose models are all Free has nothing to count and takes none.
A reader, when set, wins: the block offers no Budget, Edit hides the field while the reader field holds a command, and a saved budget waits unused.
The block then draws the budget's window as a reader's (`CustomAllowance`) and what it spent of the amount this period (`BudgetLine`).

## Checked reasoning and cache settings

A new model line takes the first profile on its protocol whose model ID exactly matches, in catalog order (`customExactProfile`).
With no match, **Find when checking** is the default for a typed line; an existing unlisted line with nothing set offers it on its next checked Save.
An explicit profile, Model's own, or file definition is never replaced.
Picking **Find when checking** on a line whose model has an exact profile is the person's own choice, so Save runs discovery there too.
Model's own sends no reasoning settings, so the model reasons at its own default: some models, such as Claude Fable 5.2, always think.
The form's option reads Model's own · nothing sent, and the hint under it says the reasoning level picked for the crew does not reach the model.
Such a model reports `{ levels: [], fixed: "default" }` and its sessions open at `default`, so the Models board and a task's recorded reasoning read Model's own, never None (`isUnprofiledCustomModel`, `piReasoningCapabilities`, `clampThinkingLevel`).
Cache retention starts at None, including existing connections; a model on Anthropic Messages starts at Short, Pi's own default (`customDefaultCacheRetention`), with or without a profile.
A Messages model with no profile may choose None or Short; Long needs a profile that supports it.
Pi puts `cache_control` on the system prompt, the last tool and the last message, and reads `cache_read_input_tokens` and `cache_creation_input_tokens`; the presence observer counts those names, so neither count is reported as unknown.
A selected compatible Pi catalog profile supplies its reasoning capability, level mapping and protocol compatibility, never its address, key, protocol or model ID; its limits are only offered to a line the server left unsized, and fill it only on the person's press ("Setup, models and selection").
On Anthropic Messages the captured compatibility drops Pi's per-message effort, per-message system and mid-conversation tool flags (`supportsMidConvoEffort`, `supportsMidConvoSystemMessages`, `supportsMidConvoToolChanges`): Pi sends those fields only behind its `anthropic-beta` header, which the connection never forwards, so Anthropic and a gateway in front of it refuse them (`messages.1.output_config: Extra inputs are not permitted`); each level then goes as the top-level `output_config.effort`.
On Chat, a profile whose format is OpenRouter's (`thinkingFormat: "openrouter"`, the only Claude profiles Chat lists) keeps it only for an `openrouter.ai` address; any other address captures the OpenAI format with `reasoning_effort`, which LiteLLM-style gateways map to Claude's adaptive thinking, instead of OpenRouter's own top-level `reasoning` object that strict gateways refuse.
A connection saved before keeps its saved snapshot until it is saved again, when Save captures every line's snapshot anew.
The profile list reads the same catalog as the name and price lookup, so a model pi.dev lists appears once a runtime fetched it, with no new release; reading it waits on no network.
Pi fetches a provider's pi.dev catalog only while it holds a credential for it, and no account signs in to Anthropic or plain OpenAI through Pi, so a catalog-only runtime (`createCatalogRuntime`) fetches the first-party provider's catalog for each protocol: `anthropic` for Anthropic Messages, `openai` for the OpenAI formats.
Opening the form asks for both, since its protocol is not chosen yet, and a saved connection asks for its own at launch; the form asks for the profiles again when its protocol changes, so a catalog that landed meanwhile is listed.
The request is pi.dev's unauthenticated one, at most every 4h, and the fetched catalog is kept in `custom-catalog-store.json` beside the app's `models.json`, so a later launch reads it offline (`docs/architecture.md` §16.3).
The form uses the same typed reader locally or on the computer that runs work.
Only cache retentions that profile supports are offered.
The options a line's protocol and profile do not allow stay listed but off, and one line under the field names what would turn them on (`customCacheReason`, `CustomCacheField`).
On Chat Completions or Responses with no profile, Short and Long need a profile that caches on that protocol, and the line adds that the server may still cache on its own; on Messages with no profile, Long needs a profile with a one-hour cache; a picked profile that lacks an option says it does not offer it; a field with nothing off shows no line.
Save captures the profile and checks a synthetic tool/result roundtrip at every level the existing reasoning selector can offer, plus the optional picture request.
The notice names possible charges, automatic server caching and the difference between accepted options and actual reasoning/cache hits.
A successful ordinary check proves interoperability, not that reasoning ran or a cache hit occurred.
When a catalog profile's first check request is refused with a 4xx server answer, the check asks once more with no reasoning setting and no cache field.
If that request is answered, the failure stays a failure but carries `settingsRefused`, and the form tells it at the line's Reasoning field, naming the profile and the server's words, with one **Find when checking** press that also sets cache retention to None, as that answered request sent none.
The profile stays picked until the person presses; a refusal of the plain request, or of any other failure, is told as before.
For **Find when checking**, a checked Save compares the first unprofiled reply with one short request per way: Chat tries effort, chat-template switch, top-level switch and DeepSeek switch, in that order; Responses and Messages try their native setting.
It keeps the first way that visibly stops reasoning at None or starts it at High, and passes the check at every offered level.
When the server's list names levels for the model, in the draft's last reading of it on Fetch from server or Save, the form says **Server lists** and those levels under the line's Reasoning setting.
The effort, Responses and Messages ways then probe at High when it is listed, otherwise at the highest listed level, and keep a level map that sends each listed level by its own name and maps every other level to null, so Pi offers exactly those, Extra high and Max included; Off still sends `none`, which is how a probe asks a model that reasons unasked to stop.
A switch way only turns reasoning on or off, so it keeps Low, Medium and High.
The check then runs two requests at each listed level, Minimal included, each level with at most 60 seconds of its own, inside what Find's whole total has left after the first reply and probing.
On a gateway whose requests each take most of half a minute, a later listed level can run out of that total; the way then fails and the model falls back to Model's own, as any failed way does.
A level the server refuses with a 4xx answer, or whose replies fail the check, is dropped: it maps to null, the reasoning keeps it as `refused`, and the line says **Not offered: the server refused** and the level; a timeout, rate limit, network or server failure fails the way as before.
When every listed level is refused, the way is not kept and the model falls back to Model's own, as any failed way does.
When no way shows a change, as on a server that hides reasoning or a model that always reasons, and the list names levels, Save checks each listed level on the protocol's own level field: Chat's `reasoning_effort` (the effort way), Responses' `reasoning.effort`, and Messages' adaptive thinking with effort.
These checks give each level at most 60 seconds of its own, inside what Find's whole total has left after probing and before the fallback; on Chat that can follow a found switch way whose own level checks failed.
Each level the server accepts is kept as on a found way, refused ones are dropped and named the same way, and the reasoning is saved with `unseen`, so the line says **Level sent · reasoning not shown** instead of **Follows your reasoning level**.
A level counted this way is one the list named and the server accepted with a passing check; nothing showed the server reason more or less at it.
When the level way's own probe already saw a change and its level checks then failed for any reason, a timeout included, Save does not ask again; when no listed level is accepted, the model stays at Model's own.
The proof is bound to the kept map, so each level it offers is one the check accepted.
A model the list does not name, a line from the connection file or the first mate's computer, a chosen profile and Model's own never use listed levels; a line Find saved before keeps its levels until **Find when checking** is picked again.
A refusal, or no visible change with no listed level accepted, leaves the baseline check intact; the connection's approved address and output limit still apply.
Save binds the discovered way to the proof as stated reasoning.
Startup and launch rechecks use that checked way, never discover a new one.
The checked model line says **Follows your reasoning level** for effort, **Reasoning on at every level** for a switch, or **Level sent · reasoning not shown** for listed levels kept without a visible change.
The model's folded detail names the way.
The private connection record saves that exact capability snapshot with its proof, so a catalog refresh cannot silently change checked behavior.
Profile and retention edits require a new check; a failed replacement leaves the old connection intact.
The check, model menu and actual request share `customPiModel`; no parallel reduced definition exists.
Pi resolves supported levels, then the first mate applies its existing visible levels, duplicate suppression and downward/Quick policy.
Cache retention is opt-in and independent of Responses storage consent; no-cache requests carry no retention key, though the server may cache automatically.
A requested session cache key never becomes server-saved conversation continuation or an affinity header.
The one routing header sent is OpenCode's: a connection whose address is `opencode.ai` or one of its subdomains sends `x-opencode-session` on every check and chat request, carrying the conversation's ID (the check's own fingerprint during Save), because OpenCode refuses generation requests without it; a header of that name the person added is sent instead, and the model list never carries it.

## Organization certificates

A private HTTPS connection may trust its organization's own CA certificates, for that connection alone.
The form's **Organization certificates** field appears when Save fails on an untrusted certificate in the organization class, and stays while a file is chosen or a saved connection keeps its certificates.

- The form reads the chosen file's bytes (`customCertificateText` in `src/shared/customCertificateFile.ts`): PEM text as it is, UTF-16 text by its byte order mark, and a binary DER certificate, Windows' default `.cer` export, as one PEM block.
  A file or the text made from it over 64 KiB is refused in the form.
- The core reviews the text locally and sends nothing (`reviewCustomApiCertificateFile` in `customApiCertificates.ts`).
  Outside certificate blocks it ignores blank lines, OpenSSL's `Bag Attributes` with its indented lines, `subject=` and `issuer=` lines, and `#` comment lines; any other line, or any other `BEGIN` block, refuses the file.
- In the file, a server's own certificate (not a CA), a CA that has expired or is not valid yet, and a second copy of a certificate are left out.
  The review names each by subject and reason (`skipped`), beside the CAs shown for approval.
- A file is refused whole only for a closed reason, `certificateRefusal` (`customCertificateRefusalSchema`): unreadable, a private key, a PKCS #7 bundle (text, or binary by its signedData identifier), only server certificates, only expired or not yet valid CAs, more than 8 CAs, a duplicate (saved material only), or over 64 KiB.
  The review answers the reason as data with category `certificate-policy`, never a thrown sentence, and `customApiFailures.ts` words each one in the person's language under the field.
  A computer on an older version still throws its one sentence; the form shows its own "could not be read" sentence instead.
- The review returns the kept CAs alone as PEM (`pem`), and Save sends that with the fingerprints the person approved, never the chosen file.
  Saved material must hold only valid CAs, in the approved order: `approvedCustomApiCertificates` refuses anything else, and a CA that later expires refuses the connection's requests until a new file is approved.
- Trust stays per connection, private mode only and appended to Node's normal roots, with hostname, chain and expiry checks on and no bypass.
  The integration test reads files `tests/fixtures/custom-api-certificates/make-certs.sh` writes in the shapes exports take, and checks across every file of up to four certificates that only reviewed, approved, valid CAs are trusted, on a private connection only.

## Extra request headers

An organization's server may need headers of its own on every request: a team or tenant ID, or a gateway credential.
**Extra request headers** on the connection form takes one row per header: a name, a value and a **Secret** switch, on by default.
The connection sends them on every request it makes - the model list, all check requests and every first mate, crew and background turn - and nothing else does: built-in providers and Claude are unchanged.

- `assertCustomHeaders` in `customApiPolicy.ts` owns the rule.
  A name is a plain header token of at most 128 characters, used once in any case.
  A value is one line of printable ASCII of at most 8 KiB, with no outer whitespace, and is literal: no environment lookup or command.
  There are at most 20 headers.
- Names the transport sets or that change how a request travels or is read are refused: `Host`, `Content-Length`, `Content-Type`, `Content-Encoding`, `Accept`, `Accept-Encoding`, `Connection`, `Keep-Alive`, `Transfer-Encoding`, `TE`, `Trailer`, `Upgrade`, `Expect` and any `Proxy-` name.
  `Authorization` belongs to the key, so a header may set it only on a connection that sends no key.
- Headers may stand in for the key: like any connection, one with headers may use no key, and its `Authorization` header then carries the credential.
- Values are stored beside the key in the account's private `custom-auth.json`.
  A view returns every header's name and visibility, and only a visible header's value; a secret value never returns to the window.
  A same-address edit that leaves a secret value empty keeps the value saved under that name; a changed address never inherits one.
- A secret value joins the key in the transport's echo check, so a reply or model list that repeats it is refused.
  A visible value is not checked, so a short value such as a team name cannot block ordinary replies.
- The line above Save names the headers it sends beside the address, so Save approves them too.
- The proof binds each header's name, visibility and visible value, and a secret value through the opaque credential revision, never a hash of it.
  A connection without headers keeps the fingerprint it had before headers existed.
  Any header change is a new draft, so the models are checked again before use.

## Protocol and storage profile

All three protocols use text, pictures on models whose check proved picture input, ordinary function calls, plain system instructions, locally paired tool results and completed terminal replies.
Pi builds requests directly from its transcript and reads complete assistant messages and events, including thinking signatures, tool arguments, error flags and cache usage.
On Chat, a LiteLLM-style gateway in front of Claude sends Claude's thinking as `reasoning_content` plus `thinking_blocks`, signed thinking and redacted thinking, and Claude refuses a tool turn sent back without them ("Expected `thinking` or `redacted_thinking`, but found `tool_use`").
Pi's Chat adapter, as this project patches it (`patches/@earendil-works__pi-ai@1.10.0.patch`), reads those blocks, streamed one entry per delta or whole in one entry, into the thinking block's saved signature, and sends them back unchanged as `thinking_blocks` on that assistant message, beside the `reasoning_content` replay.
It merges streamed entries as LiteLLM's own stream builder does: text until a signature ends a block, a redacted block whole, thinking never signed dropped and the stream-only `index` not kept.
Only an assistant message whose reply carried `thinking_blocks` sends them, so a server that never sends them sees no new field; a saved session keeps them, so a reopened session's next tool turn sends them too.
The wrapper retains paired-history checks, safe names, checked input/output limits and all pictures in the current uncompacted conversation without rewriting the saved transcript.
A tool call the app quit in the middle of reaches the paired-history check already answered as unknown, because the session answers it when the record reopens (`docs/architecture.md`, "Sessions").
Chat requests usage and a terminal finish reason; Responses keeps the checked output cap.
A narrow payload policy enforces storage consent and refuses remote continuation, background requests and service-tier changes.
The connection transport remains the only sender and ignores Pi's URL, headers and availability marker except for validating the expected operation.
The first mate holds every event until a clean finish and output validation, checks all retained fields for credential echoes, then forwards Pi's events rather than reconstructing text/tool-only replies.
A reply that uses its full output allowance and stops there is kept as a shortened answer, the same way other subscriptions keep one.
A finished reply needs words, a tool call or reasoning: a reasoning model that ends its turn with reasoning alone, sent as words or as replay details, is kept, and a finished reply with none of the three is refused as an incompatible protocol.
The one exception is the reply right after the turn's tool results: a model with nothing to add may end its turn there with no words, as a LiteLLM proxy in front of Vertex AI does now and then, and that reply is kept.
A reply cut off because the reply allowance was trimmed to fit the window is not kept: it becomes the same context refusal, so a retry that cannot recover shows the refusal instead of the cut text.
The price stays unknown when the server sends no usage.
A reply that did not stop at its output limit keeps a zero token count, so a long chat still shortens from the character estimate.
A reply that stopped at its output limit and reported no count stays unknown, so it is kept and does not become the size of the chat.
Chat's checked profile is `pi-capabilities-v4` and Responses' is `pi-capabilities-v3`, so saved models need one fresh check before use; a server rejecting the usage field fails that check without a fallback.
A saved check never counts for another profile.
When the first mate was chosen on a connection whose saved checks no longer count, the first-launch gate names that connection and runs its fresh check in place (`docs/first-launch.md`).
That check, `CustomApiAccountOwner.recheck` over `inf:accounts:custom:recheck`, sends Check model's text and optional picture requests for each unchecked model to the saved address, key and settings, which the person already approved, and changes only the proofs.
It checks the models several at once, as Save does ("Checking several models at once" above), saves each passing model at once, starts no further check after the first failure and returns that model's reason, and gives the connection its runtime once every model passes, as a checked replacement does.
The background checks after a connection file or home change (`applyDefinition`, then `customRecheck` with the changed models) run the same way.
Disconnect or an applied replacement meanwhile ends it.
A crewmate or the first mate that cannot reach its custom connection raises the usual sign-in card, which names the connection and says to press Edit and then Save in Settings → Intelligence to check it again (`CrewServing.signInCardBody`, `FirstmateSeat.signInCardBody`).
Like every sign-in card, it never quotes the failure: Pi's own text names its terminal sign-in and paths into the app's files, so the raw text stays on the task's timeline or the first mate turn's records.
Every consumer (turns, compaction and decision/background sessions) uses this same guarded stream; custom sessions disable automatic provider retries.
Infinitary does not estimate each request's tokens or refuse it for the documented window before it is sent.
A first mate's or crewmate's prompt is the exception: it is measured with Pi's character estimate before it is sent, shortened first, and never sent past the window less the smaller of Pi's 16,384 and the session's compaction reserve (`docs/inbox.md`, "The honest retry").
Pi sizes each request and compacts a rolling session from the server's reported count when it sends one.
When it sends none, the token counts stay zero rather than an invalid number, and Pi compacts from its own character estimate.
A server overflow is recognized from the error reply and raised as the context refusal Pi already compacts and retries once.
Custom rolling sessions budget compaction at each prompt boundary in that same count, against the current model's window, bounded output, instructions and tool schemas.
Kept turns are a quarter of the remaining history room, and never more than Pi's default of 20,000.
The reserve is sized so the summary is that quarter, and never more than Pi's default of 16,384.
The rolling session tries each summary with an output budget of four fifths of that reserve, rounded down to at least one token, when that budget is smaller than the output limit the summary request asks, which `guardSummaries` raises to the connection's own limit.
If the capped attempt fails or stops at its output limit, the session discards that result and tries once at the model's normal output limit, unless the request was cancelled, ran out of time or was refused as too large: a larger limit fits no prompt the window refused and wakes no silent server, so those two end the summary (`docs/firstmate-runaway-hardening.md`, "Conversation length").
An earlier compaction trigger for price or conversation length does not increase the first attempt's output budget; ordinary requests keep their own limits.
A model whose window is larger still summarizes at the summary point chosen in Settings, by default the app's 300,000-token limit or below the first price step of the catalog entry whose prices it takes; price steps written in the file are not read (`docs/firstmate-runaway-hardening.md`, "Conversation length").
The refusal is worded as a context overflow Pi recognizes, so a rolling session compacts and retries the refused turn once instead of failing it, and the refused attempt never reaches the captain as a failed turn.
Only a request the server still refuses after that compaction, or a trimmed reply whose retry fails the same way, is shown.
Pictures stay in every request until Pi's normal compaction removes their messages; a new read does not change earlier picture or text content.
Pi sends them through its own Chat, Responses and Messages builders, and writes its capability omission note only for a text-only model.
When compaction omits picture-bearing entries, the custom rolling session annotates the active compaction summary with an accurate loss notice: a text summary does not retain visual detail, and needed pictures must be reopened.
The annotation is derived from Pi's saved boundary and original entries, so resume and later compactions retain the notice without editing original session records.
It is cached per active summary rather than rescanning the saved conversation on every request.
Compaction can rebuild the affected prompt cache; unchanged requests between those boundaries preserve prior content, excluding the provider's normal moving cache-control marker.
Retaining pictures increases request size; the transport's encoded-picture allowance and existing request protections still apply.
A picture-reading model also accepts pictures the captain attaches.

Pi parses the event stream.
Text and tool publication still wait for a clean finish and the key-echo check.
A reply may carry 16,384 events plus four per requested output token before the wrapper cuts it off, however the server splits it into chunks.
Failed/malformed partial streams and literal or ordinary escaped credential echoes cannot reach agents, feeds or tool calls.
Discovery also refuses credential echoes.
The conservative echo check can refuse coincidental matches with unusually short keys.
A hostile operator can disguise secrets in generated content; this cannot make that operator safe.

Responses sends `store:false` by default.
Rejection never causes automatic omission.
**Allow this server's storage defaults** is one explicit consent checkbox; only then is `store` omitted, never true.
The check uses that exact policy; consent persists across restart, changes invalidate proof and a new destination does not inherit it.
Neither policy uses `previous_response_id`, remote conversation objects, retrieval, polling or WebSocket continuation.
Neither policy prevents implicit server logging/caching.

## Connection file

A team can define its custom connections once, in a file in Pi's `models.json` format that each computer reads (`src/core/pi/customApiFile.ts`).
Each entry under `providers` is one connection: `name`, `baseUrl`, `api` (`openai-completions`, `openai-responses` or `anthropic-messages`), visible `headers`, `compat`, and `models[]` with `id`, `name`, `contextWindow`, `maxTokens`, `input`, `cost`, `reasoning`, `thinkingLevelMap`, `samplingParams` and `samplingParamsByThinkingLevel`.
Infinitary's own keys sit in an `infinitary` object: on the provider, `secretHeaders` (header names each computer types a value for) and `compaction`; on a model, `cacheRetention`, `reasoningProfile` and `compaction`.
Pi's own reader ignores that object, so one file serves both.
Comments and trailing commas are read as Pi reads them.
A limit the file leaves out is unknown (0), for the server's model list or this computer's own typed number to fill, never Pi's defaults.

The file is chosen on the **Connection file** row of Settings → Intelligence (app action `custom-connection-file`), with the system's file picker on this computer or a typed full path from a view window.
`CustomApiFileSource` (`src/core/pi/customApiFileSource.ts`) keeps the path in Settings, reads the file at launch, on choice and whenever its folder changes (after 250 ms of quiet), and never writes it.
A folder that cannot be watched, such as one not there yet, is tried again every 10 seconds.
A read that fails (missing, unreadable, over 1 MB or not valid) is shown on the row and keeps the last good reading, so a half-synced file pauses nothing and forgets nothing.

Nothing in the file is used until this computer approves it.
A connection the file defines and this computer has not saved shows under the row with **Approve**, which opens the connection form with the file's name, address, protocol, headers and models fixed; the person types the key, any secret header values and any context or output size the file leaves out, and Save checks each model as any save does.
A size typed here stands until the file states one.
The key and secret values stay on this computer; each computer approves for itself.
A model's check sends a picture only when its `input` names `image`.

### Request fields

A model keeps three of Pi's own request settings, saved on the model as `requestFields` (`customRequestFieldsSchema`, `src/shared/customApi.ts`):

- `compat.maxTokensField`, `max_tokens` or `max_completion_tokens`, on `openai-completions` only, with or without reasoning.
  It names the body field that carries the output limit; on Responses and Messages the key is listed as not used, since those protocols have their own field.
  Any other value refuses the connection.
- `samplingParams`, fields merged into every request body, on `openai-completions` and `openai-responses`.
- `samplingParamsByThinkingLevel`, fields merged for the reasoning level the request sends, on the same two protocols.
  Pi merges them after `samplingParams`, last of all.

A LiteLLM proxy in front of Vertex AI that refuses `reasoning_effort` for a Gemini model takes the level in `thinking_config`: the entry sets `compat.supportsReasoningEffort` to `false` and gives each level its own `{ "thinking_config": { "thinking_level": "high" } }` block.
`customPiModel` applies the fields on the Pi model, so the import check and every real request send the same body.
They are part of the model's check fingerprint (`customModelFingerprint`) and of the line `checkedLine` compares, so changing one checks only that model again; a model with none keeps its earlier fingerprint and proof.
A per-level field counts as reasoning sent (`sendsReasoning`, `src/core/pi/customApiPi.ts`), so a reply that reasons after one is not marked as reasoning on its own.
On `anthropic-messages`, Pi ignores sampling settings and they stay listed as not used.

A key the request policy owns is dropped and listed as not used, named with its path, such as `samplingParams.messages`: `model`, `stream`, `stream_options`, `messages`, `input`, `instructions`, `prompt`, `tools`, `tool_choice`, `max_tokens`, `max_completion_tokens`, `max_output_tokens`, `store`, `previous_response_id`, `conversation`, `background`, `service_tier`, `metadata`, `prompt_cache_key` and `prompt_cache_retention` (`CUSTOM_RESERVED_REQUEST_KEYS`).
Pi merges sampling fields over the named request fields, so without this a file could replace the conversation or the output limit.
`prompt_cache_options` is dropped and listed the same way, and the request policy also removes it from every request (`CUSTOM_REMOVED_REQUEST_KEYS`): the app's Responses policy never lets Pi send it, so only a sampling field could choose a cache the person did not.
It is not refused in a saved connection, so one saved with it before still loads.

The account owner (`CustomApiAccountOwner.applyDefinition`) compares each good reading with what was approved:

- A new name, price or compaction applies at once, with no request to the server.
- New limits, pictures, reasoning, compat or cache retention check that model again with the saved key, and only that model.
- A new address, protocol or headers pause the connection, shown as **Approve again**, until it is approved again or the file agrees again.
- A connection that leaves the file is paused, never deleted; choosing no file releases every pause the file made.

A paused connection keeps its key and its checks and offers no model to the crew or first mate.
Approving at a new address saves a separate connection, as an edit does ("Lifecycle" below).

The file never supplies a credential.
Each of these is listed as not used on the connection: `apiKey`, a header value Pi would fill from an environment variable or a command (a `$NAME` or `${NAME}` anywhere, or a leading `!`; `$$` and `$!` are a plain `$` and `!`), `oauth`, `authHeader`, `modelOverrides`, a model's own `baseUrl`, `api` or `headers`, cost tiers and any key Infinitary does not read.
A provider named like one of Pi's built-in providers is refused.
Stated compaction values replace Pi's own (20,000 tokens kept, 16,384 reserved), bounded by the model's window, with kept turns bounded by what the reserve the session gives Pi leaves of it; a model whose window cannot hold them is warned of.

## On other computers

A connection on the first mate's computer, typed or from the connection file, can be used on each computer that runs work and lists the `custom-connection-from-home` change (`docs/contract.md`).
Its row offers **Use** for each such computer in reach that does not already follow it; an older computer is not offered, and one that is asked anyway is refused with words that ask to update it there.
Use opens the connection form for that computer with the name, address, protocol, headers and models fixed, as Approve does for the connection file; the person types that computer's key, secret header values and any size left out, and that computer keeps the key, sent once in `inf:sign-ins:custom-connect` with the home connection's account id as `home`.
The first mate's computer keeps no copy.

Each definition the home sends, in that order's `homeChecks` and in `inf:sign-ins:custom-definitions` below, says for each model line whether the home's own check counts for it, and whether that check found it reads pictures and reasons on its own (`homeCheck`, built by `customHomeDefinition`); never a key, a secret value or a fingerprint (`src/shared/contract-changes/custom-home-checks.md`).
On Save there, from Use or from **Approve again**, that computer reads its model list with its own key, then checks the first model whose home check counts first, in full (`CustomApiAccountOwner.connect` and `check`).
Once that check passes, each other model takes a proof bound to that computer's own fingerprint and marked as checked on the home (`customHomeProof`), when the home's check counts for it, its line there is the home's (no size typed differently there; the reasoning choice aside, since a connection from the home never looks for reasoning there) and that computer's list names it.
A model the list does not name, a server with no model list, a differing line or a failed first check leaves that model to its own check there, as before.
So does a model that computer's own check already failed on, in that Save or the one it retries.
Save there checks that first model alone and waits for it before the others start (`checkForSave`, `src/renderer/src/accounts/customSaveChecks.ts`), then sends no check for a model that took the home's check and checks the rest several at once, as in "Checking several models at once" above; a model whose own check is still in flight as the first model passes keeps the result of that check.
An **Edit** there, a new key or a Save with nothing changed among them, sends no home checks and checks every model there, as before; only Approve again of a connection the home's change holds takes them again.
Such a model's folded detail reads **Checked on** and the first mate's computer's name, in that computer's row and in its form.
A later change from the home checks a model there with that computer's own key, as below; a borrowed proof otherwise keeps counting, as any check does, until something it checked changes.
An older computer drops `homeChecks` and checks each model itself.

The connection saved there follows the home's by that account id.
`DeviceSignIns.sendCustomDefinitions` (`src/core/devices/deviceSignIns.ts`) sends each computer in reach that takes the change the definitions of the home connections it follows, with secret headers by name only and never a key, in `inf:sign-ins:custom-definitions`: after any change to the home's models, whenever that computer's sign-ins change, and again after each contact, since it may have restarted.
A definition is built from the home connection as saved; for one from the connection file that the file has since changed, the file's new definition, so that computer pauses with it, and a file connection the file no longer defines is left out.
That computer applies them as it applies a connection file (`AccountVault.applyCustomHome`, `CustomApiAccountOwner.applyDefinition`, above): a new name, price or compaction at once, a changed limit or setting checks that model again with its own key, and a new address, protocol or headers pause it there until it is approved again there with **Approve again**.
A home connection that is gone pauses it, never deleted, until it is disconnected there.
Approving it again at a new address saves a separate connection there, as on this computer; the paused one then says a newer one from the same connection is in use and waits only to be disconnected.
A save there applies the home's last send again only to the connections that send names, so one approved since waits for the home's next send rather than reading as gone.
Its row there says **From this computer** (the first mate's computer, by name on a window that controls it) and why it is paused.

## Lifecycle

- Rename preserves identity and use choices.
  Pause preserves credentials and lets admitted work finish, but subsequent requests wait for Resume.
  Valid proof is required to resume.
- Same-address replacement checks a candidate without changing the working revision.
  Apply is refused while any matching turn **or guarded background request/paused wait** is active.
  Successful apply at idle preserves Pause and use choices; failure/cancel or a paused candidate cannot replace it.
- Changed canonical host, port or base path creates a separate connection with fresh key/approval/check/use choices.
  The original stays.
- Disconnect warns, blocks new requests, closes matching transports/waits, stops matching first mate/crew work and owned background jobs, and removes only that account's files/slot-pin metadata.
  Late runtime callbacks cannot recreate them.
  History and siblings remain; the unavailable first mate choice is not silently moved.
  A pinned custom decision model also abstains rather than migrating to another account.
- Local deletion cannot revoke the server key, retract content or erase logs.

## Verification and transport trust

`customApiPolicy`, `customApiTransport`, protocol/check, account, routing and session fixtures use disposable HOME/state and synthetic keys.
Desktop journeys (`tests/e2e/custom-api.spec.ts`, through the one fill-and-save helper `tests/e2e/customApi.ts`) cover stage and Intelligence entry, the network read from the address, the one-press `/v1`, failures beside their field, paused restart, Edit in the dialog, explicit first mate placement and crew placement on the Models board, a real first mate card and crew report.
`older-profile.spec.ts` opens a custom-only profile whose checks an older release saved, for each protocol, and checks that the gate asks for that connection's fresh check right after the upgrade and that the check brings it back without a restart (`docs/saved-data-compatibility.md`, "Profiles saved by an older release").
A change to a check profile adds the new one to `CUSTOM_CHECK_PROFILES` in `tests/e2e/olderProfile.ts`, so that journey keeps opening checks the previous release saved.
The probes write fresh request transcripts, persisted views and screenshots under `test-results/`, outside committed docs.

`node scripts/test-custom-api-packaged.mjs` is an explicit macOS evidence probe, not a per-push packaging gate.
It builds the **same account owner/runtime and guarded transport** into a throwaway asar, applies the product's Electron fuses, and signs only the disposable bundle ad hoc under scratch HOME/signing paths.
It forbids keychain commands/discovery and does not use the project's local certificate or a real sign-in.
Its packaged Node performs real TLS verification; only DNS/socket selection points the validated private address at a loopback fixture.
It proves scoped acceptance, wrong-name/expired/untrusted/sibling refusal, unchanged normal trust, candidate invalidation/failure preservation, restart and removal.
This is packaged transport evidence, not a notarized release or a claim that macOS-installed CAs are recognized.
The normal roots are Node's bundled roots, not a substituted macOS trust store.
A local HTTPS peer must verify under those normal roots; local HTTP remains explicitly consented.

Public/loopback HTTPS desktop fixtures emulate a normally trusted HTTPS peer at the connector while asserting the original strict TLS options and validated class.
Private desktop TLS and packaged CA fixtures retain actual verification.
No production policy is loosened or test seam exposed by the UI.

A LiteLLM proxy in front of Vertex AI writes the model's signed thinking into each tool call id, as `<name>__thought__<base64>` whose signature grows with the conversation (about 700 characters in a check, over 6,600 in a long crewmate session).
The check and the session accept such an id and send it back unchanged.
