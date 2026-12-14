/**
 * The limits ledger (INF-484 move 8; docs/agents-reach.md, "The limits
 * ledger"). Every named limit in the host's code - a `const` whose name
 * carries a limit word (`MAX`, `MIN`, `CAP`, `LIMIT`, `BUDGET`, `CEILING`,
 * `FLOOR`) in `src/core`, `src/shared`, `src/main` or `src/preload` - is in
 * this file once, so a new one cannot slip in unclassified:
 *
 *   LIMITS    a limit that rests on a fact (one the app holds, or one
 *             outside it), on consent, or on a physical limit of the
 *             process, with its way out: what an agent or a person does
 *             when work meets it;
 *   BASELINE  a limit that rests on a number the app made up - a verdict
 *             still in code (docs/principles.md, "Build the agent's reach,
 *             never its verdicts"). It only shrinks: a limit leaves it when
 *             its verdict goes to the agent, and a new entry is a move its
 *             pull request explains, as a moved replay number is.
 *
 * What a limit rests on is a judgment its author and reviewer make by the
 * four questions, never this check, which only keeps the ledger and the code
 * in step. The words match the hold registry's (`src/shared/holds.ts`).
 * Plain Node type stripping, no install; `pnpm check` runs it.
 *
 *   node scripts/limits.ts            exits 1 naming each limit out of step
 *   node scripts/limits.ts --counts   counts by what each limit rests on
 *   node scripts/limits.ts --list     every named limit, where it is and its entry
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** What a classified limit rests on: the hold registry's words, less a made-up number. */
export type LimitRests = "record" | "outside fact" | "consent" | "physical limit";

export type LimitEntry = { rests: LimitRests; way: string };

/** The code the ledger reads: the host's, never the window's drawing or a test, and the phone check's command
 * deadlines (INF-5387's plan, piece 1), each of which rests on recorded times, and the size check's two lines
 * on AGENTS.md, the captain's picks. */
export const LIMIT_ROOTS = [
  "src/core",
  "src/shared",
  "src/main",
  "src/preload",
  "scripts/phone-deadlines.ts",
  "scripts/agent-memory.ts",
] as const;

/** A name is a limit's when one of its words, split at `_`, is one of these. */
export const LIMIT_WORDS = ["MAX", "MIN", "CAP", "LIMIT", "LIMITS", "BUDGET", "CEILING", "FLOOR"];

const record = (way: string): LimitEntry => ({ rests: "record", way });
const outside = (way: string): LimitEntry => ({ rests: "outside fact", way });
const physical = (way: string): LimitEntry => ({ rests: "physical limit", way });

