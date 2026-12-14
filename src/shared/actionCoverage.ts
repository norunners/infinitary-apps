import { COMPUTER, HERE } from "./deviceNames";
import type { CoreInvokeChannel, InvokeChannel } from "./ipc";

/** A request the window answers itself, never the core. */
type HostInvokeChannel = Exclude<InvokeChannel, CoreInvokeChannel>;

/**
 * Why the first mate does not run a request or a setting itself, from a
 * closed set (primitives/app-actions.md, "What stays outside the
 * catalog"): a credential (a sign-in, key, secret value or joining link),
 * the captain's consent the app holds for their own click, an act that
 * cannot be undone or ends running work (destructive), another computer's
 * own report or act, a recorded captain ruling, a request only the crew or a
 * panel's own code sends (crew-only), the window's own program on the
 * computer the captain is at, which the first mate's tools do not reach
 * (window), or a report, view stamp or conversation nobody chooses
 * (not-a-setting). The captain's click alone is no ground.
 */
export const EXCEPTION_GROUNDS = [
  "credential",
  "consent",
  "destructive",
  "other-computer",
  "ruling",
  "crew-only",
  "window",
  "not-a-setting",
] as const;
export type ExceptionGround = (typeof EXCEPTION_GROUNDS)[number];
/** One excuse: its ground, then why in words. */
export type ActionException = readonly [ExceptionGround, string];

/** A crewmate's tool callback, asked by the computer that holds its conversation (src/shared/work.ts). */
// i18n-exempt: coverage reasons, read by the coverage check and its tests, never shown
const WORK_REQUEST: ActionException = [
  "crew-only",
  "A crewmate's own work, asked by the computer that runs it; not an app setting",
];

// i18n-exempt: an inventory reason the channel parity test reads, never shown
const CARD_CLICKS: ActionException = ["consent", "Captain card clicks"];

