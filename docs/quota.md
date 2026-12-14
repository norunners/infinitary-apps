# Quota: the sensor and its math

How quota is read, renewed, reported and derived.
The account broker and credential health are `docs/architecture.md` §16.

## Notes

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- Quota reliability (captain escalation 2026-09-04, investigation report `fm3000-quota-visibility-diag-s1`).
  The sensor's job is to be honest about what it established, and to recover from routine expiry without a sign-in.
  Four rules that must not regress:
  - **The vendor's verdict drives reactive recovery.**
    A 401 - and only a 401, never a 403, which is also how a WAF refuses - makes `fetchOneAccount` (`src/core/quota/fetchQuota.ts`) ask `AccountBackend.renew` (`vendor_rejected`), then retry once after an observed credential change.
    A Claude rejection the renewal did not fix is then held until a release fact ("A rejected sign-in is held" below).
    Claude sessions renew their own sign-in; health reads the modification-date-cached store without a client status poll or an advance renewal.
    Only after a rejection, with no live session and the store slot free, `ClaudeAuthBackend.renew` starts the installed client idle in the account's folder, asks its own usage read once (the client refreshes its saved sign-in before sending it; no model turn), closes it and rereads the store; only a changed saved sign-in counts as renewal (`docs/claude-renew-probe.md`).
    While the rejection is held, that renewal runs again on the hold's timer ("A rejected sign-in is held" below).
    It runs no fallback command and never speaks Anthropic OAuth.
    Pi accounts keep their existing proactive health policy and resolve-is-renewal: `getAuth` already refreshed.
  - **One session count and one store slot.**
    `src/core/claude/claudeStoreLease.ts` counts live clients and owns the slot shared by login, logout, catalog reads and the one idle renewal.
    Claim and check happen in the same tick, so a background request cannot race a live session over its single-use refresh token.
    A session waits for an occupied slot before attaching; a background request defers immediately while a session or slot is active, without a renewal queue or thirty-second wait.
    User-initiated login and logout still serialize through the slot, with the seat detached by their existing owner.
    Infinitary owns its sessions, so this is a registry, never a process scan.
  - **Not knowing is its own state, and so is recovering.**
    `quotaProviderViewSchema` carries `ok | auth_required | rate_limited | unavailable | not_measured` plus a sanitized `reason` code and `measuredAt`.
    `renewal_succeeded` on an `ok` row is the ONE positive trace a renewal leaves - without it an `ok` after a failure is indistinguishable from plain network recovery, so a snapshot could only ever prove recovery had NOT worked; never record it on an ordinary reading that needed no renewal.
    Only `auth_required` may say "sign in again" or raise the needs_reauth card (CD-3=A: singleton card + Subscriptions CTA + one-step restore via `accounts.signIn`); it is reachable from a provider-refused refresh (`refresh_token_lapsed`: for a Pi account a credential read whose refresh the provider answered 401 or `invalid_grant`, `isLapsedRefresh` in `src/shared/authFailure.ts`, held by `AccountVault.refreshLapsed` until a read succeeds; and Copilot's refused GitHub sign-in, `providers/copilot.ts`) or a vendor rejection that SURVIVED a real renewal (`rejected_after_renewal`, `fetchQuota.ts`).
    Claude's saved refresh expiry is ignored: neither it nor access expiry establishes a sign-out, and the resolved credential still reaches Anthropic's allowance endpoint.
    A transient miss, a no-interactive-session block, and an unreadable store stay `unavailable` and retryable.
    `mergeStaleProviders` keeps last-known-good with its age through everything else, dropping windows whose own reset has passed.
    A no-window fallback is never a success and unknown is never zero.
  - **The credential-and-request layer has real coverage.**
    `tests/e2e/quota-live-sensor.spec.ts` is an e2e that does NOT use the fixture seam: it runs the real `createQuotaFetcher` against a local stub of the vendor endpoint (`INFINITARY_CLAUDE_USAGE_URL`, `INFINITARY_GROK_USAGE_URL`, `INFINITARY_GROK_KEY_URL`, `INFINITARY_KIMI_USAGE_URL`, dev/e2e-gated exactly like `INFINITARY_QUOTA_FIXTURE_DIR`).
    `tests/e2e/opencode-go.spec.ts` does the same for OpenCode Go's reading through `INFINITARY_OPENCODE_GO_USAGE_URL`.
    Two provider defects reached the captain twice because that layer had none.
    Grok is METERED since the 2026-09-05 dogfood fix: `providers/grok.ts` reads the consumer credits meter (`grok.com/grok_api_v2.GrokBuildBilling/GetGrokCreditsConfig`, an UNDOCUMENTED gRPC-web endpoint that can change without notice) with the account's own Pi OAuth token and no browser headers: the meter answers with the bearer, the gRPC-web content type and marker alone, so Infinitary sends nothing that claims to be a browser or another client.
    `src/core/quota/grpcWeb.ts` is the schema-less reader (framing, trailers, a bounded protobuf field scanner); the field map in grok.ts is reverse-engineered and confirmed against a live capture (`providers/grok.test.ts` carries the bytes).
    A body the reader does not recognize is `schema_unrecognized`, never a window.
    A meter refusal (401/403, gRPC 16/7) is NOT a sign-in verdict on its own - whether a Pi-minted xAI token reaches the consumer meter was never established on the captain's account - so the sign-in is probed once (`/v1/models`): alive means the honest disclosed line with `meter_*` as the reason, and only the vendor's own 401 is `auth_required`.
    `INFINITARY_GROK_USAGE_URL` is the dev/e2e endpoint override, gated like `INFINITARY_CLAUDE_USAGE_URL`.
    An API key's allowance comes from its own read instead (`api.x.ai/v1/api-key`), whose dev/e2e override is `INFINITARY_GROK_KEY_URL`; `tests/e2e/launch.ts` points it at a local port nothing listens on, so no journey sends a seeded key to xAI.
    Kimi Code is METERED (INF-560): `providers/kimi.ts` reads `api.kimi.com/coding/v1/usages`, an UNDOCUMENTED endpoint that answers either ratio pools under `usages` or the older `usage`/`limits` counts, with the bearer Pi derives from the device-code sign-in or the pasted Kimi Code key and nothing else.
    Its five-hour, weekly and monthly pools are the session, weekly and monthly windows, and the membership level names the plan.
    A shape it does not know is `schema_unrecognized`, an answer with no pool is `KIMI_NO_WINDOW_DETAIL`, and only the vendor's 401 is `auth_required`; `INFINITARY_KIMI_USAGE_URL` is its dev/e2e override.
  - **OpenCode Go** is METERED (INF-6873): `providers/opencodeGo.ts` reads `opencode.ai/inference/go/v1/usage`, which OpenCode documents (opencode.ai/docs/go, "Usage"), with the account's own pasted key as the bearer and nothing else.
    Its `rolling` (5-hour), `weekly` and `monthly` meters are the session, weekly and monthly windows; `percent` is the share used, and a meter whose `status` is `rate-limited` is spent whatever its percent says.
    Only a 401 is `auth_required`; OpenCode's 403 `EntitlementError` (a valid key with no Go plan) is `no_entitlement` with a disclosed line, any other refusal is a failed read, and a shape it does not know is `schema_unrecognized`.
    OpenCode names no typed cut-off, so none is recorded; `INFINITARY_OPENCODE_GO_USAGE_URL` is its dev/e2e override, and `tests/e2e/launch.ts` points it at a port nothing listens on.
  - **Copilot** is METERED: `providers/copilot.ts` reads GitHub's `copilot_internal/user` (on `api.github.com`, or `api.<domain>` for GitHub Enterprise), an UNDOCUMENTED endpoint VS Code's Copilot reads, with the bearer and an Accept header only.
    Pi's request auth for Copilot is a short-lived Copilot token that GitHub's API does not take, so the meter reads with the GitHub sign-in Pi minted it from, through Pi's own `readStoredCredential` (`src/core/pi/copilotMeter.ts`, from `AccountVault.resolveForQuota`); nothing renews it and nothing writes the store.
    `quota_snapshots.premium_interactions` is the account's bound, labeled "premium requests"; `quota_snapshots.chat` shows as `product:chat` only when the plan meters it and bounds only its own scope; an unlimited snapshot or a zero-entitlement placeholder is no window.
    The cycle runs from the same day a month before `quota_reset_date` to it, and the row names its plan "GitHub Copilot".
    A 401 there is the GitHub sign-in itself refused, so it is `auth_required` with `refresh_token_lapsed`, the proof that may say "sign in again", and `fetchQuota.ts` tries no renewal after that reason; a 403 stays `unavailable`.
    An answer with nothing metered is `not_measured` with `COPILOT_NO_WINDOW_DETAIL`; one without `quota_snapshots` is `schema_unrecognized`.
    No typed cut-off is read from Copilot's refusals yet: the meter's reset is the only hold.
    `INFINITARY_COPILOT_USAGE_URL` is its dev/e2e endpoint override, gated like the others.
  - **Kiro** is METERED: `providers/kiro.ts` reads the credits meter the Kiro client reads, `getUsageLimits` on `codewhisperer.us-east-1.amazonaws.com` (UNDOCUMENTED), with the bearer and an Accept header only.
    The access token and the profile the request names come from the account's own data folder, which kiro-cli alone writes: `kiro-cli/data.sqlite3` under the folder `KiroAccountBackend.binding` names, opened read-only (`readKiroStore` in `src/core/kiro/kiroStore.ts`), and nothing saves or logs the token.
    The meter refuses a token it does not take with a 403, which renews nothing, so a Kiro sign-in is renewed by its saved expiry: a saved access with less than a minute left is renewed first through `AccountVault.renew`, whose `KiroAccountBackend.renew` runs `kiro-cli whoami` in that folder and counts only a saved expiry that moved forward as renewed.
    Only an unexpired access is sent; one the renewal left expired is `unavailable` with that renewal's `renewal_*` reason, and Infinitary never renews a Kiro sign-in itself.
    The `CREDIT` meter's share left of `usageLimitWithPrecision` is the `monthly` window, its cycle the month before `nextDateReset`, as Copilot's is, and `subscriptionInfo.subscriptionTitle` names the plan.
    An answer with no credits meter is `not_measured` with `no_window_read`, and any other shape is `schema_unrecognized`.
- Quota math (dogfood fix 2026-09-01): `src/shared/quotaSignals.ts` is the ONE home of derived quota math - pace/reserve/burnMultiple, runway projection, spendPriority, per-provider scope bounding.
  `quotaSignals.test.ts` pins constructed readings whose expected values are worked out by hand from those formulas.
  Signals are recomputed from a snapshot's cycle evidence (`resetsAtMs`/`windowSeconds` on windows) at read time, never persisted.
  A stale row derives nothing (`providerScopes`), so the Subscriptions row draws it with its age and no verdict, and routing reads it as quota unknown, never as zero.
  The one exception is routing's read of a held Claude row ("A rejected sign-in is held"): `routingRow` in `src/core/quota/catalog.ts` reads it as measured through only the windows of its last reading whose known reset is still ahead, and every routing path - the home's model ranking and account pick, each computer that runs work and the first mate's seat - reads rows through it (`effectiveFromProvider`, `limitingResetOf`, `spentScopes`).
  Provider rules that must not regress: model/product windows bound only their own scope (never the account-wide min); a signed-in account with no readable window renders a disclosed detail line, never a silent blank (`GROK_NO_WINDOW_DETAIL` is the Grok case when the meter answers with nothing readable or refuses a live sign-in - it states what happened on that read, never that the credential cannot expose usage).
  Claude is SENSED: `src/core/claude/claudeQuota.ts` reads each account's own login live (`.credentials.json` in the account's Claude Code folder, else that folder's Keychain item by its exact name - presence-probe first): `Claude Code-credentials-` and the first eight hex digits of the folder path's SHA-256 for an account's own folder, the bare `Claude Code-credentials` for the Terminal's `~/.claude`, which an account connected before each account had its own folder still uses (`docs/claude-client.md`, "Each Claude account's own folder").
  What it reads never leaves the computer except the token's own request to Anthropic: the folder's `.claude.json` (`~/.claude.json` for the Terminal's) email, account ID and organization ID only label the account, and `docs/sharing.md`, "What the app reads and never sends", is the promise.
  The item is found under whatever account the client keyed it on: the client names it after `USER`, but it runs on Bun, which names an unset `USER` `unknown` where the app would name the real user.
  So the presence probe asks for the `USER` name first, which is the item the client itself reads when both exist, and on a definite miss for the service alone; the value read, the unlock and the Apple tool then name the account that probe found (INF-1798).
  A host `absent` outcome (`errSecItemNotFound`, OSStatus -25300) is absence, and so is a value that parses and holds no login, which Claude Code leaves behind when its sign-out keeps other entries or a refused renewal blanks its tokens; a thrown presence-probe or an unparseable value is a named `keychain_*` read failure (`locked` / `unavailable` with `detail` and Retry), never an empty store and never `credential_unavailable` with the reason erased.
  `keychain_no_interactive_session` stays out of `keychainLocks` so every tick retries (a relaunch fixes it); a decline still holds until Retry, unless the store changed under it (another login's account config, or a rewritten Keychain item): then one fresh background read is made, never a prompt, and a decline there holds the new store until Retry.
  A `demand` refresh chains after an in-flight tick so Retry is not swallowed; a post-request resolve that cannot read the store is `unreadable`, not `unchanged`.
  The Keychain VALUE read rides `HostCapabilities.keychain`: guarded Apple-first inside a disposable utility process, the approved INF-2308/INF-2321 amendment to CD-5=B's in-process-first order.
  A sign-in asks macOS nothing itself (`ClaudeAuthBackend.login`, INF-2319); the allowance reading the Subscriptions tab asks for once it ends, a `demand` refresh, is the moment a permission prompt is expected.
  A LOCKED store is `keychain_locked`, never held: macOS fixes a process's unlock-dialog policy at its first touch of the store (the silent startup tick), so a tick skips the VALUE read and a user-initiated read first unlocks in a fresh `src/main/host/keychainProcessMain.ts` utility process, then reads in another fresh process (`docs/architecture.md` §16.6; the host sets the interaction flag before EVERY Security call).
  `providers/claude.ts` calls the vendor's OAuth usage endpoint; renewal is delegated to the client, never reimplemented.
  Its dev/e2e override is `INFINITARY_CLAUDE_USAGE_URL`, and `tests/e2e/launch.ts` points it at a local port nothing listens on, so no journey sends a seeded Claude login to Anthropic.
  A computer that runs work reads each of its Claude accounts' logins the same way, each from its own folder, but never lets macOS ask, holds no refusal and offers no Retry (`docs/helper.md`, "Claude's allowance, never asking").
  Pace vocabulary: "ahead" = burning faster than the reset clock = the WARN state ("behind" is calm) - an earlier UI had this inverted; don't bring that back.

## Keeping the Claude reading current

- Health, allowance, identity and login ownership use `readClaudeStore`: one `present`, `absent` or `unreadable` result carrying the access token, advisory expiry and current identity from Claude Code's config.
  A token command set up for Claude Code comes first: while one is set, health is that access, the allowance is not measured unless the person set an allowance reader ("An allowance reader"), and the store is not read for it (`docs/claude-client.md`, "Access a company set up").
  File credentials and the account config are cached by modification date; a Keychain value is cached only when the item reports its modification date, and is invalidated by a changed item or config.
  Access expiry alone does not discard a cached value, and concurrent equivalent reads share their work.
  Retry and the reads around the idle renewal bypass the value cache; an explicit permission request never joins a silent read.
  An unreadable result stays stale or degraded, never signed out, and never replaces the last known account label.
- A read through Apple's tool that fails or runs out of time is `keychain_read_incomplete`: retryable on the next refresh, never held until Retry, and its words never mention Always Allow.
  Every silent operation keeps the existing five-second read allowance, including its metadata, access-rule and value work in the child.
  An explicit interactive operation keeps the existing two-minute dialog allowance; a stalled or failed child never blocks the main thread and is never a false absence.
- Claude's usage service is asked at most once per account every five minutes (`CLAUDE_ASK_INTERVAL_MS`).
  Refreshes between asks resolve the store first and serve the last answer only for the same login; a person's Retry always asks, once per press, also inside Claude's wait below.

### Claude's wait

A 429 waits the longer of ten minutes and its Retry-After, read as whole seconds or as an HTTP date and capped at 24 hours (`claudeRateLimitWaitMs`); a missing, past or unreadable Retry-After waits ten minutes.
The deadline is saved on the account's own registry row on that computer (`AccountRecord.quotaWait`, with the login it was given under), so an app start reads it and asks nothing before it.
Until then the row keeps its last windows with their age and the reason `rate_limited`.
A changed login ends the wait (`AccountVault`'s login change), a reading Claude answers clears it, the first tick after it ends removes it from the row, and a 429 never starts a renewal.

### A rejected sign-in is held

After a 401 that renewal did not fix (`renewal_unchanged`, `renewal_failed` and the other `renewal_*` reasons, a renewer that cannot renew, or `rejected_after_renewal`), the account sends no allowance request with that same sign-in.
The hold lives in the fetcher's memory with a SHA-256 of the rejected access token, never the token, and ends when:

- the saved sign-in changes, which each tick's local store read sees without asking Claude;
- a turn is served on the account (`AccountVault.acceptedMark`, moved by `noteAccepted`);
- the account's login changes;
- a person rechecks: the renewal runs at once, then one request is sent.

While the hold stands, the renewal is tried again on a timer, never the request with the rejected sign-in:

- after a renewal that ran and did not renew it (`renewal_unchanged`, `renewal_failed`) or found the saved sign-in unreadable (`renewal_unreadable`, such as a locked keychain), every 30 minutes counted from the last try (`CLAUDE_HOLD_RENEW_INTERVAL_MS`), the interval the captain chose: two client starts an hour per held account;
- after one stopped by a live session or a busy store (`renewal_deferred_session`, `renewal_deferred_busy`), on the next tick;
- after any other outcome (`renewal_no_credential`, `renewal_withheld`, a renewer that cannot renew) and after `rejected_after_renewal`, never.

A try that renews the saved sign-in asks once with it and records `renewal_succeeded`; any other outcome keeps the hold with that try's `renewal_*` reason and its next try follows the list above.
The timer lives in the hold, so it is memory only and ends with every release fact above and at an app start.
A held row keeps its last windows with their age and never shows zero; only `rejected_after_renewal` asks for a sign-in, as before.
Routing still counts a held account's last reading, so it can get the turn that renews it: each window of that reading whose known reset is still ahead counts as if measured, in practice its weekly windows once the five-hour one resets.
A window with no reset time does not count, and once the last such window resets the account is quota unknown again.
Only a held row counts this way (a stale Claude row with a `renewal_*` reason other than `renewal_succeeded`); a 429 wait, a network failure and `rejected_after_renewal` stay unknown.
The routing record names such a reading as held with when it was measured (`heldReadingAt` on the candidate, and an account pick's reason line with its age), the first mate's allowance line says the same (`quotaContextLine`), and a served turn releases the hold as above.
`src/core/routing/heldClaudeReading.test.ts` replays INF-8795's readings, and `heldClaudeReading.property.test.ts` checks the rule and that the home and a computer that runs work pick alike.
The hold is not saved, since saving it would mean saving a fingerprint of the access token: after an app start the first tick sends the sign-in once more.
Each account keeps its own hold and wait, the home and every computer that runs work alike, and a 403 stays an ordinary failure asked again after five minutes.
`src/core/quota/claudeHold.test.ts` replays a recorded morning of rejected and limited asks, and a recorded evening of a held account its timer renews, and `claudeHold.property.test.ts` checks these rules, the timer's included, over seeded sequences.

## Allowances read while work runs and on a press

Antigravity's allowance has no sensor: the program's own usage report is read every five minutes for the active account alone while a turn runs on it, for every enabled signed-in Antigravity account sequentially when the person opens Settings → Intelligence (`inf:quota:opened`, which reads only such allowances) or presses Recheck allowance (`demand`) or finishes a sign-in, and once for other enabled signed-in accounts when the active account runs out (`no_headroom`) so the switch card can name one with room, never while an account is signed out (`AntigravityAllowance`, `docs/antigravity-client.md` "The allowance").
Its Gemini weekly limit is kept as a `seven_day` pushed reading and drawn like Claude's pushed windows (`pushedProviderViews`), marked stale with its age; an account with no reading shows no meter, since unknown is never zero.

## One active account per provider

Each provider's catalog entry in `src/shared/providers.ts` declares `accountMode`: `"spread"` (default) or `"one_active"` (enabled for `google-antigravity`).
In `one_active` mode, the provider's pin (`registry.pins`, `AccountVault.setPin`) is its one active account: the first account connected becomes active by itself (and a one-time registry migration pins the earliest-created enabled account saved before this mode existed; that is the only time the app picks one), and pausing or removing the active account leaves none active.
`selectAccount` considers only the active account and binds none when it is spent, paused, withheld or signed out; `AccountSelector.crewAccount` still answers the active account when spent so routing reads its spent allowance; `runOutTarget`, `Flagship.sibling` and `Flagship.deriveForProvider` answer no other account of that provider, and `FirstmateSeat.climbLadder` goes straight to the cross-provider card or waits.
`src/core/routing/oneActive.property.test.ts` checks this invariant across seeded cases over `selectAccount`, `AccountSelector` and `Flagship`.
Antigravity keeps one account per computer on the program's own sign-in while its several-account path is off, as in every build (`keepsOneAccount`, docs/antigravity-client.md, "One account on agy's own sign-in"), so its one account is its active one and the rules above meet no second.

## An allowance reader

Claude Code access a company set up (`docs/claude-client.md`, "Access a company set up") bills wherever its hub bills, so the sensor cannot read its allowance and the row is not measured.
A custom connection on a token command takes the same reader, saved in its connection form; its reading is read, shown and held as below (`docs/custom-api.md`, "An allowance reader").
An allowance reader is a command the person gives the account that asks their hub how much is left and prints one reading as JSON (`src/shared/allowanceReader.ts`, `src/core/quota/allowanceReader.ts`):

```json
{"windows":[{"id":"seven_day","left_percent":62,"resets_at":"2026-12-07T17:00:00Z","window_seconds":604800}],"plan":"optional"}
```

- **The reading.**
  Every window needs an `id` and a `left_percent` from 0 to 100; `resets_at` is an ISO 8601 time, `window_seconds` a positive length and `label` short text, each optional, and unknown fields are ignored.
  The ids `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet` and `monthly` keep their meaning, their labels and their per-model scope.
  Any other id is renamed `reader_1`, `reader_2` and so on, so it bounds the whole account: an id such as `overage_x` or `seven_day_x` would otherwise bound nothing or one model (`boundsNothing`, `classifyProviderWindows`).
  A second window with an id already read is skipped.
  Any other shape - not JSON, a percent as text or out of range, an unreadable reset, more than 16 windows - is no reading, never a zero (`parseAllowanceReading`).
- **Who may set it.**
  Only the person's Save in Settings, Intelligence sets it: the row's menu item Allowance reader, or command search's Set an allowance reader, opens the sheet under the row with the command, Check now, Save and Remove.
  Check now runs the command once where the account is and shows what it read, saving nothing.
  The sheet's See the JSON format opens the docs site's Claude Code access section, in the person's language, which shows what the command prints (`readerFormatPage` in `src/renderer/src/settings/AllowanceReaderSheet.tsx`, through `docsPage` in `src/shared/sitePages.ts`).
  Save shows the whole command and asks again; only Run it and save sets it, on the account's registry row (`AccountRecord.allowanceReader`, additive) through `AccountVault.setAllowanceReader`, which takes only a Claude account.
  No project file, model reply or Claude settings file sets one; the home's order to a computer that runs work carries only that Save, for an account kept there.
  The row offers it only while the account is on Claude Code access (`offersReader`).
- **Running.**
  The command runs through the system's command interpreter from the person's home folder with `hostEnv()`, no input and no console window, as a custom connection's token command does (`runBoundedCommand` in `src/core/jobs/boundedCommand.ts`).
  At 60 seconds (`ALLOWANCE_READER_TIME_LIMIT_MS`) everything it started is stopped: its process group on macOS and Linux, its whole tree through taskkill on Windows.
  Standard output is read up to 16 KiB (`ALLOWANCE_READER_OUTPUT_LIMIT`), past which it is stopped too, and standard error is discarded.
  Nothing it prints is logged or kept but the windows read from it.
  One run at a time per account: a read while one runs waits for it.
- **When.**
  Each allowance tick asks the reader once the last reading is five minutes old (`CLAUDE_ASK_INTERVAL_MS`, less the timer slack `ASK_SLACK_MS`, so a tick landing a little early still runs it), and Recheck allowance (`demand`) asks it at once.
  Saving or removing it reads the allowance at once with `account-changed`: that account's reader runs at once and nothing prompts, while every other reading is taken as on an ordinary tick.
  The home runs its own accounts' readers; a computer that runs work runs its own accounts' readers on its own ticks and tells the home the rows, and the home sends it a reader only when it lists the `allowance-reader` contract change (`docs/helper.md`, "Its own sign-ins").
- **Outcomes** (`readerOutcome` in `src/core/accounts/ownAccounts.ts`):
  - a reading with windows is an `ok` row with those windows and `measuredAt`, the time the run started, which the row shows as its age and routing ranks as any measured reading;
  - a reading with no window is `not_measured` with the reason `reader_empty`;
  - a run that could not start or exited with an error is `unavailable` with `reader_failed`, one stopped at the time limit `reader_timeout`, and output past the limit or in another shape `reader_unreadable`;
  - a run with no reading keeps the last good windows with their age, marked stale (`mergeStaleProviders`).
    An account on access with no reader stays `not_measured` with the reason `claude_access`, and its row names the reader.
    A row with a reader shows a Reader tag.
- **A refusal asks the reader.**
  A hub may refuse a turn with a 429 that names no cut-off; the turn's failure then carries `limitRefused` (`ClaudeTurnFailure`), and the account's reader is asked at once (`OwnAllowance.limitRefused`), at the home or on the computer that runs work where the turn ran.
  Only a run that started after the refusal counts: a run in flight from before it is waited out and another started.
  A reading with a window that bounds the whole account at 0% left and its reset ahead records `no_headroom` until the latest such reset (`readerHold` in `src/core/quota/spentAllowance.ts`), held as any spent allowance is ("The cut-off on the account").
  A model's own weekly (`seven_day_opus`, `seven_day_sonnet`) bounds only that model, so it neither holds the account nor keeps it held (`roomOf`).
  A reading with room, no reading, or no reader leaves the turn an ordinary failure.
  A later reading with more left ends the hold, as any reading does (`AccountVault.noteReading`).
- **Tests.**
  `allowanceReader.integration.test.ts` runs real commands and the home's allowance over a stand-in hub; `allowanceReader.property.test.ts` checks that a printed output is read as the windows it names or as no reading, and that a refusal on Claude Code access or a custom connection holds exactly when a reading taken after it shows a spent window, over seeded outputs and sequences.

## Offering a reader

The first mate offers, once per account, to have a crewmate write an account's allowance reader (INF-8894's approved plan, with the captain's offer answer: on the first refusal for the limit, and when asked about limits).

- **The fact.**
  The first mate's allowance line (`allowanceLine` in `src/core/quota/homeQuota.ts`) lists, on every computer, each account whose row is `not_measured` with the reason `claude_access` (Claude Code access with no reader) and each enabled custom connection that connects with a token command and has no allowance reader (`readerlessOf` in `src/core/quota/readerless.ts`), by its account id.
  Beside it are the time of the last refusal for the limit on that account's computer, while that computer's run lasts (`OwnAllowance.refusedForLimit`), and the first mate's allowance reader offer for that account.
  The home reads its own accounts in process and each computer that runs work's from its last sign-ins report through the computer port (`SignInsNow.limitRefused` and `readerless`, `allowanceOfComputers` in `src/core/quota/allowanceAt.ts`); an account on a computer that runs work is named with where it is ("on Mac mini"), and its windows are listed as the home's are.
  A computer older than `reported-limit-refusals` sends no refusal times, so its accounts are listed with none.
  The same line says when to offer (`READER_OFFER_WHEN`): once, when it shows a refusal for the limit or the captain asks about limits, allowance or routing, and after that only when asked for a reader.
  It sits on the line because a refusal reaches the first mate as a bare report, in a turn that opens no `app_state`.
- **The offer.**
  The offer is the first mate's own record, kept at the home by account id as `offered`, `started` or `declined` (`SettingsStore.allowanceReaderOffers`, through `inf:accounts:allowance-reader-offer` and the catalog line `allowance-reader-offer` in `src/shared/allowanceReaderOfferActions.ts`).
  What the card says and what the crewmate is asked are that catalog line's words, and offering is the first mate's judgment; the host checks none of it and names no hub.
  The offer card names the account as its row does and has Start beside Not now; a Not now is kept, and the first mate offers again only when asked for a reader, and puts no button or draft on a card that invites the ask.
- **The crewmate.**
  On Start, a crewmate finds how the hub reports what is left and writes the reader.
  It runs on the computer that holds the account, the one the allowance line names after the account's subject, and tries the reader from that computer's home folder, since a reader runs where its account lives.
  A script longer than one command line goes in the kept folder `infinitary-stops-axi keep` answers, with the command as its check (`docs/leftover-programs.md`, "A job the captain asked to keep"), so it outlives the task and Settings, Automation lists it under Kept running.
  A hub key stays where the account's token command keeps its own, never in the command: a reader runs with no task, so it reaches no Secrets.
  The crewmate runs the command in its own shell; no crewmate tool reaches the sheet's Check now runner, which the person presses in the sheet.
  When the hub reports no allowance, the crewmate says so and sets nothing.
- **The sheet, filled in.**
  The crewmate's card shows the reading and the whole command, which the closed card keeps after a Cancel, and its button is an open effect with `reader_account` and `reader_command` (`readerFill` in `src/core/pi/cardTool.ts`), which become the Intelligence item `reader:<account id>` and `readerCommand`.
  For Claude Code access, the click opens that account's sheet with the command in its field (`openReaderSheet` in `src/renderer/src/settings/AllowanceReaderSheet.tsx`); for a custom connection with a token command, it opens that connection's Edit dialog with its Allowance reader field filled in (`CustomApiAccountsSection` in `src/renderer/src/accounts/CustomApiConnections.tsx`).
  Neither saves anything: only Run it and save in the sheet, or Save and command approval in Edit, sets the reader, as for a command the person typed.
  The first mate's `show-settings` opens the same sheet or Edit dialog with the item alone.

## A spending budget

An account Infinitary reads no allowance for and that bills by use can take a spending budget: OpenRouter, Amazon Bedrock and each custom connection without an allowance reader (`takesBudget` in `src/shared/budgetProviders.ts`; INF-9941's plan, part 2).
A budget is US dollars per calendar day, week or month in the first mate's computer's local time, a week starting on Monday (`AccountBudget`, `budgetPeriod` in `src/shared/budget.ts`).
The home turns the period's estimated spend into a reading in an allowance reader's shape, so routing paces the account to the budget as it paces a measured subscription.

- **Who may set it.**
  Only the person's Save in Settings, Intelligence sets it, on the first mate's computer's own accounts: an OpenRouter or Amazon Bedrock row's menu item Spending budget, a custom connection's Budget button or its Edit form, and command search's Set a spending budget all open the same sheet or field (`BudgetSheet`, `src/renderer/src/settings/BudgetSheet.tsx`).
  It is saved on the account's registry row (`AccountRecord.budget`, additive) through `inf:accounts:budget` and `AccountVault.setBudget`, which takes only an account `takesBudget` names; Remove deletes it.
  The first mate may ask for it with the asked action `account-budget`, which sets nothing until the captain's click.
  Saving or removing it reads the allowance at once with `account-changed`.
- **A price on every model.**
  A budget counts only priced replies, so a custom connection needs a price or Free on every model before it takes one (`budgetCounts`): the sheet and the Edit form name each model with neither and save nothing, and `HomeQuota.setBudget` refuses the same.
  A connection whose models are all Free has nothing to count and takes no budget; it stays after subscriptions, as a model no allowance is read for (`docs/routing.md`).
- **The reading** (`budgetRow` in `src/core/quota/budgetRows.ts`, `budgetReading`).
  Each allowance refresh reads the period's records from its start to now: a month budget through the month line's own read, which adds only the records written since the last refresh (`UsageStore.monthlySpend`, `docs/usage.md`, "A pay-per-use account's month"), and a day or week budget through the same sum over its period (`UsageStore.spendBetween`), adding the records booked under the account's copies on computers that run work, so one budget counts the connection's turns on every computer.
  The row is `ok`, measured now, with one window `budget` that bounds the whole account: left is the budget less the spend as a percent, from 100 down to 0, resetting at the period's end, and its `budget` field carries the amount, the period, the spend and whether it is `partial`.
  Missing spend is never zero.
  A period with records none of which is priced gives no reading, so the account ranks as one no allowance is read for; records with no price or no token counts beside priced ones keep the sum a lower bound, and the row says so.
  A period with no records has spent nothing.
- **Routing.**
  With a reading, the account's models join the home's quota catalog as a reader's do (`readerCustomModels`, `allowanceRowProviderOf`), and routing weighs them as measured: behind an even pace to the period's end they rank ahead, past it they yield (`docs/routing.md`, "Models no allowance is read for").
  OpenRouter and Amazon Bedrock list each model once for all of a provider's accounts, so their models are measured only while every enabled account of the provider on the home has a budget reading (`payPerUseAccounts` in `buildModelsCatalog`); until then an account without one ranks exactly as one no allowance is read for.
  At nothing left, the home records `no_headroom` on the account until the period's end, held as any spent allowance is ("The cut-off on the account"); a later reading with more left ends it (`AccountVault.noteReading`), and a Save that raises or removes the budget ends a hold the old budget set at once (`AccountVault.setBudget`), since a removed budget gives no reading.
  A copy of a home connection on a computer that runs work is routed there by the home's budget row, laid on the copy where that computer reads no row of its own (`withBudgetRows`, through `DeviceSignIns`' and Automatic placement's `laid`).
  A spent budget lays the home's own hold, with the moment it began, on the copy's account there until the period's end (`withBudgetRows`), since work placed there reads the copy's cut-off, so a task there waits or stops at a safe point as one on the home does, and the first mate hears of the hold once.
- **A reader wins.**
  A custom connection with an allowance reader takes no budget: its reader's reading is its row, and a saved budget waits unused until the reader is removed.
- **Where it shows.**
  The row and the connection's block draw the budget's window and say what it spent of the amount this period, with partial words when it is a lower bound, or that no priced reply counts yet (`BudgetLine`).
  Why this model names the budget beside the candidate it read (`ModelChoice` candidates' `budget`), and the spent-start card says which provider's budget is used up and when it resets (`SpentAllowance.budgets`, `docs/routing.md`, "A start a spent allowance stops").
- **Tests.**
  `budget.bounded.test.ts` checks every combination of records, priced, unpriced and uncounted counts up to a bound and every day across two years in five time zones for each period; `budgetRows.test.ts` and `homeQuota.budget.integration.test.ts` check the row, its copies and the hold.

## Typed cut-offs

Before a Claude value read, the child checks that the store is unlocked and reads that one item's access rules (`SecKeychainItemCopyAccess`, `src/main/host/darwinKeychain.ts`).
It does not list the other saved passwords, and it does not check each trusted app's signature.
It tries `/usr/bin/security` before a direct value read only when that item's decrypt entry lists the tool and its partition is `apple-tool:` or absent.
The decrypt entry's require-password bit is not judged: a listed app satisfies that entry without its password window, and each of Claude Code's own saves (`security -i` running `add-generic-password -U`) swaps the bytes of the entry's prompt selector, so the bit comes and goes while the listed apps stay.
The partition description from `SecACLCopyContents` is a hex-encoded XML plist; the host decodes that known shape and accepts exactly one `apple-tool:` entry, refusing malformed data and any additional team.
Unknown layouts, other items, locked stores and missing grants never authorize the tool; the native fallback still enforces the caller's interaction flag.
The captain retained this guard because Apple's reader has no universal no-prompt switch; tool-first by itself is not proof that an arbitrary item cannot ask.
The value stays in memory, never disk or logs; no ACL or grant changes.
External rotation is observed on the next uncached read.
The value read is `find-generic-password -w` of that one item (`src/main/host/claudeKeychainTool.ts`), with Apple's hexadecimal output decoded for values containing non-printable bytes such as multiline JSON.

The regular macOS integration test (`src/main/host/claudeKeychainAccess.integration.test.ts`) creates its store under a scratch home’s `Library/Keychains/`, so macOS gives the item real partition entries.
It covers a Claude Code-style item, Apple-first success without direct value access, a granted item read through the tool after each of several Claude Code-style saves whatever they leave in the password bit, exact-account resolution through a real child, multiline credentials, and refusal of `apple-tool:` plus another team without invoking the tool.
It compares the real search list before and after; no real credential or real-item access rule is read or changed.
The unit fixture uses the hex-encoded plist returned by macOS and rejects malformed layouts and other partitions.

W1 S3, the Claude-seat plan's section 4.2.
A cut-off - a provider that stops serving an account - is expected input, never an error path, and it is classified in ONE place from typed fields only: `classifyClaudeSignal` in `src/shared/authFailure.ts`, beside `isAuthFailureMessage`, which stays the classifier for Pi and for rows recorded as prose.
Three product-neutral classes ride `turn_failed.cutOff` (`src/shared/events.ts`), so no provider's vocabulary crosses the event seam:

- `signed_out`: a result with `api_error_status: 401`.
  The client labels every 401 and 403 `authentication_failed`, and a 403 is also a firewall's block page in front of the API, which no sign-in changes; so `authentication_failed` beside a 403 is an ordinary failed turn, never "sign in again".
  `authentication_failed` with no status at all is the client's own lookup finding no login before it sends any request ("Not logged in"), and a store it cannot reach answers the same way, as when macOS refuses its Keychain lookup.
  So that turn is an ordinary failed turn marked `loginMissing` (`ClaudeTurnFailure.loginMissing`), and the account's store is read again (`checkMissingLogin` in `src/core/accounts/loginMissing.ts`, through the session's `onLoginMissing` on every computer).
  Only a store that holds no login records `signed_out`, by that computer's own cut-off rule (`noteCutOff`); one that still holds it, or cannot be read, keeps what that read says, connected or degraded (`docs/claude-client.md`).
  The real client reports a 401 with its status even when its words say "Not logged in", so the words decide nothing.
- `refused`: `oauth_org_not_allowed` or `billing_error`; a bare `api_error_status: 403` is not a refusal.
  The client types Anthropic's "Credit balance is too low" as `billing_error` and nothing else, so that refusal carries `credits` (`CutOff.credits`): the vault keeps it on the account's hold, and the Subscriptions row says the credit balance is too low rather than that the sign-in is refused.
- `no_headroom`: a pushed rate-limit `status: "rejected"` in the same failed turn, with `rate_limit` or no typed error at all; it carries that reading's `resetsAt` (epoch ms).
  A reading whose `overageStatus` is `allowed` or `allowed_warning` is not one: extra usage still answers past the plan window there ("Credits past the allowance"), so a turn that failed on it is an ordinary failed turn.
  `rate_limit` alone is not enough: the client also types a transient capacity 429 and a model it has switched off that way, so without the vendor's rejected reading it is an ordinary failed turn, and a typed error that is not a cut-off beats a reading.
  A rejected reading that asks for usage credits (`errorCode: "credits_required"`, or a refused overage window) names the turn's model on the cut-off (`CutOff.model`): a model that runs only on extra usage refused it, not the plan ("A hold on one model" below).
  So does a loop that stopped on its own bound (`error_max_turns`, `error_max_budget_usd`, `error_max_structured_output_retries`): its requests were answered, so a reading it saw on the way is not why it stopped.
  Only an API stop (`success` with `is_error`, or `error_during_execution`) can be read as a spent allowance; the real client against a stub API returning the vendor's `rejected` headers pushes the reading before it reports the error (`claudeFirstmateSession.integration.test.ts`).

Whether a turn failed is the result's to say (`is_error`, or a subtype other than `success`); only the turn's own assistant messages count, never a subagent's (`parent_tool_use_id` set), whose error the main agent may have recovered from.
Every other failure (`overloaded`, `server_error`, `unknown`, `max_output_tokens`, `invalid_request`, `model_not_found`, and the `error_*` results) is an ordinary failed turn with the honest retry.
A turn that answered is `ok` whatever its pushed reading said, and so is a turn the client cut short for a steer or an interrupt (`terminal_reason` `aborted_*`) with no API error behind it.
When one turn carries several signals the sign-in wins, then a refusal, then a spent allowance.
A backend declares which kind of failure it reports (`ControlProfile.failureSignals`: `typed` for Claude, `text` for Pi); a typed backend's failure without a class is never read as a sign-in.
The record keeps the class: `TaskService.turns.recordTurnFailure` stores `failureSignals: "typed"` and the `cutOff` beside the words (a typed backend's fatal close, `TaskClosing.closeRecord`, stores `failureSignals: "typed"` too, with no class: a session that exits is a session failure), and the feed line and the stall card read it back through `typedFailureOf`, so `plainProblem` picks the line by class (`signed_out` the sign-in line, `no_headroom` the allowance line, `refused` the plain fallback until it has its own) and never runs its sign-in, allowance or slow-down word rules over a typed failure.
A typed `signed_out` takes the crewmate's sign-in path (`CrewTurns.turnComplete`); `no_headroom` and `refused` take the provider-failure path, and the account's fact - or, for a hold on one model, that model's - then holds the lane (`docs/inbox.md`, "A lane on a withheld account").
A Pi failure is prose, with one typed exception: xAI's `402` (credits spent) is read from where Pi's error puts the status, `xai API error (402): ...` or `402: ...`, never from its words, and only for xAI (`isOutOfCreditsRefusal`, with the session's provider; another provider's 402 can be about one oversized request).
`piEvents` types it as `no_headroom` with no reset, and Antigravity's `refusal` stop reports the same shape; the host fills the reset where the hold is recorded (`recordCutOff` in `src/core/quota/spentAllowance.ts`, through `recordOwnCutOff` in `src/core/accounts/ownAccounts.ts` on every computer), from the limiting window of that sign-in's latest reading on the computer where the refusal happened (its Gemini weekly window for Antigravity).
A refusal with no reset to hold against stays an ordinary failed turn, retried as before.
On this Mac the hold also lays a `rejected` reading over that window, the way Claude's refusal is laid over its meter, so the sign-in reads 0% left until the reset and routing skips it; `servesThere` already skips a held sign-in on a computer.
The hold keeps the lowest percent left the reading showed (`AccountCutOff.leftPercent`), and a later allowance reading that shows more ends it early (`AccountVault.noteReading`, from the sensor's `onAccepted` or, for Antigravity, `AntigravityAllowance`'s `onReading`), as after a top-up; a lower reading is the sensor catching up with the refusal, so the hold keeps that lower one.
A Claude refusal names its own reset, and its hold keeps the lowest percent left of the sensor's own latest reading of the account, before any refusal is laid over it (`spentAllowanceHold`).
So a reset Claude gives back early, such as a Fable reset, which keeps the week's reset time, ends the hold and its refused reading at the next allowance reading instead of leaving the meter at 0% until the old reset.
A hold observed before any reading of the account keeps the first reading after it.
Extra usage and overage windows bound nothing of the plan (`boundsNothing` in `src/shared/quotaSignals.ts`): spent extra usage reads 0% left, and counting it would keep every hold at 0% so no plan reading, and no Recheck allowance, could end it, so `lowestLeft` leaves them out.
The failure's record keeps the class beside the prose, so the feed line reads `no_headroom`, and the crewmate's lane waits without turns (`docs/inbox.md`).
The pushed reading's `status` is kept on its window (`pushed_quota.status`, migration 51); a reading from before the column has none, which is unknown, never `allowed`, and its `resets_at` was stored in epoch seconds, so a reset is trusted only on a `rejected` reading.
The rules above still hold: only a 401 renews, and "sign in again" comes only from proof.

### The cut-off on the account

W1 S7.
Whoever observes a typed cut-off - a crewmate's turn (`CrewTurns.turnComplete`), the seat's (`FirstmateSessionEvents.onSessionEvent`) or the kind classifier's (`AdaptedDecisionModel`, W1 S10) - records it on the account with `AccountVault.noteCutOff`.
The first mate's reading of a provider's refusal in a crewmate's report records `refused` the same way, on the account where it lives, except the account the first mate's own seat runs on (`docs/inbox.md`, "A refusal in a crewmate's report").
A crewmate's turn on another computer met it on that computer's own sign-in, so that computer records it in its own store and this Mac records nothing; that computer's account rows carry it to this Mac, which holds the task on it as it holds one on its own (`docs/helper.md`, "Its own sign-ins").
The fact lives on the account's registry row (`cutOff`, additive: a row an older build wrote has none, which is no cut-off), so it survives a restart, and it goes with the account when the account is removed.

- **One predicate.**
  `servesModels` (`src/core/accounts/credentialHealth.ts`) is false for a connected account whose health reason withholds it: `client_missing`, `client_outdated`, and the cut-off reasons `refused` and `signed_out`.
  The vault's `health()` lays a standing `refused` or `signed_out` over the backend's reading as `degraded` with that reason, so the account stays connected - only proof shows "sign in again" - but serves nothing.
  A proven sign-out still reads as one, and a missing client keeps its own sentence.
  The routing pool (`availableModelsByAccount`), the flagship's eligibility (`Flagship.isEligible` through `servesSync`) and account selection (`selectAccount`, whose `account` row says `skipped <label>: withheld (<reason>)`, and names a withheld account of another provider too, since routing never reached it) read the same predicate.
  Crew delivery holds a lane while a typed cut-off stands on its account - the fact itself, a spent allowance included - and leaves every other not-serving reason to fail its turn as before (`docs/inbox.md`, "A lane on a withheld account").
- **A spent allowance withholds nothing.**
  Its predicate is headroom: a pushed `rejected` reading is a zero window until its reset, even for the sensed Claude row (`withRejectedReadings`, laid over each sensed row by `createQuotaFetcher`'s `overlay`; a reading that flips to or from `rejected` refreshes the snapshot at once).
  The row the sensor measured keeps its other windows; a row it could not measure carries only the refusal; `auth_required` is left standing.
  Only a `rejected` reading's reset is trusted (rows from before migration 51 held seconds).
  The vault still records `no_headroom` with its reset for the lane and seat phases, and holds none with no reset named, since nothing could clear it.
  When the captain's Try again ends the hold, the home's quota wiring ends the account's `rejected` readings with it (`AccountVault.onCutOffChange` in `src/core/quota/homeQuota.ts`, only while the account goes by its answers), so the seat, the crew lanes and the meter never read two answers.
  Every other way a hold ends keeps its own way with the readings: a reset ends each at its own reset, a reading with more left ends them, credits serve past them, and another login forgets them.
- **A hold on one model.**
  A cut-off that names a model while the sensor's latest reading shows room in the plan's account-wide windows (`roomOf`, `spentAllowanceHold`; a model's own weekly does not count) holds only that model on the account (`AccountVault.modelHolds`, kept on the registry row as `modelHolds`, additive), never the account: the account's other models, and the crewmates on them, serve on, and the plan's window is not laid at 0% for it.
  Crewmates on the held model wait without turns and go on when it ends, as on a held account (`docs/inbox.md`, "A lane on a withheld account"); a computer that runs work reports its own holds on its account rows (`AccountView.modelHolds`), so a crewmate there on the held model waits the same way (`docs/helper.md`, "Its own sign-ins").
  With no room on the plan, or no reading, the cut-off holds the account as above.
  The hold keeps the extra usage left the reading showed, and ends at its reset, when a later reading shows more extra usage left (so Recheck allowance ends it once extra usage has room again), when the store names another login, or on the captain's "Try <provider> again".
  The first mate's seat pauses while its own model is held (`Flagship.pause`), and its card offers to move it to another model of the same provider (`docs/architecture.md` §16.8).
- **Clearing, only when a fact changes** (owner Q1 a: never an automatic attempt).
  Each fact carries the stamp it was seen under (`CredentialStamp`): which login the store holds (a digest of the account and organisation the client's config names), when the credential was last written (the plain-file store's modification time, else the Keychain item's), and the client's version, projected from the shared store result by `claudeCredentialStamp` and never carrying a token.
  Its existing digest and file-first modification-date format stay compatible with saved refusals and records of pasted-code logins; neither needs a second reader.
  A part the note could not see is adopted from the next read that does, never counted as a change.
  One fact stands at a time, and a cut-off with a looser way back never replaces a stricter one that stands (refused, then signed_out, then no_headroom): a turn already in flight that settles after a refusal cannot hand it to a clock or a routine rewrite.
  Before the first read after a restart, `servesSync` and `withheldReason` answer from the standing fact.
  - `no_headroom` clears at its reset, or when the store names another login: the spent allowance belonged to the old login, so a swapped-in login is not held by it (and held crew lanes resume within the idle ladder's next tick).
    It also clears on the captain's "Try <provider> again" on the first mate's spent-allowance card, offered once the captain's recheck from the card leaves the seat paused, whether or not its reading was taken (`AccountVault.tryPastSpent`).
    The client can answer on a login the store does not name, such as a token a launcher passes it, and only the provider sees that one, so the account then goes by the provider's answers rather than its allowance reading (`AccountRecord.goesByAnswers`, which `Flagship.pause` reads) until the provider refuses it again or the store names another login.
    The next turn is the attempt: served, the seat stays on the account; refused, the hold, its refused reading and the pause come back, at the cost of that one refused request.
  - `signed_out` clears when the store is written again, names another login, or the provider accepts that same login again.
    A dead login cannot renew itself, so a rewrite is a new sign-in (or a renewal that worked).
    A still-live login never rewrites itself, so a good allowance reading or a turn that succeeded on it clears the mark too (`AccountVault.noteAccepted`), and so does the row's Sign in once it ends, since a store the app cannot read shows no rewrite of the new login.
    A refusal is not cleared by any of those.
  - `refused` clears only on the captain's "Try Claude again" (`AccountVault.tryAgain`, which the seat's refused card calls through its `try-again` host op) or a crew hold card's Resume crew work there, another login, or another client version.
    A live credential renews itself routinely, so a rewrite alone is not a changed login here - which also means signing in again to the same account and organisation does not clear a refusal; "Try Claude again" is the way back after a fix that keeps the same login.
- **A changed login** (INF-1079).
  This applies to an account still on the Terminal's login (`default-login`): a person may switch the machine's Claude login outside the app when one runs out, and the account row stays the same, so the vault keeps the login its store last named on the row (`AccountRecord.login`, kept across a restart).
  An account with a folder of its own is not touched by the Terminal's login changing; its login changes only through its own Sign in (`docs/claude-client.md`, "Each Claude account's own folder").
  Each health or allowance read passes its non-secret projection to `AccountVault.noteCredentialRead`; the vault compares that login and updates Claude's row label from the current identity.
  There is no separate focus-time identity scan; the next ordinary reading observes a swap.
  The first login seen is adopted and an unreadable one is no change; a different one clears whatever cut-off stood on the account and is heard through `AccountVault.onLoginChange`.
  The home's quota wiring (`src/core/quota/homeQuota.ts`) then forgets the old login's pushed readings (`PushedQuotaStore.forget`), drops its row from the last snapshot so it is not carried forward (`QuotaService.forgetAccount`), and takes a reading at once (`refresh("account-changed")`, which, like `demand`, chains after a refresh in flight instead of joining it).
  The sensor keeps each Claude answer under the login it was asked with (`createQuotaFetcher`'s `loginOf`): an answer the old login got is never served from the five-minute ledger, and one that lands after the switch is dropped as `skipped`.
  An unchanged login keeps its spacing, its backoff and its genuine refusal.
  The captain's Recheck allowance (the spent-allowance card, command search, Subscriptions' Refresh) refreshes with `demand`, the one reason that may ask for access (`FirstmateAgent.recheckAllowance`).
  The same Refresh asks each computer that runs work to read its own allowance now, which never asks for access there (`docs/helper.md`, "Allowance and renewal, here alone").
  That same store read supplies the login before the sensor considers a cached answer.
- **A refusal never renews.**
  `AccountVault.renew` answers `withheld` without asking the backend while a refusal stands; the health tick already skips a degraded account, and the sensor's 401 path reads `withheld` as `renewal_withheld` (not knowing), never a sign-out.
  A lost sign-in may still renew: only a 401 renews, and that is the path to proof.

## Which account serves

One rule chooses the account for a task on every computer: this Mac's own accounts and each computer that runs work's own are read by the same selector (`AccountSelector`, `selectAccount` in `src/core/routing/accountRouter.ts`) through the same pool (`reportedAccountPool` in `src/core/computers/accountChoice.ts`; `AccountSelectors.at`, where null is this Mac), over one shape of facts (`AccountFacts` in `src/core/computers/accountFacts.ts`): each account's row, the allowance reading with what sessions said laid over it, and each account's model list.
One function builds that shape on every computer (`ownAccountFacts`): the home reads its own in process, and a computer that runs work sends its own inside its sign-ins report (`signInsReport`).
Only the home picks, on this Mac and for every computer, so a computer that runs work keeps nothing of the pick.

- An account serves when it is on, signed in, needs no new sign-in and nothing withholds it: on a computer that runs work, a missing or outdated client its row names, or a standing refusal or lost sign-in, withholds it as the vault withholds its own.
- The Prefer for crew work pin wins while it serves and its allowance is not spent.
- Otherwise the allowance band, then spend priority, then headroom rank the rest, an account whose allowance is spent passed over; accounts whose allowance is unknown or tied take turns, the least recently picked first.
  The home keeps when it last picked each account, its own by its id and a computer that runs work's by its key (`SelectionMarks`, `<accountId>@<deviceId>`); an account's first read after a restart takes its newest pick from the home's decision record (`DecisionStore.lastAccountPick`), so equal accounts keep taking turns across a restart on every computer.
- The work already running on each account counts against its reading on every computer (`PlacedWorkScores`): a task on a computer that runs work charges that computer's reading of its account, never the home's.
- A reading older than 30 minutes (`READING_STALE_AFTER_MS`, the age a pushed reading turns stale) reads as unknown on every computer, never as room or as spent (`readingNow`).
- A model a withheld account would serve gives the same downgrade words on every computer, naming the computer when it is not this Mac (`withheldModelsOf`, `Router.withheldCause`).
- An account its computer no longer lists allows nothing, this Mac's own included (`accountLimits`), and a custom connection its computer no longer lists refuses its task's reopen with the same disconnect words on every computer.
- When routing finds nothing and only a lost sign-in or a refusal keeps an account from serving, the task waits for that sign-in and starts by itself once it serves again, on every computer (`heldBySignIn`; this Mac's words: "Waiting for the Claude sign-in on this computer, which no longer serves."); a spent allowance is never such a wait: the task is routed, reads the allowance as spent and stops on the run-out card, naming its reset.
- A standing spent-allowance cut-off counts as no room, even while the account's reading still shows some (`AccountPool.heldSpent`).
- Allowance is read through `effectiveFromProvider` against the home's clock, on every computer.
- A task uses only the accounts whose Use on allows its project, on every computer (`AccountSelector.allows`, `usedOn`; `docs/subscriptions-tab.md`, "Use on"): this Mac's from its vault, a computer that runs work's from its rows (`AccountPool.limitedToSync`).
  Work tied to no project, and the first mate's own moves, use only accounts on All projects.
- Each pick records every account it weighed, why each was passed over and why the winner won (`account-candidates`), with the computer named for a computer that runs work's pick and each account by its key there.
- A resume's check and a pick ask the accounts one lookup at a time, and a computer that runs work's pool reads its last report anew for each, narrowing it against the kept models in settings: each run of a resume's or a pick's lookups shares one read projection of the task record and the facts it composes (`AccountSelectorOptions.readFacts`, `TaskService.readProjection`), so it narrows that report once, however many accounts the computer holds.
- What stops a task's turns reads the computer it runs on, too: a cut-off or a hold on its model there holds its lane (`AccountServeability`, over that computer's rows), and a task waiting for an allowance's reset goes on once that computer's own sign-ins have room (`quotaGateWhere`).
  The reset gate reads that computer's pool built for the task, as routing builds it, so only an account whose Use on allows the task's project clears it, on every computer (`QuotaGateReads.allows`).
  A provider's gate counts only those accounts' readings.
  A level's gate reads each model's catalog row, which is the best of every account's readings; once an account the task's Use on leaves out holds a reading of that model's provider, the accounts it lets in judge the model by the catalog's own rule for that model (`effectiveFromProvider`), and none of them measured yet stays eligible.
  The gates are checked again when the home's own reading arrives and when a computer that runs work's sign-ins report arrives.

## Credits past the allowance

INF-4104 piece 1.
A provider can keep answering after the plan allowance runs out, paid from credits the person set up with it: Claude's extra usage, ChatGPT's Codex credits and Copilot's paid premium requests.
Each reading carries what the provider says about them as `credits` on the account's row (`quotaCreditsViewSchema` in `src/shared/quota.ts`): `available`, `spent`, `off` or `unknown`, with a share of a monthly limit used, a balance, `unlimited` or `inUse` where the provider gives them.
No `credits` is unknown too, never `off`.
It is a fact beside the windows: it never bounds or raises a plan window, so a spent window still reads 0% and every reader of the windows is unchanged.
Infinitary neither buys credits, switches them on nor sets their limit; the provider's own site does.

- Claude, from the usage reading's `extra_usage`: `is_enabled: false` is `off`; switched on, `spend_limit_reached` or `utilization` at 100 is `spent`, and below it `available` with that share (`claudeCreditsFromUsage`).
- Claude, from the reading the client pushes mid-session (`readRateLimit` in `src/core/claude/claudeEvents.ts`): `overageStatus`, `overageDisabledReason` and `isUsingOverage` are saved beside the pushed window (`PushedQuotaStore`, three nullable columns).
  The newest reading that names an `overageStatus` decides: allowed is `available`, refused for `out_of_credits` is `spent`, refused for `fetch_error`, `unknown` or no reason is `unknown`, and refused for any other reason is `off` (`pushedCredits`).
  Only a reading younger than `PUSHED_STALE_AFTER_MS` may say `inUse`.
  Every computer keeps what its own sessions said and lays it over its own readings by one rule (`OwnAllowance.pushedWords` in `src/core/accounts/ownAccounts.ts`): the home in its database, a computer that runs work in memory, rebuilt by its next read.
  A window its Claude client says started or stopped refusing, or a change in what extra usage can do, reads that computer's allowance again at once, and the reading the home hears from a computer that runs work already carries the refusal, the credits state and the Keep going switch.
- On a sensed Claude row the newer of the two readings decides the state, and the sensor's share stays beside an `available` state (`withPushedCredits`, laid over the row after `withRejectedReadings`).
- ChatGPT, from the Codex usage reading's `credits` (`has_credits`, `unlimited`, `balance`, `overage_limit_reached`) and `spend_control.reached`: a reached spend or overage limit is `spent`, `unlimited` or `has_credits` is `available` with the balance as sent, and `has_credits: false` is `off`.
- Copilot, from `overage_permitted` on the premium-requests snapshot: `available` or `off`, shown only, and never `spent`, since GitHub does not yet say when a budget stops a request.

The Subscriptions row says the fact in one line under its meters, then where to change it (`creditsLine` in `src/renderer/src/settings/subscriptionsWords.ts`, `docs/subscriptions-tab.md`).
Alone the fact routes nothing, picks no account and pauses nothing; the account's Keep going on credits switch below is what lets an account serve on it.
`src/core/quota/credits.test.ts` reads whole provider answers from `tests/fixtures/quota-credits/`: live Claude and Codex usage readings, the Codex one trimmed of its identity, which also carries its saved resets ("Saved resets" below); the client's pushed readings there are written from its published types.

## Reset times in first mate context

The first mate’s quota line shows a reset time only for a measured account at zero or less and only when the reset is known and still ahead.
When multiple windows jointly bound a spent allowance, its limiting reset is the latest finite future reset among the spent bounds, not the first window to reset.
A window for another model or for extra usage does not count toward an account-wide reset.
A reset is an absolute date and time in the captain’s local zone, with a short zone name, so the timestamp does not tick or change its wording at midnight.

## Keep going on credits

INF-4104 piece 2.
A Claude or Codex account carries a switch, off by default, that lets it keep serving on its provider's credits once its allowance is spent (`CREDITS_SWITCH_PROVIDERS` in `src/shared/quota.ts`; Copilot is left out, since GitHub does not say when a budget stops a request).
The switch is saved on the account's registry row (`AccountRecord.keepGoingOnCredits`, additive: an older row has none, which is off) by `AccountVault.setKeepGoingOnCredits`, which refuses another provider's account.
It is the `account-keep-going` catalog line (`inf:accounts:keep-going`), at the own-words tier: the first mate turns it on only on the captain's typed words, and the run-out card's button is the captain's own click.
The row's menu offers it, and the provider's own limit is the only cap: Infinitary sets none.

- **One predicate.**
  `answersOnCredits` (`src/shared/quota.ts`) is true for a row whose switch is on, whose provider is one of the two, and whose credits are not `off` or `spent`; an unknown fact still answers, and the provider's refusal is what stops it.
  The home lays the switch over every quota row (`stampSwitch` in `src/core/quota/creditsSwitch.ts`, through the fetcher's overlay and `QuotaService`'s `stamp`, the saved snapshot read at start included), so every reader sees it on the row it already reads.
  It lays none on an account the provider refused ("A real refusal still holds" below), so the refusal moves work to another account rather than waiting on it.
  `effectiveFromProvider` marks a spent scope of such a row `onCredits`, the catalog marks its spent models the same way (`markCredits`, for a fixture's catalog too), and `allowanceSpent` (`src/shared/quotaSignals.ts`) is the one exhaustion test: a spent allowance that is `onCredits` is not spent.
  Routing's 0% exclusion, the account pick, the first mate's pause (`Flagship.pause`), the first mate's own model pick, the quota-reset gate and placed work read it, so never-downgrade keeps the level on credits because nothing excludes the model.
- **Credits come last.**
  A model on credits ranks in its own band, `credits`, after `unknown` (`spendBand`), so every included allowance at the level is spent first and a weaker level comes only after it (`docs/routing.md`).
  The band stays inside routing: a crewmate's published model choice names it `near_floor` with the candidate's `onCredits` mark (`modelChoiceOf`), so a paired view that reads the band list strictly still reads the record.
  The catalog's best account per model and the account pick take an account with allowance left before one on credits, and pick among accounts on credits the least recently used.
  The first mate on credits moves first to a sibling of the same provider with measured included allowance (`FirstmateSeat.admitTurn`), and when that sibling runs out, the ladder's first rung takes it back to an account that serves on credits before it pauses (`Flagship.sibling`).
- **The run-out cards.**
  When the first mate's account runs out and its provider says credits are available while its switch is off, the spent-allowance card (`card-fm-no-headroom`) puts Keep going on credits first, with Recheck allowance beside it (`Flagship.creditsOffer`, the `keep-going-on-credits` host op).
  When a crew decision would wait or drop a level because an account's allowance is spent, the router names those accounts (`RoutePreview.spentAt`), and the home raises one crew card per account (`creditsOffers`, `creditsOfferCard`), never keyed by a reset time, which moves with every Codex reading.
  The card carries Keep waiting (`declines`, `decline-offer`), which keeps the no in `SettingsStore` (`OfferAnswers`) for that account and computer across restarts and resets while the card would offer the same choices; a new choice (such as a saved reset becoming available) or another account or computer asks again, and the account row keeps the switch and Use a saved reset.
  An unanswered card put aside stays remembered in memory for the current spent episode until the allowance answers again (`answeredOfferAccounts`).
  Turning the switch on takes the account's card down.
  An account a computer that runs work signed in to on its own has the same switch, saved on that computer (`docs/helper.md`, "Its own sign-ins"): its row in Settings → Intelligence offers it, the `account-keep-going` line takes the computer's `deviceId`, and `inf:accounts:keep-going` takes it as a third argument.
  A crew decision that waits on such an account names the computer (`RoutePreview.spentOn`), and its card says where (`card-credits-offer-<deviceId>-<accountId>`, whose button carries `<accountId>@<deviceId>`), as do its feed lines (`CreditsCards` in `src/core/quota/creditsCards.ts`).
  A home sends the Keep going on credits button only to a view on contract major 16 or later, to a view on major 15 that lists `keep-going-on-credits`, or to the phone, and leaves it off every card it pushes or answers to an older desktop view, whose card reader is strict (`readsKeepGoing`, `withoutUnreadActions` in `src/core/connection/taskAllow.ts`, as for Allow for this task); that view still has Recheck allowance and Settings.
- **A real refusal still holds.**
  A spent allowance the provider refused stands until its reset, switch on or not (`no_headroom` on the account, "The cut-off on the account" above): the row carries no switch while it stands, and the switch serves again once the hold ends.
  A later reading whose credits read `available` after `spent` or `off` ends that hold early (`AccountVault.noteCreditsAvailable`), and so does turning the switch on while the credits read `available`.
- **Feed lines.**
  `CreditsWatch` reads each snapshot against the one before it and says one line when an account that keeps going starts spending credits, and one when its credits run out; a restart says nothing again.

## Saved resets

INF-5369 piece 6.
ChatGPT can give a Codex account saved resets: each one, used on ChatGPT's own usage page, refills the allowance it covers before that allowance resets on its own.
The Codex usage reading's `rate_limit_reset_credits` carries how many the account holds (`available_count`) and how many would apply now (`applicable_available_count`), and the row keeps them as `savedResets` (`quotaSavedResetsViewSchema` in `src/shared/quota.ts`, `codexSavedResets` in `src/core/quota/providers/codex.ts`).
A reading without a count is unknown, never zero, and the row then carries no `savedResets`.
OpenAI's own Codex client reads only the held count, so what decides whether a reset applies now is the provider's, read from the applicable count as sent: a reading may hold one that does not apply yet.
It is a fact beside the windows, like credits: it never raises a window, and routing, the account pick and the first mate's pause read nothing from it.
Infinitary uses one only when the captain chooses Use a saved reset, or on its own for an account whose Use saved resets on their own is on ("Saved resets on their own" below), and then through the Codex CLI the person installed, never by calling ChatGPT itself (`docs/codex-client.md`); the provider's own page (`SAVED_RESETS_PAGE`, `https://chatgpt.com/settings/usage` for Codex) stays the other way.

- The Subscriptions row says the held count in one line under its meters, with the site where one is used (`savedResetsLine` in `src/renderer/src/settings/subscriptionsWords.ts`); none held, or an unknown count, says nothing.
- While a saved reset applies now (`savedResetsNow`), the row's menu offers Use a saved reset (`savedResetItem` in `src/renderer/src/settings/SubscriptionsTab.tsx`), on this computer's accounts and on each computer that runs work's own (`docs/helper.md`, "Its own sign-ins").
- When the first mate's account runs out and a saved reset applies now, the spent-allowance card (`card-fm-no-headroom`) says so in its body, naming the account as its row does, with a link to the provider's usage page beside the sentence (`savedResetsWords` in `src/core/orchestrator/hostCards.ts`, `Flagship.savedResetsNow`), and adds a Use a saved reset button after Keep going on credits (`redeemSavedResetAction`).
- The crew's run-out card rises for an account with credits or with a saved reset that applies now (`creditsOffers`): it says the same sentence and adds the same button, first when the account has no credits to offer.
- The button is the `use-saved-reset` host operation, carrying the account's key (`<accountId>@<deviceId>` for a computer that runs work).
  For this computer's account that Codex is already signed in to, the click uses the reset at once; otherwise it opens Settings → Intelligence, whose row starts the use with Codex's sign-in (`pendingUseSavedReset`).
- The catalog line `account-use-reset` (`inf:accounts:use-saved-reset`) is at the own-words tier: the first mate uses a reset only on the captain's typed words, and only for an account Codex is already signed in to; any other is refused with words that say to choose Use a saved reset on the account's row.
- What the use came to is one feed line naming the account: used, with how many are left when Codex says; nothing to reset, since no allowance it covers was spent; or none left (`savedResetLine` in `src/core/codex/savedResets.ts`).
  After a use the allowance is read again at once (`demand`), and the account's crew run-out card is taken down.
- A home sends the button only to a view that lists `use-saved-reset` among its contract changes, and leaves it off every card it pushes or answers to an older view (`readsSavedReset`, `withoutUnreadActions` in `src/core/connection/taskAllow.ts`); that view keeps the body's link to the provider's page.

### Saved resets on their own

INF-5478's plan, piece 2.
Each Codex account carries a switch, Use saved resets on their own, off until the person turns it on (`AccountRecord.useSavedResets`, saved on the computer that holds the account; `AccountVault.setUseSavedResets` refuses any other provider's account).
With it on, Infinitary may use one of the account's saved resets without a click, only when work waits on its spent allowance and no account at that level has room.
Accounts with allowance left come first.
A saved reset is weighed as work starts on credits, not before it: an account that keeps going on credits serves that work until the question ends, the reset is used and a new reading shows the allowance back.

- The moment is a committed crew decision that waits or drops a level on the account's spent allowance (`RoutePreview.spentAt`), or that keeps going on its credits (`RoutePreview.creditsAt`), and the first mate's ladder once no sibling account has room (`savedResetsSpent` in `FirstmateSeat`).
  There the seat either serves the turn on credits at once, when its account keeps going on credits, without waiting for the question, or pauses on the spent allowance until a higher reading resumes it.
- Whether a reset beats waiting for the refill is a judgment, so the `saved-reset` decision use asks it as a choice between use and wait (`AutoSavedResets` in `src/core/codex/autoSavedResets.ts`; `docs/decision-models.md`, "The uses").
  Its facts are the account's plan, how much of each allowance is left and how many hours until it refills, how many saved resets it holds and how many apply now, and which work waits.
- It is asked once per spent allowance of an account, like `creditsOffers`; a reading that shows the allowance back above zero lets it be asked again the next time the account is spent.
- An abstention, a failed question, the use switched off, or the account's switch off all mean wait: nothing is used and the run-out card keeps its Use a saved reset button.
- A use goes through the same path as Use a saved reset (`SavedResets.use`), and its feed line says Infinitary used a saved reset on the account so waiting work could continue, with how many are left when Codex says (`savedResetLine`).
  It never shows a sign-in: a use that needs Codex's sign-in fails, says why in the feed and leaves the card's button.
- The switch sits in the account row's menu (`autoResetsItem`), and the run-out card offers it as a secondary action after Use a saved reset while it is off (`autoResetsAction`, the `use-saved-resets` host operation).
  Turning it on while Codex is not signed in to the account starts Codex's sign-in on the row first and uses nothing; the switch stays off if the sign-in does not finish.
  A card's click turns it on at once for this computer's account that Codex is already signed in to, and otherwise opens Settings → Intelligence, whose row starts it with the sign-in (`pendingUseSavedResets`).
- The catalog line `account-use-saved-resets` (`inf:accounts:use-saved-resets`) is at the own-words tier and takes a `deviceId` for a computer that runs work's account; turning it on there with Codex not signed in is refused with words that say to turn it on from the account's row.
- A computer that runs work is asked with the `inf:sign-ins:use-saved-resets` order, sent only to a computer that lists the `auto-saved-resets` change (`DeviceSignIns.setUseSavedResets`); a view that does not list it gets no switch action on the run-out card (`readsAutoSavedResets`).

## Amazon Bedrock refusals

Amazon Bedrock has no allowance meter.
Its built-in agent uses the named AWS response code, not a bare HTTP 403 or an error sentence.
`ExpiredTokenException` and `UnrecognizedClientException` say to sign in again; for a named profile, the request first tries one fresh resolution if AWS refused it before streaming.
`AccessDeniedException` says this AWS account may not use the model, and `ThrottlingException` backs off without asking for sign-in.
A profile renewal rejected by AWS with a terminal code also asks for sign-in: a changed password or expired console sign-in, or a refused IAM Identity Center refresh grant.
Named AWS permission failures and throttling during profile resolution do not offer sign-in.
An ambiguous local profile failure says that Infinitary could not use the AWS sign-in and offers Sign in without marking it expired or signed out.
The sign-in action opens AWS's own sign-in for an existing AWS IAM Identity Center or console profile, or asks for a replacement Bedrock API key.
Before work resumes after profile sign-in, Infinitary rechecks Claude model access in that account’s region and saves the new list.
AWS may bill those checks.