/** Each limit that rests on a fact, consent or a physical limit, by file, with its way out. */
export const LIMITS: Record<string, Record<string, LimitEntry>> = {
  // A person's hooks cross the connection with each prompt and their kept
  // copies travel in the personal set (docs/hooks.md); the list and each
  // copy stay inside one message and one set.
  "src/shared/hooks.ts": {
    // The approved personal hooks plan caps a hook's time limit at 10 minutes.
    HOOK_TIMEOUT_MAX_SECONDS: {
      rests: "consent",
      way: "a hook naming more than 10 minutes is listed as Not run, since every call it covers would wait that long; the person shortens it or splits its work",
    },
    HOOKS_MAX: physical(
      "hooks past the 64th are listed as Not run; the person removes hooks they no longer use",
    ),
    HOOK_FILE_MAX_BYTES: physical(
      "a hook whose command names a file over 1 MiB is listed as Not run; the person points the command at a smaller script",
    ),
    HOOK_COMMAND_MAX: physical(
      "a longer command is listed as Not run, shown cut; the person moves it into a script the command names",
    ),
  },
  "src/core/hooks/hookRunner.ts": {
    OUTPUT_MAX: physical(
      "a hook's output past 64 KiB per stream is not read; its exit code still decides, and the hook writes its answer first",
    ),
  },
  "src/shared/planParts.ts": {
    PLAN_PART_GOAL_MAX: record(
      "shorten the part's goal to 2,000 characters or fewer, named in emit_card's parts description and its refusal",
    ),
  },
  // One computer's policy report crosses the connection and the window whole
  // (docs/managed-policy.md, "The strictest value wins"); the effective policy
  // is worked out before any cut, so no cut loosens it.
  "src/shared/managedPolicy.ts": {
    POLICY_SOURCES_MAX: physical(
      "the effective policy still counts every source; Settings lists the first 128, and an administrator who keeps more drop-in files merges them",
    ),
    POLICY_UNKNOWN_KEYS_MAX: physical(
      "Settings lists a source's first 64 unknown keys; they do nothing either way, and the administrator reads the rest in the file",
    ),
    POLICY_KEY_LENGTH_MAX: physical(
      "an unknown key is listed cut at 256 characters; it does nothing either way",
    ),
    POLICY_UNKNOWN_VALUES_MAX: physical(
      "Settings lists a source's first 64 unknown list items; they allow and block nothing either way, and the administrator reads the rest in the source",
    ),
    POLICY_LIST_ITEMS_MAX: physical(
      "a source's list over 256 items is unreadable rather than cut, which fails closed; a block list that needs more splits across drop-in files, whose lists add up",
    ),
    POLICY_HOOKS_MAX: physical(
      "a source's hooks over 256 hooks or matcher groups is unreadable rather than cut, which fails closed; more split across drop-in files, whose hooks join",
    ),
    POLICY_HOOK_EVENT_MAX: physical(
      "an event name over 64 characters makes its source unreadable rather than cut, which fails closed; Claude Code's event names are under 30",
    ),
    POLICY_HOOK_MATCHER_MAX: physical(
      "a matcher over 1,024 characters makes its source unreadable rather than cut, which fails closed; it is the person's hooks' own matcher limit",
    ),
    POLICY_LIST_ITEM_LENGTH_MAX: physical(
      "a list item over 2,048 characters, the longest address browsers keep, makes its source unreadable rather than cut, which fails closed",
    ),
    // The approved policy address plan sets the pins at 1 to 4 keys and the
    // refresh at 15 to 1,440 minutes (docs/managed-policy.md, "A policy address").
    POLICY_SIGNING_KEYS_MAX: {
      rests: "consent",
      way: "more than 4 pinned keys make the source unreadable, which fails closed; an administrator rotating keys pins the old and the new and drops the old once every computer has it",
    },
    POLICY_REFRESH_MINUTES_MIN: {
      rests: "consent",
      way: "a refresh under 15 minutes makes the source unreadable, which fails closed; an administrator who needs a change sooner names the address anew, which reads it at once",
    },
    POLICY_REFRESH_MINUTES_MAX: {
      rests: "consent",
      way: "a refresh over 1,440 minutes makes the source unreadable, which fails closed; a copy meant to hold longer sets no expiry and is read daily",
    },
    POLICY_ADDRESS_LENGTH_MAX: physical(
      "an address over 2,048 characters, the longest address browsers keep, makes its source unreadable rather than cut, which fails closed",
    ),
    POLICY_ADDRESSES_MAX: physical(
      "the effective policy still counts every address; Settings lists the first 16, and an administrator who names more serves them from one",
    ),
  },
  // Each address filter read once (docs/managed-policy.md, "The crew's browser").
  "src/shared/urlFilters.ts": {
    PARSED_MAX: physical(
      "past 4,096 distinct entries the cache starts again empty and entries are read again as asked; nothing is refused",
    ),
  },
  // A policy is a few kilobytes; the cap keeps a wrong address from filling the core's memory.
  // The yes at a computer (docs/managed-policy.md, "A yes on this computer"):
  // its asks wait in its own process and its file, and its door reads one
  // small request at a time from this computer's own window and commands.
  "src/shared/localYes.ts": {
    LOCAL_YES_ASKS_MAX: physical(
      "an order past 32 waiting asks is refused as Not now, not asked; the person answers or ends what waits, and a task refused that way waits in the backlog for the captain's Start, as after Not now",
    ),
  },
  "src/core/policy/localYesDoor.ts": {
    BODY_MAX: physical(
      "a request over 4 KiB is refused unread; every request the window and work commands send is a few hundred bytes",
    ),
  },
  "src/core/policy/policyAddress.ts": {
    POLICY_ANSWER_BYTES_MAX: physical(
      "an answer over 1 MiB is refused and the address is named unreadable, which fails closed; a longer block list splits across drop-in files on the computer",
    ),
  },
  "src/shared/actionGate.ts": {
    GATE_HOOK_NAME_MAX: physical(
      "a longer hook name is cut on the computer, saying so, and the gate still records and holds the stop",
    ),
    GATE_HOOK_WORDS_MAX: physical(
      "a hook's longer words are cut on the computer, saying so; the crewmate reads the hook's whole words there",
    ),
    GATE_INPUT_MAX: physical(
      "100,000 characters fits beside the rest of the review question in a 64,000-token window, the smallest among the default decision models; a longer call is marked cut, the reviewer is not asked and it runs only on the captain's yes",
    ),
    GATE_CALL_MAX: physical(
      "the window's card frame (524,288 characters): a consent card draws the input whole, so a longer one could never open, and a stop that keeps it leaves a task's record far within one 64 MiB connection frame; a longer call is stopped, a card naming it is refused with words saying why, and a card that would still not open with the call drawn is refused as every oversized card is",
    ),
  },
  "src/shared/approvalMode.ts": {
    AUTO_REVIEW_RULES_MAX: physical(
      "Claude's client takes the review rules on its command line, which Windows caps at 32,767 characters; merged rules past 64 in a list are never cut, which would loosen the review: Automatic review is not allowed instead, and the administrator trims their rules",
    ),
    AUTO_REVIEW_CHARACTERS_MAX: physical(
      "the same command-line cap, shared with the rest of what the session passes; merged rules past 16,000 characters leave Automatic review not allowed rather than cut, and the administrator trims their rules",
    ),
  },
  "src/shared/preferences.ts": {
    PANEL_PROJECTS_MAX: record(
      "a longer list is refused in words naming the bound; All projects covers every project",
    ),
  },
  "src/shared/zodRefusal.ts": {
    MAX_ENUM_LISTED: physical(
      "lists above 12 enum values print the total count and the first 8 values so a tool refusal stays readable",
    ),
  },
  // The captain's two lines for AGENTS.md (docs/testing.md, "The size check on AGENTS.md"),
  // over a trimmed file of 75 lines and about 1,050 words.
  "scripts/agent-memory.ts": {
    AGENTS_WORD_CEILING: {
      rests: "consent",
      way: "pnpm check refuses the change; move detail to the page that owns it, or raise the number in a change that says why",
    },
    AGENTS_WARNING_WORD_LIMIT: {
      rests: "consent",
      way: "a run on main fails and starts one trim task, holding nothing; raise the number in a change that says why",
    },
  },
  // The captain's pick on INF-9366's audit card, finding 3: "Reads and changes accept a unique start of an id,
  // 8 characters or more", as agents shorten a long id; a short direction id is exactly this long.
  "src/core/knowledge/directions.ts": {
    DIRECTION_ID_START_MIN: {
      rests: "consent",
      way: "a shorter start is answered as no direction, with words to read the directions for the whole d: id; the whole id always names it",
    },
  },
  // INF-10079's approved plan, part 2: a Codex crewmate's web search answers "up to ten sources".
  "src/core/pi/codexSearch.ts": {
    WEB_SEARCH_MAX_SOURCES: {
      rests: "consent",
      way: "the pages the answer cited come first; the crewmate searches again with other words for more",
    },
  },
  // INF-12002's approved plan: xAI's answer is read through "the bounded quota transport with a picture-sized reply limit".
  "src/core/image/grokImage.ts": {
    MAX_REPLY_BYTES: {
      rests: "consent",
      way: "an answer past 16 MB is read as a failed request, which the crewmate reads in fixed words and may ask again",
    },
  },
  // INF-11689's approved plan, part 1: a picture follows "up to 5 named reference pictures".
  "src/core/image/pictureFiles.ts": {
    MAX_REFERENCES: {
      rests: "consent",
      way: "refused before anything is sent, naming 5; the crewmate picks the references that matter most",
    },
    MAX_REFERENCE_MB: outside(
      "refused before anything is sent, naming 50 MB, OpenAI's bound on one request's input; the crewmate names fewer or smaller pictures",
    ),
  },
  // The captain's bound for a report's asks, "like 4000 chars", on INF-8592's audit card.
  "src/core/tasks/reportEntry.ts": {
    DELIVERED_ASK_LIMIT: {
      rests: "consent",
      way: "a longer ask is delivered cut with its counts and the read that returns it, and its report keeps it whole",
    },
  },
  "scripts/phone-deadlines.ts": {
    PHONE_COMMAND_BUDGET_MS: record(
      "the command is ended and its processes and simulator kept in hung-*.txt; the check fails naming it, retries nothing, and its failed job is requested again",
    ),
    PHONE_BUILD_BUDGET_MS: record("the build is ended and kept as hung-*.txt; the check fails naming it and is requested again"),
    PHONE_PACKAGE_TESTS_BUDGET_MS: record(
      "the package tests are ended and kept as hung-*.txt; their failure is reported and the simulator tests still run",
    ),
    PHONE_JOB_BUDGET_MS: record(
      "a request whose passes, and the starts of a job's later devices, add up to more is dealt into more jobs, each on its own phone Mac; a pass longer by itself runs in a job of its own, still stopped at the gate step's 30 minutes",
    ),
    PHONE_PART_BUDGET_FLOOR_MS: record(
      "a part past twice its recorded time fails naming itself; a part that grew records its new time in scripts/phone-part-times.json",
    ),
    PHONE_WRAP_UP_BUDGET_MS: record(
      "a part's xcodebuild still running a minute after its tests ended is ended and kept as hung-*.txt; the part fails naming it, retries nothing, and its failed job is requested again",
    ),
  },
  "src/core/placed/diskBrakeWindow.ts": {
    DISK_BRAKE_FLOOR_BYTES: physical("the approved free disk space floor for pausing a sustained writer"),
  },
  "src/core/placed/diskDiagnosis.ts": {
    DIAGNOSIS_LIMIT: physical("if a native reading stalls, tell the warning with the growth facts available so far"),
  },
  "src/core/placed/diskRates.ts": {
    MAX_GAP: record("a gap longer than ordinary fresh resource observations restarts the rate window; low space still qualifies"),
  },
  "src/core/placed/diskWarning.ts": {
    ONSET_DIAGNOSIS_LIMIT: record("tell the first warning even if a volume stops returning diagnosis"),
    MAX_SAMPLE_GAP: record("a gap longer than ordinary fresh resource observations restarts the confirmed quiet stretch"),
  },
  "src/core/placed/diskVolumes.ts": {
    VOLUME_PROVEN_LIMIT: physical("bound the threads blocked volumes can hold; one thread reads each volume"),
    DISCOVERY_TIME_LIMIT_MS: physical("stop waiting for a discovery that blocks; its answers so far count and the folder that blocked waits for the recheck"),
    DISCOVERY_STRANDED_LIMIT: physical("bound discovery probes stuck in a read past their kill; a new discovery waits for one to exit"),
    DISK_READ_BUDGET_MS: physical("leave disk availability unknown on a slow filesystem; other resource facts and placement do not wait for it"),
  },
  "src/core/claude/claudeCostReports.ts": {
    CLAUDE_COST_REPORT_BODY_MAX: physical("a local export over 1 MiB is refused; terminal usage accounting remains available"),
    CLAUDE_FORWARD_BODY_MAX: physical(
      "a batch over the collector's default 20 MiB request limit is refused; terminal usage accounting remains available",
    ),
  },
  "src/core/tailscale/tailscaleService.ts": {
    HEADER_MAX_BYTES: physical(
      "matches the 4 KiB LimitReader on the private loopback control channel; oversized headers close the local socket",
    ),
  },
  "src/core/pi/customApiToken.ts": {
    CUSTOM_TOKEN_RECENT_LIMIT: {
      rests: "consent",
      way: "captain chose a short bounded history; current and running-request tokens stay guarded independently",
    },
  },
  "src/shared/accountUseOn.ts": {
    USE_ON_MAX: physical(
      "bounds one saved account row and its request; a longer list is refused whole, and All projects covers every project",
    ),
  },
  "src/core/antigravity/antigravityUsage.ts": {
    REPORT_OUTPUT_MAX_BYTES: physical("the read stops and counts as unreadable; the last reading is kept"),
  },
  // The Antigravity program's own customization_token_budget default, read from the 1.5.23 program.
  "src/core/antigravity/toolBudget.ts": {
    AGY_CUSTOMIZATION_BUDGET: outside(
      "a session whose tool list the program would cut refuses to open naming the tools, and a call of a cut tool stops the turn naming it; the app's tools are made smaller in a change",
    ),
  },
  // GitHub registers a pull request's workflow runs within seconds of it opening (outside issue #355).
  "src/core/batches/noChecks.ts": {
    BATCH_EMPTY_READING_MIN_MS: outside(
      "the batch reads again at the app's next look and any check that registered holds it until it passes; a check that runs ends the project's no-checks record",
    ),
  },
  "src/core/axi/appToolAnswers.ts": {
    SHELL_WHOLE_MAX_CHARACTERS: physical(
      "a task key overview past it names its longest fields in omitted with their character size, each read whole via tasks --key <KEY> --field <name>",
    ),
    RATE_LIMIT_LOW_WATERMARK: physical(
      "only hides plentiful rateLimit metadata on command output; remaining below it is always shown and direct tools keep the full header",
    ),
    WORKFLOW_INLINE_STEPS_LIMIT: physical(
      "summarizes passing steps by state and always lists every non-success step; full steps remain on the direct read_workflow tool",
    ),
  },
  "src/core/axi/cli.ts": {
    // axi.md's truncation principle, in the plan the captain approved and docs/axi-commands.md records.
    REFUSAL_QUOTE_MAX_CHARACTERS: record(
      "only shortens what a refusal echoes back; the caller already holds its whole argument, and the refusal names its length",
    ),
  },
  "src/core/axi/commandDoor.ts": {
    WATCH_WAIT_CEILING_MS: physical(
      "watch answers what it has with its cursor; the next watch --after reads on",
    ),
  },
  "src/core/axi/channel.ts": {
    CAP_MARGIN_MS: physical("the op keeps running; the shell's next command gets its kept answer"),
    REQUEST_MAX: physical("refused in words: arguments too long; the 1 MiB bound is not named"),
    FEEDBACK_BODY_FILE_MAX: outside(
      "four of GitHub's issue bodies; refused in words: the body file is too long to read",
    ),
  },
  "src/core/secrets/bringReaders.ts": {
    BRING_VALUE_MAX_BYTES: outside(
      "Automic Vault holds at most 1 MiB per secret; a larger value arrives unticked as too large and stays where it is",
    ),
  },
  "src/core/secrets/bringJson.ts": {
    JSON_DEPTH_MAX: physical("invalid source; ask the tool for a flat object with the names to keep"),
  },
  "src/core/secrets/bringOutput.ts": {
    BRING_OUTPUT_MAX_BYTES: physical(
      "the source is stopped and nothing is kept; the crewmate asks again for fewer secrets at a time",
    ),
  },
  "src/core/browser/browserLimit.ts": {
    TASK_BROWSERS_FLOOR: record("every computer runs one task browser, however little memory it reads"),
    TASK_BROWSERS_CEILING: record(
      "the most one computer runs at once; the next open is refused in words, and its crewmate is woken once one closes",
    ),
  },
  "src/core/browser/crewmateCommands.ts": {
    DID_NAME_MAX: physical("clipped with an ellipsis on the line; the action itself is unchanged"),
  },
  "src/core/browser/diagnostics.ts": {
    TEXT_MAX: physical("clipped; the rest of the console line or address is not kept"),
  },
  "src/core/browser/outline.ts": {
    FULL_TEXT_MAX: physical("clipped; the answer counts the characters left unread, no way on"),
    NAME_MAX: physical("cut short and marked so; snapshot @ref reads the passage in full"),
  },
  "src/core/browser/pageNotices.ts": {
    NOTICE_MAX: physical("clipped with an ellipsis; the rest of the notice is not kept"),
  },
  "src/core/browser/window.ts": {
    FOLD_MIN: physical("a repeat folds to a pointer naming the line of its first copy"),
    CONTEXT_MAX: physical("three lines show above instead; a window from a line reads more"),
  },
  "src/core/claude/claudeRenewalRecord.ts": {
    RENEWAL_RECORD_MAX: physical(
      "the oldest renewals drop so the local file stays small; the newest 200 are kept",
    ),
    RENEWAL_LINES_MAX: physical(
      "a renewal keeps the client's newest refresh lines; the earlier ones of that run drop",
    ),
  },
  "src/core/claude/claudeSessionOptions.ts": {
    CLAUDE_THINKING_FLOOR_TOKENS: outside("thinking turns off when the output cap is at or under it"),
    // The captain chose 3 days (2026-11-04), a policy value, not a measured need.
    CLAUDE_COMMAND_TIME_CEILING_MS: {
      rests: "consent",
      way: "the client stops the command; the crewmate starts it again with a fresh limit",
    },
  },
  "src/core/connection/stagedText.ts": {
    STAGED_TEXT_MIN_BYTES: physical(
      "a shorter string rides in the request's own frame; a longer one goes ahead in its own",
    ),
    STAGED_MAX_BYTES: physical(
      "a string past it is dropped and its request refused, so nothing is sent; the view says to send it again",
    ),
    STAGED_MAX: physical(
      "a string past it is dropped and its request refused, so nothing is sent; the view says to send it again",
    ),
  },
  "src/core/connection/heldAnswers.ts": {
    // A digest and a held frame cross in about 100 bytes, so a shorter answer saves nothing kept.
    HELD_MIN_BYTES: physical("an answer under it is not kept and crosses whole each time, as before"),
    // What one view's link keeps in memory of the answers it may name.
    HELD_LIMITS: physical(
      "the least recently asked answer drops, and its next read crosses whole once before it is held again",
    ),
  },
  "src/core/connection/journal.ts": {
    DEFAULT_JOURNAL_LIMITS: physical("the oldest pushes drop; a device behind them is told to reload"),
  },
  "src/core/connection/outbox.ts": {
    // Holds the longest order PACKAGE_ORDER_PASSWORD_MAX allows, each character written as six bytes.
    SECRET_ORDER_MAX_BYTES: physical(
      "a longer credential order is refused before it is written, and the update says it could not update",
    ),
  },
  "src/core/claude/claudeActionGate.ts": {
    KEPT_VERDICTS_MAX: physical(
      "the oldest call's verdict drops; if the client still asks about that call, the gate decides it again",
    ),
  },
  "src/core/decisions/actionReview.ts": {
    ACTION_REVIEW_LIMITS: physical(
      "each fact is cut to fit one decision question, the transcript from its oldest end; the reviewer reads what is left",
    ),
  },
  "src/core/decisions/correctionSources.ts": {
    // The captain chose today's sizes on INF-4527: "at most about 1,800 words, up to 600 of them from the card".
    CORRECTION_EXCERPT_BYTE_LIMIT: {
      rests: "consent",
      way: "an oversized exact reply is not checked; the person can still keep the instruction by asking",
    },
    CORRECTION_CARD_BYTE_LIMIT: {
      rests: "consent",
      way: "the card excerpt says content was left out; the reply itself is always sent whole",
    },
  },
  "src/core/decisions/gemini/geminiClient.ts": {
    MAX_OPTIONS: outside(
      "Google's Decisions API refuses more than 255 options; reason too-many-options recorded and the adapter answers",
    ),
    MAX_OPTION_CHARS: outside(
      "Google's Decisions API refuses an option id past 128 characters; reason invalid-question recorded and the adapter answers",
    ),
  },
  "src/core/decisions/jev/jevClient.ts": {
    JEV_MAX_OPTIONS: outside("the question answers its abstention, reason too-many-options recorded"),
  },
  "src/core/devices/dial.ts": {
    ANSWER_MAX_BYTES: physical("pairing fails in words: the home's answer is too long"),
  },
  "src/core/devices/findHome.ts": {
    ANNOUNCED_HOMES_MAX: physical(
      "each name and address is a process; the rest go unheard this look, and the next try looks again",
    ),
  },
  "src/core/devices/publishedBuilds.ts": {
    MAX_BYTES: physical("file deleted; said as a download that stopped, bound not named"),
  },
  "src/core/devices/relay.ts": {
    SAID_MAX: physical("clipped to 1 KiB; the rest of nc's stderr is not kept"),
  },
  "src/core/devices/ssh.ts": {
    SOCKET_PATH_LIMIT: outside("refused in words: folder too deep for a socket; it lives under /tmp"),
  },
  "src/core/freeze/freezeRecorder.ts": {
    RECORD_MAX_LINES: physical(
      "the oldest lines drop so the file on disk stays small; the newest stalls are kept",
    ),
    PASS_RECORD_MAX_LINES: physical(
      "the oldest passes drop so the file on disk stays small; the newest day is kept",
    ),
  },
  "src/core/freeze/memoryRecorder.ts": {
    MEMORY_RECORD_MAX_LINES: physical(
      "the oldest readings drop so the file on disk stays small; the newest week is kept",
    ),
  },
  "src/core/forge/api.ts": {
    API_REQUEST_MAX_BYTES: physical("refused in words naming 256 KiB; send a smaller body"),
    API_RESPONSE_MAX_BYTES: physical("refused in words naming 256 KiB; ask a smaller page with per_page"),
    API_PER_PAGE_MAX: outside("refused in words: per_page must be 1 to 100; follow nextPath"),
  },
  "src/core/forge/providers/github/attachments.ts": {
    RESPONSE_LIMIT: physical("upload said uncertain; a deliberate retry after the orphan is checked"),
  },
  "src/core/forge/providers/github/conditionalGets.ts": {
    KEPT_ANSWER_MAX_BYTES: physical("not kept; that read is answered in full each time, nothing refused"),
    KEPT_ANSWERS_MAX_BYTES: physical("the oldest kept answer is forgotten; its next read is answered in full"),
  },
  "src/core/forge/providers/bitbucket/client.ts": {
    MAX_DOWNLOAD_REDIRECTS: physical("refused in words: redirected too many times; nothing further"),
  },
  "src/core/web/publicPage.ts": {
    PAGE_MAX_BYTES: physical("the page's text is cut there and the answer says so; read a smaller page"),
    MAX_REDIRECTS: physical("refused in words: redirected too many times; nothing read, call again with the last address"),
  },
  "src/core/forge/providers/bitbucket/contributions.ts": {
    MAX_PAGES: physical("refused in words, nothing made; adding the fork as a project contributes from it"),
  },
  "src/core/forge/providers/bitbucket/dataCenterContributions.ts": {
    MAX_PAGES: physical("refused in words, nothing made; adding the fork as a project contributes from it"),
  },
  "src/core/forge/providers/bitbucket/dataCenterProjects.ts": {
    MAX_REPOSITORY_PAGES: physical("listing says some were not read; a pasted link or KEY/slug is looked up"),
  },
  "src/core/forge/providers/bitbucket/projects.ts": {
    MAX_PAGES: physical("listing says some were not read; a pasted link or workspace/name is looked up"),
  },
  "src/core/forge/providers/github/githubForge.ts": {
    MAX_RULE_PAGES: physical("refused in words: more rules than the app reads; no way past it"),
    MAX_CHECK_PAGES: physical("one pending item stands for the rest; never reads green, no way past"),
    MAX_LISTED_PROJECTS: physical("listing says newest only; an exact owner/name is looked up directly"),
    MAX_PULL_FILE_PAGES: physical("GitHub lists no more; who the click asks reads unknown, never no one"),
  },
  "src/core/forge/providers/gitlab/attachments.ts": {
    RESPONSE_LIMIT: physical("upload said uncertain; a deliberate retry after the orphan is checked"),
  },
  "src/core/forge/providers/gitlab/client.ts": {
    GITLAB_READ_MAX_BYTES: physical("refused in words: GitLab's answer is too large to read; no paging"),
    MAX_DOWNLOAD_REDIRECTS: physical("refused in words: redirected too many times; nothing further"),
  },
  "src/core/forge/providers/gitlab/gitlabForge.ts": {
    MAX_JOB_PAGES: physical("a pending item says more jobs than the app reads; never reads green"),
    MAX_MERGE_COMMIT_READS: physical("none yet: later merged-result pipelines go uncounted, silently"),
  },
  "src/core/forge/providers/gitlab/oauth.ts": {
    MAX_BYTES: physical("sign-in fails in words: oversized sign-in answer; sign in again"),
  },
  "src/core/forge/providers/gitlab/projects.ts": {
    MAX_PAGES: physical("listing says newest only; an exact owner/name is looked up directly"),
  },
  "src/core/forge/releaseFile.ts": {
    RELEASE_UPLOAD_MAX_BYTES: outside("refused in words naming the 2 GB cap; send a smaller file"),
    PATH_MAX: physical("refused in words that do not name the bound; give a shorter path"),
  },
  "src/core/forge/signIns.ts": {
    HEALTH_LOG_MAX_BYTES: physical("the oldest lines drop; the newest half is kept"),
  },
  "src/core/forge/workflows.ts": {
    WORKFLOW_LOG_MAX_BYTES: physical("refused in words naming 8 MiB; no way to read a longer log"),
    WORKFLOW_ARTIFACT_MAX_BYTES: physical("refused in words naming 64 MiB; list a larger one and save selected files"),
  },
  "src/core/forge/zipParts.ts": {
    ZIP_MAX_ENTRIES: outside("refused in words naming 65,534 files; save the selection in parts"),
  },
  "src/core/gifFormat.ts": {
    MAX_GIF_DEMO_LONG_SIDE: physical("refused in words naming 1280 by 720; scale it down"),
    MAX_GIF_DEMO_SHORT_SIDE: physical("refused in words naming 1280 by 720; scale it down"),
    MAX_GIF_DEMO_BYTES: physical("refused in words naming 8 MB; shorten it or make it smaller"),
    MAX_CODES: outside("none needed: the GIF format's own bound"),
  },
  "src/core/helper/route.ts": {
    SOCKET_PATH_MAX_BYTES: outside("refused (no-socket); the folder is made under /tmp to fit"),
  },
  // A home built before plan-parts-uncapped reads at most 12 parts; this build declares no count of its own.
  "src/core/helper/toolCallbacks.ts": {
    OLDER_HOME_PLAN_PARTS_MAX: outside(
      "refused in words naming 12 and the older home: declare the rest on a later plan card, or update Infinitary on the home",
    ),
  },
  "src/core/hostEnv.ts": {
    SHELL_CAP_ENV: record("the operation goes on; the command prints running: and how to read it"),
  },
  // The approved enterprise controls plan's part "mcp-loopback-ports", applied only under an administrator's
  // restrictLoopbackMcp: an MCP address on this computer names a port from 1024 to 65535.
  "src/core/integrations/providers/mcp/guardedFetch.ts": {
    MCP_LOOPBACK_PORT_MIN: {
      rests: "consent",
      way: "the address is refused in words naming 1024 to 65535; serve it on a higher port, or the administrator lifts restrictLoopbackMcp",
    },
    MCP_LOOPBACK_PORT_MAX: physical("no port is higher; the refusal names 1024 to 65535"),
  },
  "src/core/integrations/providers/mcp/store.ts": {
    SCOPE_MAX: outside(
      "an older build rejects a sign-ins file holding a longer scope; a longer granted scope is left out of the saved record, and the sign-in is kept and works",
    ),
  },
  "src/core/integrations/insideJob.ts": {
    JOB_REASON_MAX: physical("a yes with a longer reason is never screened against, so its call raises the ordinary card"),
  },
  "src/core/integrations/outsideDataFiles.ts": {
    KEPT_WRITES_MAX_BYTES: physical(
      "a due file past it is read and replaced again when the pass writes it, as it was before the pass kept any",
    ),
  },
  "src/core/integrations/readerReach.ts": {
    READER_INTEGRATION_ANSWER_MAX: outside(
      "not served, in words naming the length and asking for fewer items, one item or a narrower query",
    ),
  },
  "src/core/integrations/store.ts": {
    OLDER_BUILD_OFF_MAX: outside("an older build reads the first ones; the whole list is in actions-off.json"),
  },
  "src/core/jobs/jobManager.ts": {
    SYNC_CAP_MS: record("the command goes on as a background job; its exit wakes the owner"),
    OUTPUT_CAP: physical("tail kept; the rest spills to a file the output names"),
  },
  "src/core/kiro/kiroAccountBackend.ts": {
    LOGIN_TIME_LIMIT_MS: physical(
      "a sign-in nobody finished in ten minutes is stopped and says it did not finish; Sign in starts a new one",
    ),
    RENEW_TIME_LIMIT_MS: physical(
      "a stalled kiro-cli whoami is stopped and the renewal reads as failed; the account's credits are read again on the next tick",
    ),
  },
  "src/core/knowledge/access.ts": {
    KNOWLEDGE_LIMITS: physical("pages carry a cursor; a write past 16 KB is refused: split it"),
  },
  "src/core/knowledge/sources.ts": {
    SOURCE_TEXT_MAX_BYTES: physical("refused in words naming 32 KB; cite fewer lines"),
    SOURCE_FILE_MAX_BYTES: physical("refused in words naming 2 MB; a larger file cannot be cited"),
  },
  "src/core/models/piAccountLists.ts": {
    ACCOUNT_LIST_LIMIT_BYTES: physical("the read fails and is logged; the shipped catalog serves the account"),
  },
  "src/core/models/servedModels.ts": {
    CATALOG_READ_CEILING_MS: physical("the read fails as timeout and is logged; the shipped catalog serves"),
  },
  "src/core/notifications.ts": {
    NOTICE_BODY_LIMIT: outside("cut at a whole word with an ellipsis; the whole card stays in the app"),
  },
  "src/core/phonePush.ts": {
    APPLE_PAYLOAD_LIMIT: outside(
      "a withdrawal names the pushes that fit, still-to-go ones first and the rest in the next; when Infinitary opens, the phone removes notifications for cards no longer on the stage or already seen; the widget's facts keep their counts and name the rows that fit, and the app's own record names the rest once it opens",
    ),
  },
  "src/core/observe/liveBuffer.ts": {
    LIVE_TEXT_MAX: physical("keeps the newest text; the session file has the turn once it ends"),
    LIVE_TOOLS_MAX: physical("keeps the newest 200 tools; the session file has the turn once it ends"),
  },
  "src/core/observe/transcript.ts": {
    TOOL_TEXT_LIMIT: physical("clipped with the omitted count; the session file keeps it whole"),
  },
  "src/core/orchestrator/changePresentations.ts": {
    GITHUB_STORY_BODY_LIMIT: outside("refused in words naming the limit; shorten the story or its text"),
  },
  "src/core/orchestrator/firstmateContext.ts": {
    RESOLVED_CONTEXT_LIMIT: record("the rest are counted; each task's record holds them (tasks by key)"),
    THREAD_CONTEXT_LIMIT: physical("older threads drop out uncounted; each card's thread stays on record"),
    CARD_EXCERPT_LIMIT: physical("clipped with an ellipsis; the card itself keeps the whole body"),
  },
  "src/core/orchestrator/githubGateway.ts": {
    READER_ANSWER_MAX: outside(
      "read again at the largest page that fits; refused in words naming per_page, one item or a narrower path",
    ),
  },
  "src/core/orchestrator/scheduleTimes.ts": {
    MISSED_COUNT_CAP: physical("none in practice: a longer gap reads as 10,000 missed"),
  },
  "src/core/orchestrator/seat.ts": {
    FIRSTMATE_MAX_OUTPUT_TOKENS: record("the turn fails in words naming the 8192-token limit"),
    FIRSTMATE_MAX_MODEL_TURNS: physical("the turn ends saying it stopped after 40 model requests"),
    CLASSIFIER_MAX_OUTPUT_TOKENS: physical("a cut-short answer is still read for its option word"),
  },
  // INF-6664's approved plan set 12 rows; the captain's review choice puts rows marked new first, then oldest first.
  "src/core/orchestrator/standingWork.ts": {
    STANDING_ROW_CAP: {
      rests: "consent",
      way: "the rest are counted as more; each task's record holds them (tasks by key); raise the number in a change that says why",
    },
  },
  "src/core/orchestrator/workflowEvidence.ts": {
    SHORT_READ_MAX_CHARS: physical("jobs past it are left out; the answer counts how many"),
  },
  "src/core/overflow.ts": {
    MESSAGE_EXCERPT_LIMIT: physical("spilled whole to a file; the excerpt carries a pointer to it"),
  },
  "src/core/panels/panelLog.ts": {
    PANEL_LOG_MAX_BYTES: physical(
      "the file moves aside to panels.old.log, replacing the one before; its lines are read there",
    ),
  },
  "src/core/panels/panelProtocol.ts": {
    PANEL_MESSAGE_MAX_BYTES: physical("refused in words naming the bound; the panel sends less"),
  },
  "src/core/personal/panelGraph.ts": {
    PANEL_FILE_CAP: physical("mount refused in words that do not name the bound"),
    PANEL_BYTES_CAP: physical("mount refused in words that do not name the bound"),
  },
  // The captain approved the plan that proposed 2 GB a panel (outside issue #623's plan, part 2).
  "src/core/personal/panelKeptFiles.ts": {
    PANEL_KEPT_FILES_MAX_BYTES: {
      rests: "consent",
      way: "the panel's oldest kept files go first, as context.files.keep's own words say; nothing is refused",
    },
    PANEL_KEPT_FILE_MAX_BYTES: physical(
      "matches HANDOVER_FILE_BYTES (1 GB); the keep is refused in words naming 1 GB, and the panel shows a smaller file",
    ),
    NAME_MAX: physical(
      "a card file's name holds at most 255 characters, as the Downloads a saved copy lands in do; refused in words naming the bound",
    ),
  },
  "src/core/personal/sequencesSkill.ts": {
    SEQUENCES_MAX_BYTES: physical("the built-in text serves; a feed line says the file is over 16 KB"),
  },
  "src/core/pi/cardBodyFile.ts": {
    MAX_CARD_BODY_LENGTH: physical("refused in words naming 64KB; emit a smaller card"),
    MAX_FILE_BYTES: physical("refused in words naming 64KB; emit a smaller card"),
  },
  "src/core/pi/validationEvidence.ts": {
    MAX_VALIDATION_TEXT_BYTES: physical(
      "refused in words naming the measured byte count and 1 MB limit; keep smaller excerpts or fewer text files",
    ),
  },
  "src/core/pi/cardImages.ts": {
    MAX_PICTURE_BYTES: physical("refused in words naming 8MB; show a smaller picture"),
    MAX_DEMO_BYTES: physical("refused in words naming 16MB; shorten it or lower its quality"),
    MAX_SOUND_CLIP_BYTES: physical("refused in words naming 16MB; shorten it or lower its bitrate"),
    MAX_CARD_PICTURE_BYTES: physical("refused in words naming 64MB; show fewer or smaller ones"),
    MAX_TYPEFACE_BYTES: physical("refused in words naming 8MB; name a smaller subset of the font"),
    MAX_DATA_FILE_BYTES: physical("refused in words naming 8MB; leave out what the card does not draw"),
  },
  "src/core/pi/cardLint.ts": {
    DECISION_ACTIONS_MIN: record("refused in words naming the count; add the other choice or send a note"),
    DECISION_ACTIONS_MAX: record("refused in words naming the count; keep the 2 or 3 that matter"),
    MIN_RENDERED_TYPE: record("refused in words; draw at most 750 units or use larger type"),
  },
  "src/core/pi/cardWidth.ts": {
    NARROW_COPY_LIMIT: record("none needed: it only picks width; a wide/full hint or setting widens"),
  },
  "src/core/pi/customApiCertificates.ts": {
    MAX_PEM_BYTES: physical("refused with a generic certificate sentence that names no bound"),
  },
  "src/core/pi/customApiFile.ts": {
    MAX_MODELS: record("the entry is shown as not read, as a malformed one is; a connection holds 100 models, as the form allows"),
  },
  "src/core/pi/customApiFileSource.ts": {
    MAX_FILE_BYTES: physical("the row says the file cannot be read and the last good reading stands; split or trim the file"),
  },
  "src/core/pi/customApiTransport.ts": {
    MAX_BYTES: physical("a big request is refused as overflow so Pi compacts; big replies fail"),
    LIST_LIMITS: physical("fails in words (too slow, too large); models can be typed by hand"),
    CUSTOM_API_CHECK_LIMITS: physical("the check fails in words; Save paused without checking saves anyway"),
    CUSTOM_API_TURN_LIMITS: physical("the turn fails in words: stalled, timeout or oversized; no auto retry"),
  },
  "src/core/pi/ollamaProfile.ts": {
    OLLAMA_MIN_CONTEXT: physical("refused in words; choose a model with a larger context window"),
  },
  "src/core/pi/personalizeTool.ts": {
    SURFACES_CONTEXT_LIMIT: physical("the rest are a count; an unknown id is refused with every id"),
  },
  "src/core/placed/computerChoice.ts": {
    DIRECTIONS_BUDGET_CHARS: outside("whole directions past it are left out and counted on the question"),
  },
  "src/core/placed/loadLine.ts": {
    JOURNAL_MAX_BYTES: physical(
      "the oldest lines drop so the file on disk stays small; the newest half is kept",
    ),
  },
  "src/core/placed/loadEnded.ts": {
    ENDED_KEPT_MAX: physical(
      "the oldest unkept runs drop so the saved file stays small while no home answers; their stretch reads Nothing recorded",
    ),
  },
  "src/core/placed/placedCopies.ts": {
    HAVE_MAX: physical("extra haves drop; the bundle then carries more history"),
  },
  "src/core/plugins/pluginSource.ts": {
    PLUGIN_FILE_CAP: physical("install refused in words naming both caps; ship a smaller panel"),
    PLUGIN_BYTES_CAP: physical("install refused in words naming both caps; ship a smaller panel"),
  },
  "src/core/program/programRunner.ts": {
    PROGRAM_PARTS_CAP: physical("a call past it waits until one of the program's open parts closes"),
  },
  "src/core/prompts/cardContract.ts": {
    CLAUDE_TOOL_DESCRIPTION_CAP: outside("none needed: the client's own cap; tests keep descriptions under it"),
  },
  "src/core/quota/grpcWeb.ts": {
    MAX_FIELD_NUMBER: outside("none needed: the format's own bound; a bad message reads as protocol"),
  },
  // The approved hub allowance plan's bounds on an allowance reader's run (docs/quota.md, "An allowance reader").
  "src/shared/allowanceReader.ts": {
    ALLOWANCE_READER_TIME_LIMIT_MS: record(
      "the run's process group is stopped and the row says the reader ran longer than a minute, keeping its last reading with its age; the person's command answers sooner",
    ),
    ALLOWANCE_READER_OUTPUT_LIMIT: record(
      "the run is stopped and the row says the reader printed something other than a reading; the command prints one reading",
    ),
    ALLOWANCE_READER_COMMAND_MAX: physical(
      "Settings' field takes no more and the order refuses it; a longer command goes in a script the command names",
    ),
  },
  // What one reader's reading may carry onto an account's row.
  "src/core/quota/allowanceReader.ts": {
    MAX_WINDOWS: physical("more windows than a row has room for is no reading, and the row says so; the hub prints the ones it bounds"),
    MAX_ID: physical("a longer id is no reading, and the row says so; the hub prints a short id"),
    MAX_LABEL: physical("a longer label or plan is no reading, and the row says so; the hub prints a short one"),
  },
  "src/core/quota/fetchQuota.ts": {
    // INF-8652's approved plan: a Retry-After past 24 hours waits 24 hours, so a bad value cannot hold an account for days.
    CLAUDE_RATE_LIMIT_MAX_MS: {
      rests: "consent",
      way: "the account is asked again after a day; a person's Refresh asks at once",
    },
  },
  "src/core/quota/http.ts": {
    BODY_LIMIT_BYTES: physical("refused unread as oversized; the meter reads unavailable, reason named"),
  },
  "src/core/releaseNotes/catalog.ts": {
    MAX_HERO_WIDTH: physical("the release check lists it naming the cap; scale the picture down"),
    MAX_HERO_BYTES: physical("the release check lists it naming the cap; compress the picture"),
    MAX_HIGHLIGHTS: record("a stable takes exactly three picks; the captain chooses them"),
  },
  "src/core/routing/decisionKindClassifier.ts": {
    LIMITS: physical("clipped with ... for the classifier; the whole text stays on the task"),
  },
  "src/core/session/answerFiles.ts": {
    ANSWER_WHOLE_MAX_CHARACTERS: outside(
      "saved whole in the task's temporary folder; the crewmate reads the file it names",
    ),
  },
  "src/core/session/personalSet.ts": {
    PERSONAL_SET_BUDGET_BYTES: physical(
      "the set travels in one frame; a skill past it stays out whole and the home's log names it",
    ),
  },
  "src/core/sharing/sharingService.ts": {
    DIAGNOSTICS_PENDING_CAP: physical("none yet: a new event past it is silently dropped"),
    CONTRIBUTION_PREVIEW_LIMIT: physical("the viewer shows 20 in full and counts the rest"),
  },
  "src/core/storage/inboxStore.ts": {
    INBOX_BACKOFF_CEILING_MS: record("retried every 15 minutes, forever, until the provider answers"),
    // The captain's "after the third identical failure" (INF-3714, direction A).
    STUCK_REFUSAL_LIMIT: {
      rests: "consent",
      way: "the lane stops retrying and the first mate is told once: a steer, a fresh conversation or another model goes on",
    },
    // INF-9988 part 6: "a lane whose turn was running at two unexpected ends in a row" is held.
    CRASH_HOLD_LIMIT: {
      rests: "consent",
      way: "the lane stops replaying its turn and the first mate is told once: a steer, a fresh conversation or another model goes on",
    },
  },
  "src/core/storage/scheduleStore.ts": {
    RUN_RETENTION_CAP: physical("the oldest settled runs are deleted for good"),
  },
  // A project file's schedule takes the app's own repeating floor (`MIN_INTERVAL_MINUTES`, docs/project-files.md).
  "src/shared/projectFiles.ts": {
    FLOOR_MINUTES: record("the rule file is a fault naming the floor; its rule keeps its last applied version"),
  },
  "src/shared/refusalList.ts": {
    REFUSAL_LIST_CAP: physical(
      "long refusal lists print the total count, the first 10 names and the read that lists the rest",
    ),
  },
  // Batch project-setup card (INF-9424 part 1, docs/fleet.md): 2 is the smallest batch (1 uses the single card),
  // and 24 keeps per-row settings (up to 5 fields per row + include group = 121) inside CARD_MAX_ANSWERS (256).
  "src/shared/projectSetup.ts": {
    PROJECT_SETUP_BATCH_MIN: record(
      "a single project uses the single-project form (kind clone, init or adopt); pass at least 2 projects for a batch",
    ),
    PROJECT_SETUP_BATCH_MAX: physical(
      "the batch proposal is refused by schema validation; split larger sets across multiple project-setup batch calls",
    ),
  },
  "src/shared/ambientOwn.ts": {
    OWN_STYLE_NOTES_MAX: physical(
      "the style is refused in words naming its count and the bound; the first mate writes fewer or sparser parts and saves again",
    ),
    OWN_STYLE_CHARS_MAX: physical(
      "the style is refused in words naming the length; the first mate says it in fewer parts and saves again",
    ),
  },
  "src/shared/automation.ts": {
    // The captain's choice on INF-4208: "About 8,000 characters, around 1,200 words".
    RULE_NOTES_MAX_CHARS: {
      rests: "consent",
      way: "a longer page is refused in words naming both sizes; the crewmate or the captain removes lines and saves again",
    },
  },
  "src/core/tasks/crewActions.ts": {
    ACTION_TEXT_MAX: physical("clipped with an ellipsis; the session file keeps the whole call"),
    FOLLOWED_MAX: physical("the least recently read file is let go and read again from the start"),
  },
  "src/core/tasks/crewTranscript.ts": {
    FOLLOWED_MAX: physical("the least recently read is let go and rebuilt at its next read"),
    LIVE_TEXT_MAX: physical("keeps the newest text; the session has it all after the next call"),
  },
  "src/core/tasks/crewTurnSpans.ts": {
    SPANS_KEPT_MAX: physical("the least recently read file's turns are let go and worked out again at its next read"),
  },
  "src/core/tasks/taskProtocol.ts": {
    SEARCH_LIMIT: physical("older matches drop out unnamed; type more words to narrow"),
  },
  "src/core/tasks/taskTimeline.ts": {
    WORDS_TASKS_MAX: physical("the least recently read task's card words are let go and read again at its next read"),
  },
  "src/core/tasks/taskGraph.ts": {
    MAX_HIERARCHY_WALK: physical("none yet: the ancestor walk stops silently at 64"),
  },
  "src/core/tasks/taskQuery.ts": {
    TASK_QUERY_DEFAULT_LIMIT: physical("the answer says N of total; pass a larger limit, up to 100"),
    TASK_QUERY_MAX_LIMIT: physical("the answer says N of total; narrow by project, status, text, parent"),
  },
  "src/core/tasks/timelineCompaction.ts": {
    TIMELINE_CAP: physical("the oldest fold into one counted head; their words are gone"),
  },
  "src/core/usageReport/sessionWords.ts": {
    WORDS_TEXT_MAX: physical(
      "the part keeps its first and last 4,000 characters or so with a mark between; the task's session records keep it whole",
    ),
    WORDS_ARGUMENTS_MAX: physical("the call's arguments go as their cut JSON text; the session records keep them whole"),
    CURSORS_MAX: physical("the least recently read file is let go and read back from its end at its next turn"),
  },
  // The captain's approved plan for the organization's collector (org-telemetry):
  // kept batches up to 7 days or 100 MB, an error's message cut at 1,000 characters.
  "src/core/usageReport/managedSpool.ts": {
    SPOOL_MAX_AGE_MS: {
      rests: "consent",
      way: "the oldest batches are dropped and the collector gets their count once a send gets through; raise the number in a change that says why",
    },
    SPOOL_MAX_BYTES: {
      rests: "consent",
      way: "the oldest batches are dropped and the collector gets their count once a send gets through; raise the number in a change that says why",
    },
  },
  "src/core/usageReport/orgTelemetry.ts": {
    ERROR_MESSAGE_MAX: {
      rests: "consent",
      way: "the message goes cut; the task's record and the app's log keep the whole error",
    },
  },
  // The approved plan's audit stream part (audit-browser-integrations): an
  // integration call's input cut at 2,000 characters, as the usage report cuts
  // a call's arguments; an address and a file name each kept to a bound the
  // work request's schema holds. Its shell command part (audit-shell-commands)
  // cuts a command's text the same way, and an event keeps the command to the
  // address's bound.
  "src/core/usageReport/auditFormats.ts": {
    AUDIT_INPUT_MAX: {
      rests: "consent",
      way: "the input goes as its first 2,000 characters of JSON; the call itself runs with the whole input",
    },
    AUDIT_COMMAND_LEAVES_MAX: {
      rests: "consent",
      way: "the command goes as its first 2,000 characters, keys hidden; the command itself runs whole",
    },
  },
  "src/shared/auditEvents.ts": {
    AUDIT_URL_MAX: physical("the address goes cut; the page itself is unchanged"),
    AUDIT_FILE_MAX: physical("the file name goes cut; the saved file keeps its own name"),
    AUDIT_COMMAND_MAX: physical("the command goes cut; the command itself runs whole"),
  },
  "src/core/usageReport/usageReportFormats.ts": {
    WORDS_ATTRIBUTE_MAX: physical(
      "the prompts keep their first messages and the replies their last; the session records keep every message",
    ),
  },
  "src/core/videoFormat.ts": {
    MAX_DEMO_LONG_SIDE: physical("refused in words naming 1920 by 1080; scale it down"),
    MAX_DEMO_SHORT_SIDE: physical("refused in words naming 1920 by 1080; scale it down"),
  },
  "src/core/workspace/projectLocator.ts": {
    MAX_RESULTS: physical("the rest drop unnamed; a fuller name narrows the search"),
  },
  "src/core/workspace/taskBranches.ts": {
    // The captain's approved branch-naming plan chose 48 for a title's slug.
    SLUG_MAX: {
      rests: "consent",
      way: "the slug is cut at a hyphen; the first mate writes the task's branch name instead",
    },
  },
  "src/core/workspace/worktreePool.ts": {
    MAX_IDLE_AGE_MS: physical("the idle slot is retired; the next task builds a fresh copy"),
  },
  "src/main/frames/fileViews.ts": {
    MAX_VIEWS: physical(
      "the oldest open view is forgotten; the window shows one viewer at a time, and View opens a file again",
    ),
  },
  "src/shared/viewableFiles.ts": {
    PDF_VIEW_MAX_BYTES: physical(
      "PDF.js holds the whole document in the viewer frame's process: a larger PDF's row offers Save alone, and the computer's own viewer opens the saved copy",
    ),
  },
  "src/main/frames/frameMounts.ts": {
    FRAME_MOUNT_CAP: physical("refused in words naming the cap: unmount one first"),
    CARD_MOUNT_CAP: physical("refused in words naming the cap: unmount one first"),
    PANEL_MOUNT_CAP: physical("refused in words naming the cap: unmount one first"),
  },
  "src/main/host/claudeKeychainTool.ts": {
    MAX_OUTPUT: physical("the read counts as incomplete or untrusted; the next refresh retries"),
  },
  "src/main/host/linuxSecretCustody.ts": {
    KEYRING_PROMPT_LIMIT_MS: physical("Unlock cancels the store's prompt and stops waiting on it, and the card offers Set up keyring again, whose next press opens a fresh prompt"),
  },
  "src/main/host/panelCapture.ts": {
    CAPTURE_STABLE_MAX_POLLS: physical("photographs the last measured box anyway"),
  },
  "src/main/host/chrome/chromeEngine.ts": {
    MIN_CHROME_MAJOR: outside("an older Chrome opens the task browser in the built-in engine, logged as too-old"),
    MIN_MAC_CHROME_MAJOR: outside(
      "an older Chrome or Edge on a Mac opens the task browser in the next installed browser or the built-in engine, logged as too-old",
    ),
  },
  "src/main/host/pageProtocol.ts": {
    FULL_PAGE_MAX_HEIGHT: physical("cut at 8,000 px without saying so; scroll and photograph the rest"),
  },
  "src/main/keyboard.ts": {
    WITNESSES_MAX: physical("the oldest key's witness drops; its late offer runs nothing, as typed text"),
    SENDS_MAX: physical(
      "the oldest send key's witness drops; its late offer sends nothing, and the next press sends",
    ),
  },
  "src/shared/attachments.ts": {
    ATTACHMENT_MAX_BYTES: physical("a notice says it is too big; nothing attaches, not even its path"),
    REFERENCED_FILE_MAX_BYTES: physical(
      "matches HANDOVER_FILE_BYTES (1 GB); files over 1 GB are refused in a notice beside the field",
    ),
    CHOSEN_FILES_MAX: physical("files past twenty are silently not read; choose them again"),
  },
  "src/shared/linkify.ts": {
    FRAME_LINK_HREF_MAX: physical(
      "2,048 characters, the longest address browsers keep, bounds a frame's link message; a card body keeps a longer address as words to select and copy",
    ),
    OPEN_EXTERNAL_HREF_MAX: physical(
      "bounds the open-external request a window may send; a thread keeps a longer address as words to select and copy",
    ),
  },
  "src/shared/cardNotes.ts": {
    NOTE_LINE_POINTS_MAX: physical("a longer line is thinned evenly as it is drawn; its start and end are kept"),
    NOTE_PLACE_LINES_MAX: physical("refused as an invalid note; the window writes one line to a note"),
  },
  "src/shared/cardNoteWhere.ts": {
    NOTE_WHERE_PHRASE_MAX: record(
      "the approved plan bounds each place phrase near 120 characters; a longer one is cut with an ellipsis, around the picked words for a line",
    ),
    EXCERPT_MAX: physical(
      "the frame keeps only a pick's first 240 characters as its excerpt, so only those are compared",
    ),
  },
  "src/shared/cardAnswers.ts": {
    CARD_MAX_ANSWERS: physical("none yet: the reading is dropped; a click sends an older one or none"),
    CARD_MAX_ANSWER_VALUES: physical("none yet: the reading is dropped; a click sends an older one or none"),
    CARD_ANSWER_NAME_MAX: physical("none yet: the reading is dropped; a click sends an older one or none"),
    CARD_ANSWER_TEXT_MAX: physical("none yet: the reading is dropped; a click sends an older one or none"),
    CARD_ANSWERS_MAX_BYTES: physical("click refused: shorten the answers and try again; picks stay"),
    ANYTHING_ELSE_MAX_CHARS: record("the box stops at 4,000 with a count from 80 percent"),
    CARD_QUESTION_LABEL_MAX: physical("clipped; the definition records the gap label-truncated"),
    CARD_QUESTIONS_MAX_BYTES: physical("definitions not sent, gap too-large; the answers still go"),
  },
  "src/shared/cards.ts": {
    CARD_CHANGE_MARKS_MAX: physical("past it new parts are counted in the line, not drawn as bars"),
    REVISION_TARGETS_MAX: physical("past it the revision offers one Whole card target"),
    TURN_IMAGES_MAX: physical(
      "the first 4 ride with the words; a crewmate gets the rest in its hand-over folder, named by path, and the first mate a line saying how many more came",
    ),
    TURN_IMAGE_MAX_BYTES: physical("refused out loud naming 5 MB; the picture is not added"),
    CARD_OBSERVATION_NOTE_MAX: physical("clipped in the observation; the card's resolution keeps the reason"),
  },
  "src/shared/pictureSets.ts": {
    MESSAGE_PICTURES_MAX_BYTES: physical(
      "pictures that do not fit are refused out loud naming 25 MB and not added; those held stay",
    ),
    MESSAGE_FILES_MAX_BYTES: physical(
      "attached files that do not fit are refused out loud naming 25 MB and not added; those held stay",
    ),
  },
  "src/shared/composer.ts": {
    PASTE_FILE_MAX_BYTES: physical("refused in a notice beside the field; held files stay"),
  },
  "src/shared/connection.ts": {
    // Every build from before the second list refuses a hello or welcome listing more (docs/contract.md, "Two lists of names").
    CHANGES_LIMIT: outside(
      "an older build reads only these 256; every name added since goes in laterChanges, which has no count",
    ),
    PAIR_BODY_MAX_BYTES: physical("answered 413; the app's own pairing body never comes close"),
    CONNECTION_MAX_FRAME_BYTES: physical(
      "the home refuses a longer order in words naming its size; a lane delivery goes in parts",
    ),
  },
  "src/shared/conversation.ts": {
    // One page's rounds, each read with its card and answer, in one message to the window.
    CONVERSATION_PAGE_MAX: physical("refused by the channel; read the next page from the last round"),
  },
  "src/shared/costLimit.ts": {
    // The captain chose $50 on INF-3112's plan, drawn from their own ledger.
    COST_LIMIT_DEFAULT_USD: {
      rests: "consent",
      way: "the task asks on its card; the captain allows more, lifts it, or changes it in Settings",
    },
    DEFAULT_COST_LIMIT: {
      rests: "consent",
      way: "the task asks on its card; the captain allows more, lifts it, or changes it in Settings",
    },
  },
  "src/shared/feedback.ts": {
    FEEDBACK_LINK_MAX: outside(
      "GitHub refuses longer addresses; the earliest steps go first, then the words are cut with a line saying so",
    ),
    GITHUB_ISSUE_TITLE_MAX: outside("GitHub's issue title limit; refused in words: shorten the title"),
    GITHUB_ISSUE_BODY_MAX: outside(
      "GitHub's issue body limit; the earliest steps go first, then refused in words: shorten it",
    ),
  },
  "src/shared/crewTranscript.ts": {
    CREW_RESULT_TEXT_MAX: physical("clipped; the fold names how many characters were cut"),
    CREW_TEXT_MAX: physical("clipped with an ellipsis; the session file keeps the whole text"),
    CREW_CALL_TEXT_MAX: physical("clipped with an ellipsis; the session file keeps the whole call"),
    CREW_TRANSCRIPT_LINES_MAX: physical("earlier lines are counted, not sent; the tab names how many"),
    CREW_DIFF_LINES_MAX: physical("the rest are counted; the line names how many more"),
  },
  "src/shared/customApi.ts": {
    CUSTOM_API_REASON_MAX: physical("a longer refusal reason is cut and marked beside Save; the provider's console has the rest"),
  },
  // INF-8364's approved plan names the minute.
  "src/shared/customCheckPool.ts": {
    CUSTOM_RATE_LIMIT_WAIT_MAX_MS: {
      rests: "consent",
      way: "the model is tried once more after a minute; a second refusal shows beside its row and Save can run again later",
    },
  },
  "src/core/homeMove/reach.ts": {
    OFFERED_MAX: outside(
      "as many as a link carries, since installed readers refuse more; the computer's own last addresses drop first and every Tailscale one stays",
    ),
  },
  "src/shared/devices.ts": {
    PAIRING_LINK_ALSO_MAX: outside("installed readers refuse more; a link carries the first, the welcome all"),
  },
  "src/shared/homeAddresses.ts": {
    // The approved plan's "at most two added addresses" (INF-10489, part reach-another-address).
    ADDED_ADDRESSES_MAX: record(
      "a third address a window gives pushes out the oldest; Remove in Settings → Devices frees one",
    ),
  },
  // A window older or newer than its home checks each Ready list line and move step against this schema.
  "src/shared/homeMove.ts": {
    HOME_MOVE_TEXT_MAX: record(
      "the home cuts a longer line to it with an ellipsis (`homeMoveText`), the firewall's command before the addresses so a cut loses addresses",
    ),
    // An older or newer destination checks `inf:home:programs` against this schema (`home-move-programs`).
    HOME_PROGRAMS_MAX: record(
      "the Ready list asks about the first local servers only and names no missing program for the rest; each still shows in Settings, Integrations",
    ),
  },
  "src/shared/emotes.ts": {
    EMOTE_WORDS_MAX: record("refused in words naming 40; nothing shows; resend fewer words"),
  },
  "src/shared/feed.ts": {
    FEED_REPORT_LIMIT: physical("clipped; the whole report stays on the task's record"),
  },
  "src/shared/integrations.ts": {
    INTEGRATION_NAME_MAX: physical(
      "Settings' MCP form names the field and holds Connect; a caller's request is refused naming the field and 64",
    ),
    MCP_RUNS_MAX: physical(
      "Settings' MCP form names the field and holds Connect; a caller's request is refused naming the field and 2048",
    ),
    PLACE_TEXT_MAX: physical(
      "Always allow here keeps nothing and says so; Only this time or Allow for this task still runs the call",
    ),
  },
  "src/shared/ipc.ts": {
    VIEW_FLOOR: record(
      "a view below it reads only and is told which side to update; only a major whose file says views break moves it",
    ),
  },
  "src/shared/keyboard.ts": {
    PANEL_COMMAND_ID_MAX: record("the panel's manifest is refused in words; shorten the command's id"),
  },
  "src/shared/keymap.ts": {
    MAX_PANEL_COMMANDS: physical("none yet: the whole list is refused silently; no panel key installs"),
  },
  "src/shared/knowledge.ts": {
    KNOWLEDGE_GRAPH_LIMITS: physical("shown beside total; focus or Find narrows the graph"),
    QUERY_MAX: physical("none yet: a longer Find is refused at the IPC check, unnamed"),
    KNOWLEDGE_REFS_MAX: physical("ids past 32 stay plain text, unlinked"),
  },
  "src/shared/mergeReview.ts": {
    MERGE_REVIEW_CAP: physical("the oldest drops; a card naming it is refused; prepare it again"),
  },
  "src/shared/personal/manifest.ts": {
    MIN_BACKGROUND_INTERVAL_MS: physical("clamped up to 60 s; the panel's snapshot shows the clamped cadence"),
    PERSONAL_STORE_MAX_BYTES: physical("the write throws naming the cap; delete something first"),
    PERSONAL_STORE_VALUE_MAX_BYTES: physical("the write throws naming the bound; nothing changes"),
    PERSONAL_STORE_KEY_MAX_LENGTH: physical("the write throws naming the bound; nothing changes"),
    PERSONAL_REFUSED_MAX: physical("the panels past it are named in the panel log alone"),
    PANEL_FAILING_ANSWER_MAX: physical("cut short with an ellipsis; the rest of the answer is not kept"),
  },
  "src/shared/personal/mounts.ts": {
    PANEL_MOUNT_WHY_MAX: physical("clipped with an ellipsis at the window; the rest is not sent"),
    PANEL_MOUNTS_MAX: physical("refused runbook panels past it are left out of the answer; the snapshot still lists them"),
  },
  // The phone's widget record holds no more (`PhoneGlance.cardLimit` and `taskLimit`, INF-7404's approved plan).
  "src/shared/phonePush.ts": {
    GLANCE_CARD_LIMIT: record("the push's open count says how many more wait; the widget says +N more and the app shows them all"),
    GLANCE_TASK_LIMIT: record("the push's working count says how many work; the app's Tasks shows them all"),
  },
  "src/shared/placement.ts": {
    RESOLVED_TOOL_LIMIT: record("none needed: no resolved set can exceed it"),
    FLOOR_REJECTIONS: record("the start is held until that level's reset, then placed again"),
  },
  "src/shared/quotaSignals.ts": {
    // INF-1714: the captain chose 10%, a policy value, not a measured safe limit.
    CREW_NEAR_FLOOR_PERCENT: {
      rests: "consent",
      way: "none needed: a near-floor allowance still serves, after every one above it",
    },
  },
  "src/shared/plugins/bridge.ts": {
    ACTION_VALUE_MAX_BYTES: physical("refused with value_too_large naming the bound; send less"),
    FRAME_MAX_SUBSCRIPTIONS: physical("refused naming the bound; unsubscribe one first"),
    FRAME_MAX_IN_FLIGHT: physical("refused naming the bound; wait for an answer and ask again"),
    FRAME_MAX_PICTURES: physical("none yet: the image message is dropped; the picture does not open"),
    FRAME_PICTURE_SRC_MAX: physical("none yet: the image message is dropped; the picture does not open"),
    FRAME_FIND_TEXT_MAX: physical("none yet: a page's words past the bound are not read, so a match there is not found"),
    FRAME_PICTURE_ALT_MAX: physical("none yet: the image message is dropped; the picture does not open"),
    FRAME_PICTURE_WHERE_MAX: physical("clipped by the bridge to fit the viewer's header; the card body keeps the whole header"),
    FRAME_EXPAND_STATE_MAX: physical("inf.expand returns false and posts nothing; the part opens its still picture"),
    FRAME_DEMO_SRC_MAX: record("none needed: every name the host serves fits; others are dropped"),
    FRAME_DEMO_CAPTION_MAX: physical("clipped for the player; the card body keeps the whole caption"),
    FRAME_LOG_SRC_MAX: record("none needed: every log name the host serves fits; others are dropped"),
    FRAME_LOG_NAME_MAX: physical("clipped by the bridge; the card body keeps the whole line"),
    FRAME_STORE_KEY_MAX: physical("refused as a malformed request (bad_request); the bound is unnamed"),
    FRAME_DATA_SRC_MAX: record("none needed: every data address the host mints fits; others are refused"),
  },
  "src/shared/plugins/frameDocument.ts": {
    FRAME_TEMPLATE_MAX_BYTES: physical(
      "every card is measured against it before it is shown and handed back to its author with each part's size (cardSizeRefusal); a card body over it still opens words only, its scripts off",
    ),
    FRAME_TITLE_MAX: physical("a longer card title is shortened with an ellipsis before the mount"),
  },
  "src/shared/plugins/manifest.ts": {
    STORAGE_KV_MAX_BYTES: physical("the manifest is refused with the issue; ask for less storage"),
  },
  "src/shared/plugins/panelCards.ts": {
    PANEL_HEADER_MAX: physical("manifest refused with the issue at header; the panel does not load"),
    PANEL_CARD_DATA_MAX_BYTES: physical("refused in words naming the bound; send smaller data"),
    PANEL_CARD_KEPT_MAX_BYTES: physical("refused in words naming the bound; keep less"),
  },
  "src/shared/releaseTracking.ts": {
    // The captain chose up to three asks, 30 or more days apart, on INF-6429.
    STAR_ASKS_MAX: {
      rests: "consent",
      way: "later notes leave the ask out; the project's page stays a link anyone can open",
    },
  },
  "src/shared/remoteLogin.ts": {
    REMOTE_LOGIN_TIME_LIMIT_MS: physical("stopped in words naming 30 minutes; nothing changed there, ask again"),
  },
  "src/shared/savedResets.ts": {
    CODEX_SAVED_RESET_FLOOR: outside(
      "the oldest Codex CLI whose app-server names each saved reset; an older one is refused in words that say to update Codex, or to use the reset on chatgpt.com",
    ),
  },
  "src/shared/signIns.ts": {
    SIGN_IN_ANSWER_MAX_CHARS: physical("none yet: the IPC refuses it and the window drops the error silently"),
    SERVED_MODELS_MAX: physical("past 2,000 the board's listed models go first, the rest drop"),
    ACCOUNT_LIST_ID_MAX: physical("a longer id is left out; the rest of the list still reads"),
    LIMIT_REFUSALS_MAX: physical("past 64 only the newest refusals are sent; the older accounts list with none"),
  },
  "src/shared/sql.ts": {
    SQL_LIMITS: physical("cut at a whole row, marked truncated; a narrower query reads more"),
  },
  "src/shared/sshConnection.ts": {
    SSH_MESSAGE_MAX_BYTES: physical("a longer line ends the SSH session; the app's own lines stay short"),
  },
  "src/shared/taskBrowser.ts": {
    TASK_BROWSER_PAGE_MIN: physical("the view's room is clamped up to it; the page lays out there"),
    TASK_BROWSER_PAGE_MAX: physical("the view's room is clamped down to it; the page lays out there"),
    TASK_BROWSER_PASTE_MAX: physical("a longer paste carries no words; the page pastes from its own clipboard"),
    TASK_BROWSER_PLACES_MAX: physical("later things are left out of the read; a mark there still names its box"),
  },
  "src/shared/taskKeys.ts": {
    TASK_KEYS_MAX: physical("later keys stay plain text, unlinked"),
  },
  "src/shared/taskPlan.ts": {
    PLAN_LINE_MAX: physical("the line folds its tail; the record lists every item"),
  },
  "src/shared/taskTitle.ts": {
    TASK_TITLE_MAX: physical("an author is refused naming 64 and its length; a host title ends on a whole word"),
    // The captain asked for "a short max-3-word desc of the task" and approved
    // INF-13224's plan, which sets the room at three words and 24 characters.
    SHORT_TITLE_MAX: {
      rests: "consent",
      way: "an author is refused naming the room and its length and says it shorter; a task with none reads its title's first three words",
    },
  },
  "src/shared/usage.ts": {
    USAGE_TASKS_MAX: physical("none yet: Show more stops at 5,000; older tasks are not listed"),
    COST_MIN_TASKS: {
      rests: "consent",
      way: "the captain's approved Cost per task plan; a thinner window reads too few tasks and its count, never 0",
    },
  },
  "src/shared/sessionOrders.ts": {
    // The count of pictures a computer that runs work takes in one prompt or steer, by its schema.
    SESSION_IMAGES_MAX: physical(
      "never met: one model request takes four pictures (`oneRequestOfRows`); the rest go in the next",
    ),
  },
  "src/shared/voice.ts": {
    VOICE_CLIP_MAX_SAMPLES: physical("never met: capture stops at 120 s; past it, refused as too long"),
  },
  "src/shared/work.ts": {
    PLACED_EVENTS_MAX_PER_REQUEST: physical("batched: the rest go in the next request"),
    PICTURE_DATA_MAX_CHARS: physical("none needed: the card tool refuses pictures over 8 MiB first"),
    RECORDING_PIECE_MAX_CHARS: physical("none needed: the sender cuts recordings into 1 MiB pieces"),
    RECORDING_MAX_BYTES: physical("the card tool refuses first, naming 16MB: shorten or lower quality"),
    SESSION_COPY_FROM_MAX: physical(
      "past it the home names staged skills only for sessions that computer still holds",
    ),
  },
  "src/shared/workCopyOrders.ts": {
    CHECKED_FILES_MAX_PER_ORDER: physical("batched: the rest go in the next order"),
  },
  "src/shared/workCopies.ts": {
    RENAMED_FROM_LIMIT: physical(
      "names past the 32 oldest are left out of the reading; the task's own branch, its first name, stays in it",
    ),
    UNPUSHED_LIMIT: physical(
      "commits past the newest 50 are left out of the reading; the tip and the count that holds Merge stay in it",
    ),
  },
  "src/shared/workUpdate.ts": {
    // The same bound as the update's own password field (`src/shared/remoteLogin.ts`).
    PACKAGE_ORDER_PASSWORD_MAX: physical(
      "the update's password field takes no longer one; a longer password is refused by the order's schema",
    ),
    // The captain picked 2 minutes, and cutting what still runs at it, for every update.
    UPDATE_SAVE_LIMIT_MS: record(
      "the update cuts what still runs and goes on; the carry-on row resumes each cut turn",
    ),
  },
  "src/shared/writeAsk.ts": {
    WRITE_ASK_CAP: physical(
      "answered asks drop first; a waiting one that drops is refused at once; ask again",
    ),
  },  // The word comparison's table grows with both sides' lengths multiplied, and its
  // 16-bit cells hold a common run of at most 65,535 pieces.
  "src/shared/wordingMarks.ts": {
    WORDING_MARKS_MAX_PIECES: physical(
      "both wordings show whole and unmarked side by side; the captain reads them as written",
    ),
  },
};