/** Operations which are not app settings, with the reason they stay outside the table. */
// i18n-exempt: coverage reasons, read by the coverage check and its tests, never shown
export const ACTION_EXCEPTIONS: Partial<Record<CoreInvokeChannel, ActionException>> = {
  "inf:secrets:entry": [
    "credential",
    "The captain's trusted secure entry; never a first mate operation or an agent-authored form",
  ],
  "inf:secrets:enroll": [
    "credential",
    "A phone offers its approval key; nothing changes until the captain confirms on the home, or on a computer that controls it while the home cannot confirm",
  ],
  "inf:secrets:enroll-confirm": [
    "credential",
    "Sets up an approving device once a computer that controls the first mate confirmed the person with its own system confirmation, while the home cannot; asked only by that computer's program, never a page, a phone or a command",
  ],
  "inf:secrets:decide": [
    "consent",
    "A device's signed decision on one exact use or on one shared card's exact signed list of uses, or its refusal; never a first mate operation",
  ],
  "inf:secrets:paired-copy": [
    "credential",
    "The enrolled Mac requests and signs one exact clipboard copy after its own Touch ID; no agent or renderer receives the value",
  ],
  "inf:secrets:keep": [
    "credential",
    "The captain's typed values on an ask card the app drew, sent with its one-time pass; never a first mate operation or an agent-authored form",
  ],
  "inf:secrets:bring": [
    "credential",
    "The captain's ticks on a bring card the app drew, sent with its one-time pass; it carries no value and is never a first mate operation",
  ],
  "inf:accounts:allowance-reader": [
    "consent",
    "Sets the command Infinitary runs every five minutes; only the person's own Save after seeing the whole command sets it, and the first mate may only open the sheet",
  ],
  "inf:settings:hooks:change": [
    "consent",
    "Turns a person's hook on to run at every crewmate call, or writes one; only the person's own Turn on after seeing the exact command and files sets it, and the first mate never turns one on",
  ],
  "inf:accounts:allowance-reader-check": [
    "consent",
    "Runs a command the person typed, once, on their Check now; the first mate never runs one",
  ],
  "inf:quota:opened": [
    "not-a-setting",
    "The person opening Subscriptions, which reads an allowance read only on a press; the asked refresh-usage reads it all",
  ],
  "inf:retention:kept-files:remove": [
    "destructive",
    "Deletes every kept working file for good, on the captain's Remove in Settings → General",
  ],
  "inf:automation:kept-forget": [
    "destructive",
    "Takes a kept job whose remove did not finish off the list on the captain's click in Settings, running nothing",
  ],
  "inf:settings:usage-connection:save": [
    "credential",
    // i18n-exempt: an inventory reason the channel parity test reads, never shown
    "The person's reporting connection carries header values typed into Settings and kept in Secrets; never a first mate operation, since no value may pass through an agent",
  ],
  "inf:settings:web-search:add": [
    "credential",
    // i18n-exempt: an inventory reason the channel parity test reads, never shown
    "Adds a search service with the key the person typed into Settings, kept in Secrets; never a first mate operation, since no key may pass through an agent",
  ],
  "inf:settings:web-search:remove": [
    "destructive",
    // i18n-exempt: an inventory reason the channel parity test reads, never shown
    "Removes a search service and forgets its kept key on the captain's click in Settings",
  ],
  "inf:settings:usage-connection:remove": [
    "destructive",
    // i18n-exempt: an inventory reason the channel parity test reads, never shown
    "Stops reporting and forgets the connection's kept headers on the captain's click in Settings",
  ],
  "inf:devices:tailscale:logout": [
    "consent",
    // i18n-exempt: an inventory reason the channel parity test reads, never shown
    "Signs this computer's built-in Tailscale device out on the captain's click in Settings -> Devices",
  ],
  "inf:converse": ["not-a-setting", "Conversation, not an app setting"],
  "inf:conversation:take-back": ["not-a-setting", "Conversation, not an app setting"],
  "inf:projects:suggest-tags": [
    "not-a-setting",
    "Conversation: the captain's Suggest tags press asks the first mate for tags, not an app setting",
  ],
  "inf:repos:offer-folder": [
    "consent",
    // i18n-exempt: an inventory reason the channel parity test reads, never shown
    "A folder the captain dropped on the message box puts up the project setup card; nothing is added until their Add project click there",
  ],
  "inf:cards:act": CARD_CLICKS,
  "inf:cards:close": CARD_CLICKS,
  "inf:cards:note-done": CARD_CLICKS,
  "inf:cards:minimize": [
    "window",
    "Captain-only saved card presentation; the first mate may restore through show-card, never minimize",
  ],
  "inf:cards:show-past": [
    "not-a-setting",
    "Compatible closed-card gesture; the asked show-card action uses inf:cards:show for live and closed cards",
  ],
  "inf:cards:open-page": [
    "window",
    "The captain's click on a card's page from its task's project; it opens the task's browser and sets nothing",
  ],
  "inf:cards:reply": ["not-a-setting", "Conversation, not an app setting"],
  // The captain's unsent picks, words and notes on a card, kept for every window until a press or reply sends them.
  "inf:cards:draft": CARD_CLICKS,
  "inf:task:steer": [
    "not-a-setting",
    "The captain's own line in a task's Crewmate tab; conversation, not an app setting",
  ],
  "inf:task:interrupt": [
    "consent",
    "The captain's own key or click in a task's Crewmate tab; nothing is set",
  ],
  "inf:task:switch-model": [
    "consent",
    "The captain's own pick or Keep on a task record; the first mate switches with update_task",
  ],
  "inf:auth:prompt-reply": ["credential", "Sign-in interaction"],
  "inf:auth:cancel": ["credential", "Sign-in cancellation"],
  "inf:accounts:custom:connect": ["credential", "Sign-in preparation"],
  "inf:accounts:custom:prepare": ["credential", "Sign-in preparation"],
  "inf:accounts:custom:check": ["credential", "Sign-in check"],
  "inf:accounts:custom:recheck": ["credential", "Sign-in check"],
  "inf:accounts:custom:discover": ["credential", "Sign-in discovery"],
  "inf:accounts:custom:cancel": ["credential", "Sign-in cancellation"],
  "inf:forges:cancel": ["credential", "Sign-in cancellation"],
  "inf:integrations:sign-in-again": [
    "credential",
    "Sign-in interaction: an MCP server's sign-in made again in the captain's browser from its row",
  ],
  "inf:integrations:sign-in-cancel": ["credential", "Sign-in cancellation"],
  "inf:integrations:forget-place": [
    "consent",
    "The captain's Remove on a place their Always allow here kept, in Settings; it takes back their own yes",
  ],
  "inf:integrations:sign-in-page": [
    "credential",
    "Sign-in interaction: the waiting sign-in's page opened once more in the captain's browser",
  ],
  "inf:integrations:sign-in-return": [
    "credential",
    "Sign-in interaction: the browser's return from the computer the captain is at, handed once to the waiting sign-in",
  ],
  "inf:devices:stop": ["credential", "Closes the captain's own open link; nothing is set"],
  "inf:devices:added-address:add": [
    "other-computer",
    "A paired window gives the address it reached its first mate at with that computer's key; only that window gives it",
  ],
  "inf:devices:push": [
    "other-computer",
    "A paired phone handing where its cards are pushed; not an app setting, and only that phone hands it",
  ],
  "inf:devices:fold": [
    "other-computer",
    "A Mac's own window folds its second row into the one its work keeps, proved by that row's key; never a first mate operation",
  ],
  "inf:devices:carry-on": [
    "consent",
    // i18n-exempt: a channel's coverage reason, read by the coverage check, never shown
    "The captain's own Carry its tasks on in Settings -> Devices, after its one question; the first mate moves a task off a computer out of reach with move_task's leave_behind on the captain's yes",
  ],
  "inf:devices:add": [
    "credential",
    `Adds a ${COMPUTER.one} over Remote Login on the captain's click in Settings; device-invite only offers the card, and the feed says each step`,
  ],
  "inf:app:reset-prepare": [
    "destructive",
    "Reset Infinitary's own undoing before the wipe, asked only by the window's own program after the captain's click and the system's confirmation",
  ],
  "inf:devices:home-at": [
    "credential",
    `Sets the first mate up on another ${COMPUTER.one} over the person's own SSH from the welcome screen, on their click, with their password once`,
  ],
  "inf:devices:home-at-cancel": [
    "consent",
    "The person's own Cancel on the welcome screen's setup on another computer",
  ],
  "inf:home-reset:start": [
    "destructive",
    "Resets this computer when a computer that controls its first mate asks, after the captain's click and that computer's own system confirmation; asked only by that computer's program, never a page, a phone or a command",
  ],
  "inf:devices:link-at": [
    "credential",
    `One step of joining another ${COMPUTER.one} by its address on the captain's click, asked only by the window's own program of the command it started; the link it answers never reaches a page or a command`,
  ],
  "inf:devices:update": [
    "credential",
    `Updates Infinitary on a ${COMPUTER.one} added by its address on the captain's click; device-update only offers the card, and the feed says each step`,
  ],
  "inf:devices:update-later": [
    "consent",
    `The captain's own Update later on a ${COMPUTER.one}'s row while its work is saved, which lets its update go; a model cannot choose it`,
  ],
  "inf:view:answer": [
    "window",
    "A window's own answer to what the first mate asked of it; the asked change is that line's",
  ],
  "inf:devices:work-setup": [
    "other-computer",
    `A ${COMPUTER.one}'s own window telling its home what it found of its background work at each welcomed connection; nothing is set`,
  ],
  "inf:devices:app-follow": [
    "other-computer",
    // i18n-exempt: a channel's coverage reason, read by the coverage check, never shown
    `The app open on another ${COMPUTER.one} telling its home how it catches up with the home's version; nothing is set`,
  ],
  "inf:devices:update-app": [
    "consent",
    // i18n-exempt: a channel's coverage reason, read by the coverage check, never shown
    `The captain's own Update app in Settings, asking the app open on another ${COMPUTER.one} to update to this one's version and start again; a model cannot grant it`,
  ],
  "inf:devices:change-address": [
    "consent",
    `Reaches a ${COMPUTER.one} added by its address at another address on the captain's click in Settings, once a look there finds the same computer`,
  ],
  "inf:home-move:start": [
    "destructive",
    `Moves the first mate to a ${COMPUTER.one} on the captain's Move now in Settings; the Ready list says each step`,
  ],
  "inf:standby:keep-home": [
    "destructive",
    `Keeps one of two homes that answer with one number on the captain's click in Settings; the other steps down to a ${COMPUTER.one} that keeps a copy`,
  ],
  "inf:standby:other-home": [
    "other-computer",
    `A window that hears another home with this one's number tells this home, which holds every act that cannot be undone and asks the captain to keep one in Settings`,
  ],
  "inf:standby:keep-secrets": [
    "credential",
    `Asks a ${COMPUTER.one} that keeps a copy to keep the Secrets sealed with its own lock, on the captain's click in Settings; nothing is kept until the captain confirms there`,
  ],
  "inf:home-move:look-for-space": [
    "consent",
    `The captain's Look for space to free under the move's space line, their yes to a read-only look on that ${COMPUTER.one} on their plan's allowance; it tells the first mate, and a model cannot grant it`,
  ],
  "inf:home-move:start-here": [
    "destructive",
    "Starts the first mate here again on the captain's confirmed click, after the computer it moved to stayed out of reach",
  ],
  "inf:devices:sign-in": [
    "credential",
    "Sign-in on a computer that runs work, started by the captain's click",
  ],
  "inf:devices:sign-in:answer": [
    "credential",
    "Sign-in interaction: what the captain typed goes to that computer once and is kept nowhere",
  ],
  "inf:devices:sign-in:cancel": ["credential", "Sign-in cancellation"],
  "inf:devices:sign-out": ["credential", "Signs a computer that runs work out of its own account"],
  "inf:devices:forge-sign-in": [
    "credential",
    "GitHub sign-in on a computer that runs work, started by the captain's click in Settings",
  ],
  "inf:devices:forge-sign-in-cli": [
    "credential",
    "GitHub sign-in through a computer's own GitHub CLI, on the captain's click in Settings",
  ],
  "inf:devices:forge-sign-in-key": [
    "credential",
    "GitLab or GitHub Enterprise key sign-in on a computer that runs work, on the captain's click in Settings; the key goes there once",
  ],
  "inf:devices:forge-sign-in-browser": [
    "credential",
    "GitLab browser sign-in on a computer that runs work, started by the captain's click in Settings",
  ],
  "inf:devices:forge-sign-out": [
    "credential",
    "Signs a computer that runs work out of its own GitHub sign-in",
  ],
  "inf:devices:custom:connect": [
    "credential",
    "Sign-in preparation: the key, headers or token command go to that computer once; the command runs there and its output stays private",
  ],
  "inf:devices:custom:check": ["credential", "Sign-in check on a computer that runs work"],
  "inf:devices:custom:discover": ["credential", "Sign-in discovery on a computer that runs work"],
  "inf:devices:custom:cancel": ["credential", "Sign-in cancellation"],
  "inf:devices:custom:save": [
    "credential",
    "Saves a custom API connection on a computer that runs work",
  ],
  "inf:devices:custom:recheck": ["credential", "Sign-in check on a computer that runs work"],
  "inf:settings:local-orchestrator:set": ["not-a-setting", "Development-only model control"],
  "inf:tasks:opened": ["not-a-setting", "View stamp"],
  "inf:task:pin": [
    "window",
    "The captain's own pin in Tasks, on the task board or on the record; what the Tasks panel lists first, never an app setting",
  ],
  "inf:task:tags": [
    "window",
    "The captain's own Edit tags on a task's record; the first mate sets a task's tags with update_task, never an app setting",
  ],
  "inf:browser:stop": ["window", "The captain's click in a task's browser view; nothing is set"],
  "inf:browser:reopen": ["window", "The captain's click in a task's browser view; nothing is set"],
  "inf:browser:take": ["window", "The captain's click in a task's browser view; nothing is set"],
  "inf:browser:ask": [
    "consent",
    "The captain's Allow once, Use passkey, Not now or Show Chrome window in a task's browser view, for that page until they return control; nothing is set",
  ],
  "inf:browser:return": ["window", "The captain's click in a task's browser view; nothing is set"],
  "inf:browser:size": [
    "window",
    "The room the captain's maximized task browser view gives its page; nothing is set",
  ],
  "inf:browser:input": [
    "window",
    "The captain's own presses and typing in a task's browser while they have control; nothing is set",
  ],
  "inf:update:install": [
    "consent",
    "The captain's own update-and-restart consent in the update panel; a model cannot grant it",
  ],
  "inf:update:password-free-off": [
    "consent",
    "The captain's own Turn off of updates with no password on the Version row; a model cannot choose it",
  ],
  "inf:update:later": [
    "consent",
    "The captain's own Update later in the update panel, which lets an update go; a model cannot choose it",
  ],
  "inf:home-update:install": [
    "consent",
    "The captain's own Update of the first mate's computer from a paired phone or Mac, after its confirmation; a model cannot grant it",
  ],
  "inf:home-update:later": [
    "consent",
    "The captain's own Update later of the first mate's computer from a paired phone or Mac; a model cannot choose it",
  ],
  "inf:browser:sign-ins:automatic": [
    "consent",
    "The captain's separate grant or revocation of saved website account access; the first mate never changes it",
  ],
  "inf:browser:sign-ins:remove": [
    "credential",
    "The captain's own Remove of a saved website sign-in; the first mate never removes one",
  ],
  "inf:browser:sign-ins:remove-all": [
    "credential",
    "The captain's own Remove all of a computer's website sign-ins; the first mate never removes them",
  ],
  "inf:cards:seen": ["not-a-setting", "View stamp"],
  "inf:cards:seen-update": ["not-a-setting", "View stamp"],
  "inf:settings:sharing:viewed": ["not-a-setting", "View stamp"],
  "inf:settings:own-list:remove": [
    "window",
    "Remove beside Yours in Settings; the first mate removes through the ambient-own-style and own-theme lines, which save the list without it",
  ],
  "inf:settings:own-list:join": [
    "not-a-setting",
    "A paired computer's own styles and themes joining the one list once, on its first connect after the update; no control",
  ],
  "inf:settings:sharing:phone": [
    "other-computer",
    "A paired phone handing its own usage events to Diagnostics; not an app setting",
  ],
  "inf:app:first-run:crew-word": ["not-a-setting", "First-run view stamp"],
  "inf:plugins:fetch": ["crew-only", "Panel internal operation"],
  "inf:plugins:invoke": ["crew-only", "Panel internal operation"],
  "inf:plugins:db": ["crew-only", "Panel internal operation"],
  "inf:plugins:update": [
    "crew-only",
    "The captain's Update panel on a panel whose background work the app refused; it tells the first mate, which starts the update, and nothing is set",
  ],
  "inf:plugins:remove": [
    "destructive",
    "The captain's own Remove of a panel after its question deletes its files and saved data; the first mate removes one through personalize",
  ],
  "inf:plugins:ask-firstmate": [
    "crew-only",
    "The captain's Ask the first mate on a panel whose reads keep failing; it tells the first mate, which looks into them, and nothing is set",
  ],
  "inf:plugins:integrations": [
    "crew-only",
    "A panel's own call on the captain's integrations; each action keeps its Settings rule, and the first mate reaches them through its own integration tools",
  ],
  "inf:plugins:settings:change": [
    "crew-only",
    "A panel's change of a setting it was granted, on the captain's press in it; it runs that setting's own catalog line as the captain",
  ],
  "inf:plugins:personal:mounts": [
    "window",
    "The window's own answer about which panels it drew, sent whenever it changes; nothing is set",
  ],
  "inf:local-yes:answer": [
    "consent",
    // i18n-exempt: a channel's coverage reason, read by the coverage check, never shown
    "The person at this computer answering another device's ask in its window; only they may, never the crew",
  ],
  "inf:local-yes:end": [
    "consent",
    // i18n-exempt: a channel's coverage reason, read by the coverage check, never shown
    "The person at this computer ending the yeses it gave; only they may, never the crew",
  ],
  "inf:own-window:here": [
    "window",
    "This computer's window saying it is open beside a first mate a command started; nothing is set",
  ],
  "inf:own-window:answer": [
    "window",
    "This computer's window answering what its first mate asked of it; nothing is set",
  ],
  "inf:window:front": [
    "window",
    // i18n-exempt: a channel's coverage reason, read by the coverage check, never shown
    "A window in a program of its own saying whether it is in front, which holds a phone's pushes; nothing is set",
  ],
  "inf:window:someone-here": [
    "window",
    // i18n-exempt: a channel's coverage reason, read by the coverage check, never shown
    "A window in a program of its own saying whether someone is at its computer, which holds a phone's pushes; nothing is set",
  ],
  "inf:own-window:focused": [
    "window",
    "This computer's window coming to the front, which reads a stale allowance again; nothing is set",
  ],
  "inf:voice:primed": [
    "window",
    "The window's own record of the first hold to talk, after the system was asked about the microphone",
  ],
  "inf:settings:keys:set": [
    "window",
    "The captain's own keys, changed in Keyboard settings; the first mate never changes a key",
  ],
  "inf:settings:web-search:set": [
    "consent",
    "The captain's own yes to where the crew's searches go, an outside company among them; a model cannot grant it",
  ],
  "inf:settings:image-generation:set": [
    "consent",
    "The captain's own yes to the crew making pictures on their Codex plan, sent to an outside company; a model cannot grant it",
  ],
  "inf:runbooks:folder": [
    "window",
    "The captain's click on a runbook's folder button; it makes the folder ready and answers its path, and nothing is set",
  ],
  "inf:update:hold": [
    "consent",
    "The hold this computer's window keeps on the crew's saved work while it installs the captain's own update; a model cannot grant it",
  ],
  "inf:work:card": WORK_REQUEST,
  "inf:work:card-refused": WORK_REQUEST,
  "inf:work:close-card": WORK_REQUEST,
  "inf:work:followup": WORK_REQUEST,
  "inf:work:start-program": WORK_REQUEST,
  "inf:work:progress": WORK_REQUEST,
  "inf:work:speed-note": WORK_REQUEST,
  "inf:work:report": WORK_REQUEST,
  "inf:work:reply": WORK_REQUEST,
  "inf:work:revise-required-action": WORK_REQUEST,
  "inf:work:action-gate": WORK_REQUEST,
  "inf:work:github-write": WORK_REQUEST,
  "inf:work:prepare-change": WORK_REQUEST,
  "inf:work:open-change": WORK_REQUEST,
  "inf:work:show-merge-card": WORK_REQUEST,
  "inf:work:check-change": WORK_REQUEST,
  "inf:work:download-artifact": WORK_REQUEST,
  "inf:work:record-knowledge": WORK_REQUEST,
  "inf:work:use-integration": WORK_REQUEST,
  "inf:work:reader-use-integration": WORK_REQUEST,
  "inf:work:ask-integrations-ahead": WORK_REQUEST,
  "inf:work:copy-file": WORK_REQUEST,
  "inf:work:picture": WORK_REQUEST,
  "inf:work:media": WORK_REQUEST,
  "inf:work:handover-file": WORK_REQUEST,
  "inf:work:typeface": WORK_REQUEST,
  "inf:work:job-exit": WORK_REQUEST,
  "inf:work:events": WORK_REQUEST,
  "inf:work:browser": WORK_REQUEST,
  "inf:work:browser-frame": WORK_REQUEST,
  "inf:work:browser-event": WORK_REQUEST,
  "inf:work:secret-use": WORK_REQUEST,
  "inf:work:secret-take": WORK_REQUEST,
  "inf:work:secret-ask": WORK_REQUEST,
  "inf:work:web-search-usage": WORK_REQUEST,
  "inf:work:image-usage": WORK_REQUEST,
  "inf:work:secret-bring": WORK_REQUEST,
  "inf:work:sign-in": [
    "other-computer",
    "A computer's own sign-in, told to its home; not an app setting",
  ],
  "inf:work:sign-ins": [
    "other-computer",
    "A computer's own sign-ins, told to its home; not an app setting",
  ],
  "inf:work:policy": [
    "other-computer",
    "A computer's administrator policy, told to its home; no one changes it in the app",
  ],
};

/** Field exceptions name state inside a claimed request that no action changes, with their ground. */
// i18n-exempt: coverage reasons, read by the coverage check and its tests, never shown
export const ACTION_FIELD_EXCEPTIONS: Partial<
  Record<CoreInvokeChannel, Record<string, ActionException>>
> = {
  "inf:integrations:add": {
    signIn: [
      "credential",
      "Opens the server's sign-in in the captain's browser from Settings; the first mate's add never passes it, and integration-add hands the captain the form",
    ],
    attempt: [
      "not-a-setting",
      "The window's own name for its sign-in wait, so a refilled form ends only that wait; the first mate's add starts no sign-in",
    ],
    app: [
      "credential",
      "The ID and secret of an app the captain registered at the server, typed into the MCP form for a browser sign-in; the first mate's add never passes it, and integration-add hands the captain the form",
    ],
  },
  "inf:settings:appearance:set": {
    cardView: [
      "window",
      "Captain-only card presentation: the stack or the list, picked by the switch beside the pager or its key; it changes no card",
    ],
    usageWrapped: [
      "window",
      "The Wrapped picture's look, colors, name and order of numbers, picked in Usage's Wrapped view; it changes nothing but that picture",
    ],
    ambientOwnStyles: [
      "not-a-setting",
      "The one list as the look carries it; the first mate's computer saves it only through inf:settings:own-list:set (ambient-own-style)",
    ],
    ownColorThemes: [
      "not-a-setting",
      "The one list as the look carries it; the first mate's computer saves it only through inf:settings:own-list:set (own-theme)",
    ],
    usageWrappedOpened: [
      "window",
      "The day Wrapped last opened, which the window writes when the person opens it; it only quiets the top bar's December door",
    ],
  },
  "inf:settings:layout:set": {
    moved: [
      "not-a-setting",
      "The panel a drag in the window moved, which names the captain's own Activity line",
    ],
    focusedProjectId: [
      "window",
      "The window's project focus is the captain's pick in the top bar's pill or a project chip, and only a hint to the first mate (docs/project-focus.md)",
    ],
  },
  "inf:settings:routing:set": {
    dynamicRouting: [
      "not-a-setting",
      "Legacy field; the home ignores attempts to turn routing off",
    ],
  },
  "inf:settings:decisions:set": {
    version: ["not-a-setting", "Stored format version, not a control"],
    egress: ["consent", "Outbound consent: what a decision model may receive"],
  },
  "inf:decisions:use:set": {
    approve: [
      "consent",
      "Turning a use on shows the answering model's approval again; decision-use-off only turns one off",
    ],
    agreed: ["consent", "A use's disclosure the captain agreed to before it asks"],
  },
  "inf:secrets:action": {
    "kind=unlock": ["credential", "Unlocking Secrets takes the captain's own password"],
    "kind=review-use": ["consent", "A use of a secret waits on the captain's own review"],
    "kind=cancel-use": [
      "consent",
      "Withdrawing a use the captain reviewed is the captain's own answer",
    ],
    "kind=save-rules": ["consent", "Which tasks may use which secret is the captain's consent"],
    "kind=forget": ["destructive", "Forgetting a secret deletes it"],
    "kind=end-allowance": [
      "consent",
      "Which task's program may use a secret is the captain's consent",
    ],
    "kind=delete-history": ["destructive", "Deleting the record of secret uses"],
    "kind=backup-recovery": ["credential", "A recovery backup holds the key to every secret"],
    "kind=restore-recovery": ["credential", "Restoring takes the captain's recovery key"],
    "kind=start-over": ["destructive", "Starting over deletes every secret"],
    "kind=forget-device": ["destructive", "Forgetting a computer ends its access to Secrets"],
    "kind=ask-phone": ["credential", "The paired phone approves with the captain's own hand"],
    "kind=cancel-phone": ["credential", "Withdraws a phone approval the captain started"],
    "kind=answer": ["credential", "A pass code the captain types"],
    "kind=copy": [
      "credential",
      "Copying a secret's value takes the captain's own Touch ID or password, and the value never reaches an agent",
    ],
    "kind=clear-copy": [
      "credential",
      "Clears a value the captain copied with their own confirmation",
    ],
    version: ["credential", "The record a copy is bound to"],
    revision: ["credential", "The record a copy is bound to"],
    request: ["consent", "Names a use the captain reviews or withdraws"],
    rules: ["consent", "Which tasks may use which secret"],
    ref: ["destructive", "The secret a forget deletes"],
    device: ["destructive", "The computer a forget ends"],
    paired: ["credential", "The phone the captain approves on"],
    pass: ["credential", "The pass code the captain types"],
    password: ["credential", "The keyring password the captain types for a screenless home"],
    proof: [
      "consent",
      "The approving Mac’s signature binds the captain’s confirmation to one removal",
    ],
  },
  "inf:devices:invite": {
    phone: [
      "credential",
      "A phone's joining link is a credential the first mate never holds; device-invite offers computers",
    ],
    at: [
      "credential",
      "Where a joining link tells a device to dial; the link is a credential the first mate never sees",
    ],
  },
};