/** Each limit that rests on a number the app made up, by file, with its way out ("none yet" when it has none). */
export const BASELINE: Record<string, Record<string, string>> = {
  "src/core/accounts/credentialHealth.ts": {
    CREDENTIAL_RENEW_MAX_ATTEMPTS: "proactive renewal stops; a vendor rejection or a remedy still renews",
  },
  "src/core/forge/projects.ts": {
    MAX_LISTED: "first 8 shown, hidden matches uncounted; a fuller name narrows it",
  },
  "src/core/gifFormat.ts": {
    MAX_GIF_DEMO_SECONDS: "refused in words naming 10 seconds; trim it to the action",
    MAX_GIF_DEMO_FRAME_RATE: "refused in words naming the rate; re-encode at 10 or fewer",
    MAX_GIF_DEMO_FRAMES: "refused in words naming seconds and rate; trim or slow it",
    MIN_DELAY_CS: "refused in words naming the rate; re-encode at 10 or fewer",
  },
  "src/core/knowledge/access.ts": {
    MAX: "refused in words naming the field's bound; shorten it",
  },
  "src/core/orchestrator/mergeAuthorization.ts": {
    MAX_RETRY_MS: "re-read on the tick at least every 30 min; a new wait or head resets",
  },
  "src/core/orchestrator/reportPlausibility.ts": {
    MIN_REPORT_WORDS: "refused naming the bound; the crewmate stays steerable to report again",
  },
  "src/core/orchestrator/runWatch.ts": {
    RUN_WATCH_LIMIT: "refused in words; read it with read_workflow once a slot is free",
  },
  "src/core/pi/cardTool.ts": {
    STABLE_CARD_ID_MAX: "refused in words naming 64; choose a shorter kebab-case id",
  },
  "src/core/quota/fetchQuota.ts": {
    CLAUDE_RATE_LIMIT_BACKOFF_MS: "waited out (or a longer retry-after); the last reading serves",
  },
  "src/core/routing/accountRouter.ts": {
    FLAGSHIP_RESERVE_FLOOR_PERCENT: "none needed: only quoted in the reason; the flagship goes last anyway",
  },
  "src/core/storage/inboxStore.ts": {
    INBOX_ATTEMPT_MAX: "set aside; the first mate is told, with the guidance, to act on it",
    INBOX_PENDING_LIMIT: "batched: the rest stay due and go in the next delivery",
  },
  "src/core/storage/scheduleStore.ts": {
    MIN_INTERVAL_MINUTES: "refused in words naming 15 minutes; choose a longer interval",
  },
  "src/core/videoFormat.ts": {
    MAX_DEMO_SECONDS: "refused in words naming 30 seconds; trim it to the action",
    MAX_DEMO_FRAME_RATE: "refused in words naming 30; re-encode at 30 or fewer",
  },
  // INF-7063's plan: the card overlay's page has this long to send its unsent words before its panel, already out of sight, is destroyed.
  "src/main/cardOverlay.ts": {
    LEAVE_LIMIT_MS: "the panel is destroyed anyway; a draft not yet sent stays in the page's saved draft and goes from the window",
    // The captain's open-speed choice: load the page on a card's notification and drop it later.
    WARM_LIMIT_MS: "the hidden page is destroyed; the next key loads it again, about 400 ms slower",
  },
  // INF-7222's plan: the card overlay opens with the window's unsent message, waiting no longer than a key press should.
  "src/main/overlayDraft.ts": {
    LEND_LIMIT_MS: "the overlay's message box opens with kept words or empty, and the window keeps its own; what the overlay holds as it goes is kept for the next opening or an empty window",
  },
  // INF-8221's project files: the sizes a repository's own files may take before they reach a prompt or a row.
  "src/shared/projectFiles.ts": {
    PROJECT_FILE_MAX_BYTES: "the file is a fault named by its path; what it declares keeps its last applied version",
    KEY_MAX: "the rule file is a fault named by its path; a shorter file name passes",
  },
  "src/shared/accounts.ts": {
    ACCOUNT_LABEL_MAX: "the rename field stops typing at 64; IPC refuses a longer label",
  },
  // INF-8259's approved plan: a story's sections stay a few, and a declared one's data stays small
  // enough to save with the story.
  "src/shared/cardSections.ts": {
    CARD_SECTIONS_MAX: "story refused naming the bound; fold the rest into checked facts",
    SECTION_DATA_MAX: "story refused in words naming 20,000; give less data or split it",
  },
  "src/shared/cardAnswers.ts": {
    CARD_WRITTEN_MAX: "the field stops typing at 500 (maxlength); a reading is clipped",
    CARD_REPLY_MAX_CHARS: "refused naming the bound; say it shorter, or paste it as a file",
  },
  "src/shared/cards.ts": {
    LIVE_ATTACHMENT_LABEL_MAX: "card refused in words naming the bound; emit a shorter label",
    PROJECT_PAGE_PATH_MAX: "card refused with the path rule, which does not name the length",
    RISK_WHY_MAX: "card refused in words naming the bound; emit a shorter line",
    CONVERSE_TEXT_MAX_CHARS: "send refused in words: trim it, or paste the long part as a file",
  },
  "src/shared/composer.ts": {
    PASTE_FILES_MAX: "refused in a notice: up to 4 files; send, then add the rest",
  },
  "src/shared/customApi.ts": {
    CUSTOM_API_MAX_CERTIFICATES:
      "the file is refused with a sentence naming the bound; choose a file with fewer CAs",
    CUSTOM_API_MAX_HEADERS: "Add header hides at 20; Save refuses more, words name no count",
  },
  "src/shared/keymap.ts": {
    MAX_KEYS_PER_COMMAND: "the save is refused beside the row; remove a key first",
  },
  "src/shared/personal/contracts.ts": {
    PANEL_DRAFT_MAX: "point.draft throws naming the bound; nothing is drafted",
  },
  "src/shared/personal/manifest.ts": {
    PERSONAL_ID_MAX_LENGTH: "add refused in words naming 48; nothing renames the panel",
  },
  "src/shared/placement.ts": {
    PLACEMENT_FACT_MAX_AGE_MS: "an older reading counts as unknown; the computer is not chosen on it",
  },
  "src/shared/plugins/bridge.ts": {
    FRAME_DRAFT_MAX: "none yet: a longer draft press is dropped; the author is not told",
  },
  "src/shared/plugins/panelCards.ts": {
    PANEL_COMMANDS_MAX: "manifest refused with the issue at commands; panel does not load",
    PANEL_CARD_VIEWS_MAX: "compile or manifest refused in words naming the bound",
    PANEL_OPEN_CARDS_MAX: "refused naming the bound; close one with cards.close first",
    PANEL_COMMAND_WORDS_MAX: "manifest refused with the issue at words; panel does not load",
    PANEL_COMMAND_WORD_MAX: "manifest refused with the issue at words; panel does not load",
  },
  "src/shared/resources.ts": {
    RESOURCE_MAX_SAMPLE_MS: "reads as unknown (interrupted); a later read samples again",
    RESOURCE_MAX_AGE_MS: "a stale reading counts as unknown; the computer waits for a fresh one",
  },
  "src/shared/taskBrowser.ts": {
    TASK_BROWSER_PAGES_MAX: "refused and named; close a page, or open its address yourself",
    TASK_BROWSER_REQUEST_MAX: "the card is refused in words naming 200; resend it shorter",
  },
  "src/shared/wordingMarks.ts": {
    WORDING_MARKS_MIN_SHARED: "both wordings show whole and unmarked side by side; the captain reads them as written",
  },
};

export type NamedLimit = { path: string; line: number; name: string };

/** Every named limit `text` declares, in order; a `const` a comment quotes declares none. */
export function namedLimitsIn(path: string, text: string): NamedLimit[] {
  const limits: NamedLimit[] = [];
  for (const match of text.matchAll(/^[ \t]*(?:export[ \t]+)?const[ \t]+([A-Z][A-Z0-9_]*)[ \t]*[:=]/gm)) {
    const name = match[1] ?? "";
    if (!name.split("_").some((word) => LIMIT_WORDS.includes(word))) continue;
    limits.push({ path, line: text.slice(0, match.index).split("\n").length, name });
  }
  return limits;
}

export function readsFile(path: string): boolean {
  return (
    LIMIT_ROOTS.some((root) => path === root || path.startsWith(`${root}/`)) &&
    /\.tsx?$/.test(path) &&
    !/\.test\.tsx?$/.test(path)
  );
}

export function limitProblems(
  limits: readonly NamedLimit[],
  ledger: Record<string, Record<string, LimitEntry>>,
  baseline: Record<string, Record<string, string>>,
): string[] {
  const problems: string[] = [];
  const found = new Set(limits.map((limit) => `${limit.path} ${limit.name}`));
  const reported = new Set<string>();
  for (const limit of limits) {
    const key = `${limit.path} ${limit.name}`;
    if (reported.has(key)) continue;
    reported.add(key);
    const classified = ledger[limit.path]?.[limit.name];
    const made = baseline[limit.path]?.[limit.name];
    if (classified && made !== undefined)
      problems.push(
        `${limit.path}:${limit.line}: ${limit.name} is in both LIMITS and BASELINE; keep the one entry that says what it rests on`,
      );
    else if (!classified && made === undefined)
      problems.push(
        `${limit.path}:${limit.line}: ${limit.name} is a named limit the ledger does not hold; add it to LIMITS in scripts/limits.ts with what it rests on and its way out, or, if it rests on a number the app made up, give that judgment to the agent instead (docs/agents-reach.md)`,
      );
    else if (classified && !classified.way.trim())
      problems.push(`${limit.path}:${limit.line}: ${limit.name} names no way out; say what work does when it meets the limit`);
    else if (made !== undefined && !made.trim())
      problems.push(`${limit.path}:${limit.line}: ${limit.name} names no way out; say what passes it, or "none yet"`);
  }
  for (const [part, entries] of [
    ["LIMITS", ledger],
    ["BASELINE", baseline],
  ] as const)
    for (const [path, names] of Object.entries(entries))
      for (const name of Object.keys(names))
        if (!found.has(`${path} ${name}`))
          problems.push(
            `scripts/limits.ts: ${part} holds ${name} in ${path}, which the code no longer declares; remove the entry${part === "BASELINE" ? ", and the baseline shrinks" : ""}`,
          );
  return problems;
}