/**
 * The window's own requests that change something (`surface: "host"`),
 * which the first mate's core never answers: each one's ground.
 */
// i18n-exempt: coverage reasons, read by the coverage check and its tests, never shown
export const HOST_ACTION_EXCEPTIONS: Partial<Record<HostInvokeChannel, ActionException>> = {
  "inf:devices:join": [
    "credential",
    `Joins the first mate on another ${COMPUTER.one} with the link its person pasted; the link is a credential`,
  ],
  "inf:devices:join-at": [
    "credential",
    `Asks a ${COMPUTER.one} at an address for a joining link over the person's own SSH, with their password once`,
  ],
  "inf:devices:join-held": [
    "credential",
    "Joins with, or forgets, the joining link the window holds",
  ],
  "inf:devices:leave": [
    "destructive",
    `${HERE.This} stops controlling one kept first mate, the shown one or the one named; leaving the shown one shows the one shown before it`,
  ],
  "inf:devices:show-first-mate": [
    "window",
    `Which first mate the window on this ${COMPUTER.one} shows; the first mate's tools do not reach that window`,
  ],
  "inf:devices:reach-at": [
    "window",
    `The window of a ${COMPUTER.one} out of reach of its first mate dials another address from there; the first mate's tools do not reach that window`,
  ],
  "inf:devices:set-up-work": [
    "window",
    `The window of a ${COMPUTER.one} sets up its own work half there; device-fix-work asks it from the first mate's computer`,
  ],
  "inf:devices:local-tailscale:set": [
    "window",
    `Turns ${HERE.this}'s own built-in Tailscale device on or off from its window; device-tailscale asks for the home ${COMPUTER.one}'s`,
  ],
  "inf:devices:local-tailscale:logout": [
    "window",
    `Signs ${HERE.this}'s own built-in Tailscale device out of its Tailscale account from its window`,
  ],
  "inf:devices:open-sharing": [
    "window",
    `Opens the Sharing settings on the ${COMPUTER.one} whose window asked, to turn on Remote Login there`,
  ],
  "inf:devices:control-from-here": [
    "window",
    `The window of a ${COMPUTER.one} whose Can control was turned back on follows that first mate, switching only itself`,
  ],
  "inf:devices:follow-added": [
    "window",
    `The window at a ${COMPUTER.one}'s first launch follows the first mate that added it, switching only itself`,
  ],
  "inf:devices:take-over": [
    "destructive",
    `A ${COMPUTER.one} that keeps a copy becomes the first mate's computer, confirmed with Touch ID or the password`,
  ],
  "inf:local-yes:work-answer": [
    "consent",
    "The person at a work computer answering another device's ask in its own window; only they may, never the crew",
  ],
  "inf:local-yes:work-end": [
    "consent",
    "The person at a work computer ending the yeses it gave; only they may, never the crew",
  ],
  "inf:update:unsent": [
    "window",
    "A window telling its own app whether it holds words not yet sent, which holds that app's restart onto a newer version; nothing is set",
  ],
  "inf:cards:save-file": [
    "window",
    "Saves a card's file into Downloads on the computer whose window asked",
  ],
  "inf:cards:save-picture": [
    "window",
    "Saves the picture or recording the picture viewer shows into Downloads on the computer whose window asked",
  ],
  "inf:cards:view-file": [
    "window",
    "Opens a card's file in the file viewer of the window the captain pressed View in",
  ],
  "inf:cards:view-close": ["window", "Closes the file viewer of the window the captain is at"],
  "inf:plugins:view-kept-file": [
    "window",
    "Opens a file a panel kept in the file viewer of the window whose panel the captain pressed",
  ],
  "inf:plugins:save-kept-file": [
    "window",
    "Saves a file a panel kept into Downloads on the computer whose window asked",
  ],
  "inf:cards:save-files": [
    "window",
    "Saves a card's files into one new folder in Downloads on the computer whose window asked",
  ],
  "inf:cards:save-task-files": [
    "window",
    "Saves a task's card files into one new folder in Downloads on the computer whose window asked",
  ],
  "inf:cards:open-task-folder": [
    "window",
    "Opens the folder Save all made for a task's files on the computer whose window asked",
  ],
  "inf:cards:open-saved-file": [
    "window",
    "Opens a saved card file on the computer whose window asked",
  ],
  "inf:secrets:export": [
    "credential",
    "Writes the Secrets' recovery file where the person chose; it holds what unlocks every secret",
  ],
  "inf:app:open-external": [
    "window",
    "Opens a page in the browser of the computer whose window asked; the first mate puts a link on a card",
  ],
  "inf:app:open-kept-files": [
    "window",
    "Shows the Kept working files folder on the first mate's computer whose window asked",
  ],
  "inf:app:open-runbook-folder": [
    "window",
    "Shows a runbook's folder on the computer whose window asked",
  ],
  "inf:app:start-here": [
    "destructive",
    "Starts the app as this computer's own first mate after the command it followed stopped",
  ],
  "inf:app:restart-command": [
    "destructive",
    "Ends by force and starts again the command whose first mate does not answer, the first mate's own run included",
  ],
  "inf:app:stop-command": [
    "destructive",
    "Stops the first mate and crew a command started; the first mate runs inside what it would stop, and every crewmate stops mid-work",
  ],
  "inf:app:reset": [
    "destructive",
    "Wipes this computer's Infinitary back to a fresh install; only the captain's click in Settings and the system's own confirmation start it",
  ],
  "inf:app:quit": [
    "destructive",
    "Ends the window's program, and the first mate with it where it runs there",
  ],
  "inf:keyboard:run": [
    "window",
    "A window command, such as the size keys, run in the window that asked; window-size sets the size itself",
  ],
  "inf:keyboard:save": [
    "window",
    "The keys installed in this computer's window, saved and installed whole there (docs/keyboard.md)",
  ],
  "inf:keyboard:panels": ["window", "The panels' commands the window installs with the catalog's"],
  "inf:keyboard:offer": [
    "window",
    "A key a panel's page offers, resolved only against a native press in that focused frame",
  ],
  "inf:keyboard:send": [
    "window",
    "A card question's send key, sent only against a native press in that focused frame",
  ],
  "inf:keyboard:letter-ran": ["window", "The window confirms it ran a single-letter shortcut"],
  "inf:keyboard:record": ["window", "Keyboard settings recording the person's own presses"],
  "inf:window:control": ["window", "The window's own minimize, maximize and close buttons"],
  "inf:window:browser-menu": [
    "window",
    "The window's own Copy, Paste and Select all for a right click on a task's page; only the person's pick acts",
  ],
  "inf:window:copy": [
    "window",
    "The card's Copy beside Annotate: the window's own copy command on the words the person selected",
  ],
  "inf:overlay:settings:set": [
    "window",
    "This computer's system-wide key for the card overlay, held by this computer's keyboard and set where the person presses it",
  ],
  "inf:overlay:ready": ["window", "The card overlay's page drew its card, so its panel shows"],
  "inf:overlay:hide": ["window", "The card overlay's page let go, so its panel goes"],
  "inf:overlay:hand-back": [
    "window",
    "The card overlay's message box handing the window's unsent message back as it goes",
  ],
  "inf:composer:take-kept": [
    "window",
    "The window taking into its empty box the words the card overlay kept when no window lent its message",
  ],
  "inf:composer:lent": [
    "window",
    "The window lending its unsent message to the card overlay as it opens",
  ],
  "inf:overlay:wide": [
    "window",
    "The card overlay's panel widening to the display while its card is made large, and back",
  ],
  "inf:overlay:pointer": [
    "window",
    "Whether the pointer is over the overlay's card, so clicks elsewhere reach the app behind it",
  ],
  "inf:overlay:shape": [
    "window",
    "On Windows, the boxes the overlay's page draws, so clicks beside them reach the app behind it",
  ],
  "inf:app:choose-folder": [
    "window",
    "The system's folder picker on the computer the person is at",
  ],
  "inf:app:save-picture": [
    "window",
    "Wrapped's save sheet on the computer the person is at, and the picture written where they chose",
  ],
  "inf:app:choose-file": [
    "window",
    "The system's picker for one file on the computer the person is at",
  ],
  "inf:files:choose": ["window", "The system's file picker on the computer the person is at"],
  "inf:voice:mic-access": ["window", "Whether this computer lets the app use its microphone"],
  "inf:cards:take-notified": [
    "window",
    "The card a click on this computer's notification asked to open",
  ],
  "inf:voice:open-mic-settings": ["window", "Opens this computer's own microphone settings"],
  "inf:voice:warm-up": ["window", "Loads this computer's voice model while the person talks"],
  "inf:voice:transcribe": [
    "window",
    "One recording of the person's voice and its words, held in memory only",
  ],
  "inf:frames:mount": [
    "window",
    "The frame a card or panel draws in, served by the window's own program",
  ],
  "inf:frames:unmount": ["window", "Takes back a frame the window served"],
};