/** Every named limit at `root`, in its tracked files and in new ones git does not ignore. */
export function namedLimits(root: string): NamedLimit[] {
  const paths = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...LIMIT_ROOTS],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
    .split("\0")
    .filter(readsFile);
  return paths.flatMap((path) => {
    try {
      return namedLimitsIn(path, readFileSync(resolve(root, path), "utf8"));
    } catch {
      // A tracked file deleted in the working copy.
      return [];
    }
  });
}

function main(argv: string[]): number {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const limits = namedLimits(root);
  const restsOn = (limit: NamedLimit): string =>
    LIMITS[limit.path]?.[limit.name]?.rests ??
    (BASELINE[limit.path]?.[limit.name] !== undefined ? "made-up number" : "UNCLASSIFIED");
  if (argv.includes("--list")) {
    for (const limit of limits) {
      const way = LIMITS[limit.path]?.[limit.name]?.way ?? BASELINE[limit.path]?.[limit.name] ?? "";
      console.log(`${restsOn(limit)}\t${limit.name}\t${limit.path}:${limit.line}\t${way}`);
    }
    return 0;
  }
  if (argv.includes("--counts")) {
    const counts = new Map<string, number>();
    const seen = new Set<string>();
    for (const limit of limits) {
      const key = `${limit.path} ${limit.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      counts.set(restsOn(limit), (counts.get(restsOn(limit)) ?? 0) + 1);
    }
    for (const [rests, count] of [...counts].sort())
      console.log(`${String(count).padStart(6)}  ${rests}${rests === "made-up number" ? " (the baseline)" : ""}`);
    console.log(`${String(seen.size).padStart(6)}  every named limit`);
    return 0;
  }
  const problems = limitProblems(limits, LIMITS, BASELINE);
  for (const problem of problems) console.error(problem);
  if (problems.length) {
    console.error(`limits: ${problems.length} out of step with the ledger`);
    return 1;
  }
  const baseline = Object.values(BASELINE).reduce((sum, names) => sum + Object.keys(names).length, 0);
  console.log(`limits: ${new Set(limits.map((limit) => `${limit.path} ${limit.name}`)).size} named limits, each in the ledger; ${baseline} in the baseline`);
  return 0;
}

// An exit code, not process.exit, so a piped list is written whole.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2));