/**
 * Read the actual request schema, not a second inventory of settings: every
 * field of every argument, and of every variant of a union, so a selector's
 * object after it or a new variant cannot pass unclaimed. A selector
 * request (a choice, then its value) names its choices as fields.
 */
export function settingFields(request: { toJSONSchema: () => unknown }): string[] {
  type Node = {
    properties?: Record<string, { const?: unknown }>;
    enum?: unknown[];
    anyOf?: Node[];
    oneOf?: Node[];
    allOf?: Node[];
  };
  const schema = request.toJSONSchema() as { prefixItems?: Node[] };
  const items = schema.prefixItems ?? [];
  // A variant of a union keyed by its kind is a field of its own, kind=<its kind>.
  const fieldsOf = (node: Node): string[] => [
    ...Object.keys(node.properties ?? {}),
    ...(node.properties?.kind?.const !== undefined ? [`kind=${node.properties.kind.const}`] : []),
    ...[...(node.anyOf ?? []), ...(node.oneOf ?? []), ...(node.allOf ?? [])].flatMap(fieldsOf),
  ];
  const fields = [...new Set(items.flatMap(fieldsOf))];
  if (fields.length) return fields;
  return (items[0]?.enum ?? []).map(String);
}

export function uncoveredSettings(
  fields: string[],
  claimed: string[],
  exceptions: Record<string, ActionException> = {},
): string[] {
  return fields.filter((field) => !claimed.includes(field) && !exceptions[field]?.[1].trim());
}

/** Changing requests with neither a catalog line nor an excuse, or an excuse for a request that does not change. */
export function unaccountedChanges(
  changing: readonly string[],
  covered: ReadonlySet<string>,
  exceptions: Partial<Record<string, ActionException>>,
): string[] {
  return [
    ...changing.filter((channel) => !covered.has(channel) && !exceptions[channel]),
    ...Object.keys(exceptions).filter(
      (channel) => !changing.includes(channel) || covered.has(channel),
    ),
  ];
}

/** Excuses whose ground is outside the closed set, or that give no words. */
export function groundlessExcuses(
  exceptions: Partial<Record<string, readonly [string, string]>>,
): string[] {
  return Object.entries(exceptions)
    .filter(
      ([, excuse]) =>
        !excuse ||
        !(EXCEPTION_GROUNDS as readonly string[]).includes(excuse[0]) ||
        !excuse[1].trim(),
    )
    .map(([channel]) => channel);
}
