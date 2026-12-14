import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { type openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";
import { isMarked, kotlinWords, openMarkingRunner, swiftWords } from "./phone-word-marks.ts";
import { ANDROID_APP, ANDROID_KIT, keepGenerated, kt, ktChar, ktDouble, ktEnum, ktHeader, ktName, ktStrings, ktTable } from "./phone-android.ts";
import { assertPhoneReaderShapes } from "./phone-contract-shapes.ts";
import { staleGeneratedFile } from "./github-errors.ts";

/** Wire constants and feed-changing types come from their Mac owners, not native copies. */
const contract = JSON.parse(readFileSync(join(REPO_ROOT, "docs/contract.json"), "utf8"));
assertPhoneReaderShapes(contract);
const reads = { cards: "inf:cards:list", feed: "inf:feed:recent" };
for (const channel of Object.values(reads)) {
  const request = contract.requests[channel];
  if (request?.effect !== "read" || request.reach !== "views")
    throw new Error(`The phone cannot read ${channel}`);
}
const requests = {
  converse: "inf:converse", lastTurn: "inf:conversation:last-turn", board: "inf:tasks:board",
  // INF-6366: the strip's rounds and the Conversation, a page at a time (docs/ios.md, "Talk and tasks").
  conversation: "inf:conversation:thread",
  detail: "inf:tasks:detail", search: "inf:tasks:search", crew: "inf:tasks:crewmate",
  live: "inf:tasks:crewmate:live", result: "inf:tasks:crewmate:result",
  run: "inf:task:run", pin: "inf:task:pin", steer: "inf:task:steer", interrupt: "inf:task:interrupt",
  notifications: "inf:settings:notifications:get",
  conversationState: "inf:conversation:state", computers: "inf:computers:presence",
  // INF-1109's phone approvals (docs/secrets.md, "Remote decisions").
  secretApprovals: "inf:secrets:approvals", secretEnroll: "inf:secrets:enroll", secretDecide: "inf:secrets:decide",
  // INF-4239 piece 4: Keep on Infinitary's own ask to keep a secret (docs/secrets.md, "Asking to keep a secret").
  secretKeep: "inf:secrets:keep",
  // Bring into Secrets on Infinitary's own bring card: the pass and the ticked rows (docs/secrets.md, "Bringing secrets from another tool").
  secretBring: "inf:secrets:bring",
  // INF-3454's phone part: Google's row in the phone's Settings (docs/ios.md, "Google in Settings").
  integrations: "inf:integrations:list", signIn: "inf:integrations:sign-in", signInReturn: "inf:integrations:sign-in-return",
  signInCancel: "inf:integrations:sign-in-cancel", integrationRemove: "inf:integrations:remove",
  // INF-6342: the person's own Google client, kept from its file on the computer (docs/ios.md, "Google in Settings").
  keepClient: "inf:integrations:client",
  // The Google row's return check: back from Google Cloud, the phone asks the computer to check Google again (docs/ios.md, "Google in Settings").
  integrationCheck: "inf:integrations:check",
  // INF-3563: the phone's Settings pages read what the computer's Settings reads and change it through the
  // computer's own actions (docs/ios.md, "Settings pages in the computer's words").
  accounts: "inf:accounts:list", quota: "inf:quota:snapshot", providers: "inf:auth:providers",
  devicesShown: "inf:devices:shown", deviceSignIns: "inf:devices:sign-ins", firstmateAccount: "inf:settings:firstmate-account:get",
  automations: "inf:automation:list", automationHistory: "inf:automation:history", automationPreview: "inf:automation:preview",
  automationProjects: "inf:projects:list",
  // A change to a project file's rule, applied from the phone's rule page (docs/project-files.md, "Apply").
  automationApply: "inf:automation:apply",
  automationState: "inf:automation:state", automationPauseAll: "inf:automation:pause-all", automationSave: "inf:automation:save",
  usageSummary: "inf:usage:summary", projects: "inf:repos:list", projectsFolder: "inf:repos:folder",
  projectConfigure: "inf:repos:configure", runbooks: "inf:settings:runbooks:get", runbookSet: "inf:settings:runbooks:set",
  // INF-4012's direction 1: the computer's own update, read and started from the phone on any major (src/shared/homeUpdate.ts).
  homeUpdate: "inf:home-update:status", homeUpdateInstall: "inf:home-update:install", homeUpdateLater: "inf:home-update:later",
  // INF-4794: the phone hands its computer where its cards are pushed, or null to stop (docs/phone-push.md).
  devicesPush: "inf:devices:push",
  // The phone tells its computer whether its own Tailscale is on (docs/ios.md, "Tailscale in this app").
  devicesPhoneTailscale: "inf:devices:phone-tailscale",
  // INF-6763's plan, part 3: the revert icon takes back the newest message (docs/task-capture.md, "Taking back a message").
  takeBack: "inf:conversation:take-back",
  // The phone's Appearance groups the crew animation by project, as the computer's does (docs/ios.md, "Grouping the crew by project").
  crewGrouping: "inf:settings:crew-grouping:get", crewGroupingSet: "inf:settings:crew-grouping:set",
  // INF-6888's part 3: the person's own color themes worked out, which the phone draws under Yours (docs/themes.md).
  ownThemes: "inf:settings:own-themes:get",
  // INF-7521's plan, part 3: each picture the captain sent, read by its record and number (docs/composer.md, "Pictures you sent").
  sentPicture: "inf:pictures:sent",
  // INF-9573's plan, part 1: the first-run record so the phone shows the stage greeting on an empty home.
  firstRun: "inf:app:first-run",
  // INF-10525: the phone answers a move's reach check the home asks it by `inf:view:ask` (docs/ios.md, "Moving the first mate").
  viewAnswer: "inf:view:answer",
  devicesAddedAddressAdd: "inf:devices:added-address:add",
};
for (const channel of Object.values(requests)) {
  if (contract.requests[channel]?.reach !== "views") throw new Error(`The phone cannot ask ${channel}`);
}
const requestCases = Object.entries(requests).map(([name, channel]) => `    case ${name} = ${JSON.stringify(channel)}`).join("\n");
const changes = Object.entries(requests).filter(([, channel]) => contract.requests[channel].effect === "change")
  .map(([name]) => `.${name}`).join(", ");
const requestEnum = `\npublic enum PhoneRequest: String, Sendable {\n${requestCases}\n    public var changes: Bool {\n        switch self { case ${changes}: true; default: false }\n    }\n}\n`;
const imageSchema = contract.requests[requests.converse].request.prefixItems[0].anyOf[1].properties;
// `images` is the riding count, what a box takes from a home that does not list `message-picture-sets`;
// `messagePictures` is what one message takes in pictures together from a home that does (`PhonePictureBudget`).
const phoneLimits = (images: number, messagePictures: number) => `\npublic enum PhoneLimits {\n    public static let images = ${images}\n    public static let messagePictures = ${messagePictures}\n    public static let imageBase64 = ${imageSchema.images.items.properties.data.maxLength}\n    public static let text = ${imageSchema.text.maxLength}\n    public static let steer = ${contract.requests[requests.steer].request.prefixItems[1].maxLength}\n    public static let reply = ${contract.requests["inf:cards:reply"].request.prefixItems[1].anyOf.find((part: { type: string }) => part.type === "object").properties.text.maxLength}\n}\n`;
const cardRequests = {
  act: "inf:cards:act", close: "inf:cards:close", seen: "inf:cards:seen", seenUpdate: "inf:cards:seen-update",
  thread: "inf:cards:thread", past: "inf:cards:past", reply: "inf:cards:reply",
  picture: "inf:cards:picture", typeface: "inf:cards:typeface", media: "inf:cards:media", data: "inf:cards:data",
  // INF-3887: a merge card's proof log opens in the phone's log reader.
  log: "inf:cards:log",
  // INF-944 item 3: opening a minimized card on the phone brings it back on the Mac too.
  minimize: "inf:cards:minimize",
  // INF-2794: every live note's one button, Done or Got it.
  noteDone: "inf:cards:note-done",
  // INF-5445 piece 2: each open card's unsent draft, read at each welcome and changed once the captain pauses.
  drafts: "inf:cards:drafts", draft: "inf:cards:draft",
  // INF-7850 part 2: a card's file for the captain, a piece of 1 MB at a time, which the phone opens in its viewer.
  file: "inf:cards:file",
};
for (const channel of Object.values(cardRequests)) {
  if (contract.requests[channel]?.reach !== "views") throw new Error(`The phone cannot ask ${channel}`);
}
const cardCases = Object.entries(cardRequests).map(([name, channel]) => `    case \`${name}\` = ${JSON.stringify(channel)}`).join("\n");
const cardChanges = Object.entries(cardRequests).filter(([, channel]) => contract.requests[channel].effect === "change")
  .map(([name]) => `.${name}`).join(", ");
const cardEnum = `\npublic enum PhoneCardRequest: String, Sendable {\n${cardCases}\n    public var changes: Bool {\n        switch self { case ${cardChanges}: true; default: false }\n    }\n}\n`;
// INF-2631: the phone's usage events and their one field come from the request the computer answers.
const diagnosticsRequest = "inf:settings:sharing:phone";
const diagnosticsChange = "phone-diagnostics";
const diagnostic = contract.requests[diagnosticsRequest];
if (diagnostic?.reach !== "views") throw new Error(`The phone cannot ask ${diagnosticsRequest}`);
const diagnosticEvent = diagnostic.request.prefixItems[0].properties;
const diagnosticCases = (diagnosticEvent.name.enum as string[]).map((name) => {
  const swift = name.replace(/^ios_/, "").replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
  if (!/^[a-z][A-Za-z0-9]*$/.test(swift)) throw new Error(`Cannot generate a Swift case for ${name}`);
  return `    case \`${swift}\` = ${JSON.stringify(name)}`;
}).join("\n");
const deviceCases = (diagnosticEvent.data.properties.device.enum as string[]).map((device) => `    case \`${device}\` = ${JSON.stringify(device)}`).join("\n");
const diagnosticsEnum = `\npublic enum PhoneDiagnosticEvent: String, Sendable, CaseIterable {\n${diagnosticCases}\n    public static let request = ${JSON.stringify(diagnosticsRequest)}\n    public static let change = ${JSON.stringify(diagnosticsChange)}\n}\n\npublic enum PhoneDiagnosticDevice: String, Sendable {\n${deviceCases}\n}\n`;
// The Mac's word owners load with each catalog message answering its mark, so a word from the catalog becomes a
// `PhoneMessages` call worded in the phone's language (scripts/phone-word-marks.ts, docs/i18n.md "On the phone").
const runner = await openMarkingRunner();
const { TURN_IMAGES_MAX } = await runner.import<typeof import("../src/shared/cards.ts")>(join(REPO_ROOT, "src/shared/cards.ts"));
const { MESSAGE_PICTURES_MAX_BYTES } = await runner.import<typeof import("../src/shared/pictureSets.ts")>(join(REPO_ROOT, "src/shared/pictureSets.ts"));
const limits = phoneLimits(TURN_IMAGES_MAX, MESSAGE_PICTURES_MAX_BYTES);
/** Words a heading leads with a capital, as the Mac's lowercase group names read on the phone. */
const capitalized = (words: string) =>
  isMarked(words) ? `PhoneWords.sentence(${swiftWords(words)})` : JSON.stringify(words.charAt(0).toUpperCase() + words.slice(1));
try {
  // Retained for older homes/views; major 15 absorbed the named change.
  const { FRAME_PARTS: partsChange } = await runner.import<typeof import("../src/core/connection/frameParts.ts")>(join(REPO_ROOT, "src/core/connection/frameParts.ts"));
  // INF-3296's phone piece: typed notes on a card's reply and thread, which the phone offers once its home has them.
  // Major 16 folded this name and the three below in; each is retained for a home on major 15, which lists it.
  const annotationsChange = "card-annotations";
  // INF-3764: the board read without its closed rows, which the phone asks first once its home has it.
  const boardWithoutClosedChange = "board-without-closed";
  // INF-4239 piece 4: the phone draws an ask's masked fields, so its hello lists the change and the home sends Keep.
  const secretsAskChange = "secrets-ask";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${secretsAskChange}.md`))) throw new Error(`No contract change ${secretsAskChange}`);
  // The phone draws a bring card's tick rows, so its hello lists the change and the home keeps Bring into Secrets on its copy.
  const secretsBringChange = "secrets-bring";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${secretsBringChange}.md`))) throw new Error(`No contract change ${secretsBringChange}`);
  // A bring card's id leads with this, so its Don't bring and Read it, which hand nothing out, are pressed on the phone.
  const { bringCardId } = await runner.import<typeof import("../src/core/secrets/bringCard.ts")>(join(REPO_ROOT, "src/core/secrets/bringCard.ts"));
  const bringCardPrefix = bringCardId("task", "bring").replace(/task-bring$/, "");
  // INF-4425: a skipped question's answer marked skipped, which the phone reads and sends once its home lists it.
  const answerSkippedChange = "card-answer-skipped";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${answerSkippedChange}.md`))) throw new Error(`No contract change ${answerSkippedChange}`);
  const answeredByCrewmateChange = "card-answered-by-crewmate";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${answeredByCrewmateChange}.md`))) throw new Error(`No contract change ${answeredByCrewmateChange}`);
  // A phone lists it, so its home sends it the panels that read settings (`settings-current`).
  const settingsCurrentChange = "settings-current";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${settingsCurrentChange}.md`))) throw new Error(`No contract change ${settingsCurrentChange}`);
  // INF-4794: the computer pushes cards to a phone that hands it a registration once its welcome lists this change.
  // INF-5445 piece 2: each open card's unsent draft follows the captain to and from the phone once both list this change,
  // sent once they pause for the Mac's own quiet period.
  const { CARD_DRAFTS: cardDraftsChange } = await runner.import<typeof import("../src/shared/cardDrafts.ts")>(join(REPO_ROOT, "src/shared/cardDrafts.ts"));
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${cardDraftsChange}.md`))) throw new Error(`No contract change ${cardDraftsChange}`);
  // INF-6817 piece 2: a phone lists it, and tells a home that lists it too how long its catch-up took to show.
  const { CATCH_UP_SHOWN: catchUpShownChange } = await runner.import<typeof import("../src/shared/connection.ts")>(join(REPO_ROOT, "src/shared/connection.ts"));
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${catchUpShownChange}.md`))) throw new Error(`No contract change ${catchUpShownChange}`);
  // A phone lists it, and hears its removal as a frame its socket cannot lose.
  const { REMOVAL_NOTICE: removalNoticeChange } = await runner.import<typeof import("../src/shared/connection.ts")>(join(REPO_ROOT, "src/shared/connection.ts"));
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${removalNoticeChange}.md`))) throw new Error(`No contract change ${removalNoticeChange}`);
  // INF-5608 piece 2: a card button on the phone carries its field's photos and notes once its home lists this change,
  // and the phone lists it so a past card keeps what went with its choice.
  const { CHOICE_ATTACHMENTS: choiceAttachmentsChange } = await runner.import<typeof import("../src/shared/choiceCarried.ts")>(join(REPO_ROOT, "src/shared/choiceCarried.ts"));
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${choiceAttachmentsChange}.md`))) throw new Error(`No contract change ${choiceAttachmentsChange}`);
  const { DRAFT_QUIET_MS } = await runner.import<typeof import("../src/renderer/src/app/draftSync.ts")>(join(REPO_ROOT, "src/renderer/src/app/draftSync.ts"));
  const phonePushChange = "phone-push";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${phonePushChange}.md`))) throw new Error(`No contract change ${phonePushChange}`);
  const phonePushWithdrawChange = "phone-push-withdraw";
  // An Android phone hands its FCM registration only to a home that lists this change.
  const phonePushFcmChange = "phone-push-fcm";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${phonePushFcmChange}.md`))) throw new Error(`No contract change ${phonePushFcmChange}`);
  const { PHONE_TAILSCALE_CHANGE } = await runner.import<typeof import("../src/shared/tailscale.ts")>(join(REPO_ROOT, "src/shared/tailscale.ts"));
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${PHONE_TAILSCALE_CHANGE}.md`))) throw new Error(`No contract change ${PHONE_TAILSCALE_CHANGE}`);
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${phonePushWithdrawChange}.md`))) throw new Error(`No contract change ${phonePushWithdrawChange}`);
  // INF-6763's plan, part 3: the phone offers the revert icon and Edit only to a home that lists this change, and
  // keeps them for the same minute the home allows.
  const takeBackChange = "take-back-message";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${takeBackChange}.md`))) throw new Error(`No contract change ${takeBackChange}`);
  // The phone lists it, so its home sends the look's crew grouping, and reads and sets it once its home lists it too.
  const crewGroupingChange = "crew-grouping";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${crewGroupingChange}.md`))) throw new Error(`No contract change ${crewGroupingChange}`);
  const automationSeveralTimesChange = "automation-several-times";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${automationSeveralTimesChange}.md`))) throw new Error(`No contract change ${automationSeveralTimesChange}`);
  // The phone names a rule's id beside its schedule in a preview only to a home that lists it.
  const automationPreviewRuleChange = "automation-preview-rule";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${automationPreviewRuleChange}.md`))) throw new Error(`No contract change ${automationPreviewRuleChange}`);
  // The phone lists it, so its home sends the rules a repository's own files declare, with Apply (docs/project-files.md).
  const projectFileRulesChange = "project-file-rules";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${projectFileRulesChange}.md`))) throw new Error(`No contract change ${projectFileRulesChange}`);
  // The phone lists it because it leaves out its own steps lead for a body holding the host's, so its home sends that body whole.
  const planStepsInBodyChange = "plan-steps-in-body";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${planStepsInBodyChange}.md`))) throw new Error(`No contract change ${planStepsInBodyChange}`);
  // The Android phone hands its scene's settled level only to a home that lists both: the Android device kinds and the event.
  const androidSystemChange = "android-system";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${androidSystemChange}.md`))) throw new Error(`No contract change ${androidSystemChange}`);
  const phoneSceneLevelChange = "phone-scene-level";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${phoneSceneLevelChange}.md`))) throw new Error(`No contract change ${phoneSceneLevelChange}`);
  // The phone asks the own themes' read only of a home that lists this change, and keeps the last list it read.
  const ownThemesChange = "own-themes-worked";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${ownThemesChange}.md`))) throw new Error(`No contract change ${ownThemesChange}`);
  // The phone lists both, so its home sends what the captain sent beside their words: each picture by its record, and
  // each text file by name and size with their typed words apart (docs/composer.md, "Pictures you sent", "Files you sent").
  const sentPicturesChange = "sent-pictures";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${sentPicturesChange}.md`))) throw new Error(`No contract change ${sentPicturesChange}`);
  const sentFilesChange = "sent-files";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${sentFilesChange}.md`))) throw new Error(`No contract change ${sentFilesChange}`);
  // The phone's pickers offer a whole set of pictures per message only to a home that lists this change, and four otherwise.
  const pictureSetsChange = "message-picture-sets";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${pictureSetsChange}.md`))) throw new Error(`No contract change ${pictureSetsChange}`);
  // The phone's Crewmate tab offers Photos only to a home that lists this change, which takes a line of pictures alone.
  const crewmateTabFilesChange = "crewmate-tab-files";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${crewmateTabFilesChange}.md`))) throw new Error(`No contract change ${crewmateTabFilesChange}`);
  // The phone's Crewmate tab names the transcript it holds only to a home that lists this change, which refuses it otherwise.
  const crewmateTranscriptHeldChange = "crewmate-transcript-held";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${crewmateTranscriptHeldChange}.md`))) throw new Error(`No contract change ${crewmateTranscriptHeldChange}`);
  // The phone lists it, so its home answers a moved transcript with the lines from the first one that moved.
  const crewmateTranscriptTailsChange = "crewmate-transcript-tails";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${crewmateTranscriptTailsChange}.md`))) throw new Error(`No contract change ${crewmateTranscriptTailsChange}`);
  // The phone lists it, so its home keeps a past card's files for the captain (docs/ios.md, "Files on a card").
  const pastCardFilesChange = "past-card-files";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${pastCardFilesChange}.md`))) throw new Error(`No contract change ${pastCardFilesChange}`);
  // INF-10525: the phone lists it, so its home asks it to check a move's addresses (`home-move-reach-phone.md`).
  const { HOME_MOVE_REACH_PHONE_CHANGE: homeMoveReachPhoneChange } = await runner.import<typeof import("../src/shared/homeMove.ts")>(join(REPO_ROOT, "src/shared/homeMove.ts"));
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${homeMoveReachPhoneChange}.md`))) throw new Error(`No contract change ${homeMoveReachPhoneChange}`);
  // An address Try it kept goes to a home that keeps one, as a window gives it.
  const homeAddedAddressesChange = "home-added-addresses";
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${homeAddedAddressesChange}.md`))) throw new Error(`No contract change ${homeAddedAddressesChange}`);
  // The port a typed address without one takes, as the computer's Try it gives it (`typedDialAddress`).
  const { CONNECTION_PORT } = await runner.import<typeof import("../src/shared/connection.ts")>(join(REPO_ROOT, "src/shared/connection.ts"));
  const { TAKE_BACK_WINDOW_MS } = await runner.import<typeof import("../src/shared/takeBack.ts")>(join(REPO_ROOT, "src/shared/takeBack.ts"));
  const { PHONE_PUSH_RELAY } = await runner.import<typeof import("../src/shared/phonePush.ts")>(join(REPO_ROOT, "src/shared/phonePush.ts"));
  const { PRIVACY_POLICY_PAGE, DOWNLOADS_PAGE, APP_STORE_PAGE } = await runner.import<typeof import("../src/shared/sitePages.ts")>(join(REPO_ROOT, "src/shared/sitePages.ts"));
  const { FEED_EVENT_TYPES } = await runner.import<typeof import("../src/shared/feed.ts")>(join(REPO_ROOT, "src/shared/feed.ts"));
  const cases = FEED_EVENT_TYPES.map((type) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(type)) throw new Error(`Cannot generate a Swift feed case for ${type}`);
    return `    case \`${type}\` = ${JSON.stringify(type)}`;
  }).join("\n");
  // INF-209's five groups use the Mac's rule, including required actions and starts in flight.
  // A finite table keeps Swift from owning another implementation of that rule.
  const { NOW_GROUPS, NOW_GROUP_TITLES, nowGroupOf } = await runner.import<typeof import("../src/shared/nowPanel.ts")>(join(REPO_ROOT, "src/shared/nowPanel.ts"));
  const statuses = ["open", "active", "done", "dropped"] as const;
  // INF-1517: a minimized card's task (`minimizedCardId`, src/shared/taskWaiting.ts) is the sixth input.
  // INF-2928 piece 1: started work sent back to the backlog (`backlogSince`) is the seventh.
  // INF-8452: a task handed to the first mate (`firstmate` handed) is the eighth.
  const groups = statuses.flatMap((status) => Array.from({ length: 256 }, (_, bits) => nowGroupOf({
    status, ...(bits & 128 ? { firstmate: "handed" } : {}), ...(bits & 64 ? { backlogSince: 1 } : {}),
    minimizedCardId: bits & 32 ? "card" : undefined, kind: bits & 16 ? "work" : "operation",
    requiredAction: bits & 8 ? {} : undefined,
    waitingCardId: bits & 4 ? "card" : null,
    startAttempt: bits & 2 ? { phase: "preparing" } : undefined,
    startPolicy: bits & 1 ? "on-request" : "when-ready", activity: null,
  } as Parameters<typeof nowGroupOf>[0])));
  const groupRows = Array.from({ length: groups.length / 8 }, (_, row) => "        " + groups.slice(row * 8, row * 8 + 8).map((group) => group ? `.${group}` : "nil").join(", ")).join(",\n");
  const groupEnum = `\npublic enum PhoneTaskGroup: String, CaseIterable, Sendable {\n    case ${NOW_GROUPS.join(", ")}\n    public var title: String {\n        switch self {\n${NOW_GROUPS.map((group) => `        case .${group}: ${capitalized(NOW_GROUP_TITLES[group])}`).join("\n")}\n        }\n    }\n    public static func reading(status: String, work: Bool, required: Bool, waiting: Bool, starting: Bool, onRequest: Bool, minimized: Bool = false, backlog: Bool = false, handed: Bool = false) -> Self? {\n        guard let state = ${JSON.stringify(statuses)}.firstIndex(of: status) else { return nil }\n        let bits = (handed ? 128 : 0) + (backlog ? 64 : 0) + (minimized ? 32 : 0) + (work ? 16 : 0) + (required ? 8 : 0) + (waiting ? 4 : 0) + (starting ? 2 : 0) + (onRequest ? 1 : 0)\n        return readings[state * 256 + bits]\n    }\n    private static let readings: [Self?] = [\n${groupRows}\n    ]\n}\n`;
  // A phone reads the scene from a home on this major or later without its change name.
  const { CARD_SEEN_UPDATE_SINCE, FOLDED_INTO_16_SINCE, HOME_UPDATE_FOLDED, MESSAGES_WHILE_READING, PHONE_DIAGNOSTICS_SINCE, SCENE_OBSERVATIONS_SINCE } = await runner.import<typeof import("../src/shared/contractFeatures.ts")>(join(REPO_ROOT, "src/shared/contractFeatures.ts"));
  const { HOME_UPDATE } = await runner.import<typeof import("../src/shared/homeUpdate.ts")>(join(REPO_ROOT, "src/shared/homeUpdate.ts"));
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${HOME_UPDATE}.md`))) throw new Error(`No contract change ${HOME_UPDATE}`);
  // A line in the Mac's own words names that Mac where it says this computer (docs/view.md, "The first mate's own words").
  // The welcome card's title in the phone's language, as the Mac's `wordedTitle` (src/shared/welcome.ts): its body's
  // mark, and the English a saved card keeps, read from the catalog since the marked owner answers marks.
  const { WELCOME_BODY_MARK } = await runner.import<typeof import("../src/shared/welcome.ts")>(join(REPO_ROOT, "src/shared/welcome.ts"));
  const { CARD_WORDS_MARK, SAID_LIST } = await runner.import<typeof import("../src/shared/i18n/said.ts")>(join(REPO_ROOT, "src/shared/i18n/said.ts"));
  const welcomeTitle = (JSON.parse(readFileSync(join(REPO_ROOT, "src/shared/i18n/messages/en/welcome.json"), "utf8")) as Record<string, unknown>).welcomeTitle;
  if (typeof welcomeTitle !== "string") throw new Error("The catalog has no welcomeTitle");
  const { HERE, PLACE_SAID, placesAs } = await runner.import<typeof import("../src/shared/deviceNames.ts")>(join(REPO_ROOT, "src/shared/deviceNames.ts"));
  const text = `// Generated by scripts/generate-phone-contract.ts from docs/contract.json, src/shared/feed.ts, src/shared/deviceNames.ts, src/shared/nowPanel.ts, src/panels/now/words.ts, the task record's word owners, src/shared/pastCard.ts, src/shared/secrets.ts, src/shared/phoneLink.ts, src/shared/contractFeatures.ts, src/shared/homeUpdate.ts, src/shared/takeBack.ts, src/core/secrets/approvals.ts, src/core/secrets/bringCard.ts, src/shared/integrations.ts, src/renderer/src/devices/viewWords.ts, src/core/signInReturns.ts, src/shared/reads.ts, src/shared/personal/manifest.ts, src/shared/phonePush.ts, src/shared/tailscale.ts, src/shared/sitePages.ts, src/shared/cardDrafts.ts, src/shared/choiceCarried.ts, src/shared/connection.ts, src/renderer/src/app/draftSync.ts and the message catalog.\npublic enum PhoneContract {\n    public static let cardCurrentUpdateSeen = "card-current-update-seen"\n    public static let cardCurrentUpdateSeenSince = ${Number(CARD_SEEN_UPDATE_SINCE.split(".")[0])}\n    public static let sceneObservations = "native-scene-observations"\n    public static let sceneObservationsSince = ${Number(SCENE_OBSERVATIONS_SINCE.split(".")[0])}\n    public static let phoneDiagnosticsSince = ${Number(PHONE_DIAGNOSTICS_SINCE.split(".")[0])}\n    public static let foldedInto16Since = ${Number(FOLDED_INTO_16_SINCE.split(".")[0])}\n    public static let version = ${JSON.stringify(contract.protocolVersion)}\n    public static let viewFloor = ${contract.versionRule.viewFloor}\n    public static let pairPath = ${JSON.stringify(contract.connection.pair.path)}\n    public static let connectionPath = ${JSON.stringify(contract.connection.path)}\n    public static let maxFrameBytes = ${contract.connection.maxFrameBytes}\n    public static let frameParts = ${JSON.stringify(partsChange)}\n    public static let cardAnnotations = ${JSON.stringify(annotationsChange)}\n    public static let boardWithoutClosed = ${JSON.stringify(boardWithoutClosedChange)}\n    public static let secretsAsk = ${JSON.stringify(secretsAskChange)}\n    public static let secretsBring = ${JSON.stringify(secretsBringChange)}\n    public static let secretBringCardPrefix = ${JSON.stringify(bringCardPrefix)}\n    public static let cardAnswerSkipped = ${JSON.stringify(answerSkippedChange)}\n    public static let cardAnsweredByCrewmate = ${JSON.stringify(answeredByCrewmateChange)}\n    public static let settingsCurrent = ${JSON.stringify(settingsCurrentChange)}\n    public static let cardDrafts = ${JSON.stringify(cardDraftsChange)}\n    public static let choiceAttachments = ${JSON.stringify(choiceAttachmentsChange)}\n    public static let catchUpShown = ${JSON.stringify(catchUpShownChange)}\n    public static let removalNotice = ${JSON.stringify(removalNoticeChange)}\n    public static let draftQuietMs = ${DRAFT_QUIET_MS}\n    public static let phonePush = ${JSON.stringify(phonePushChange)}\n    public static let phonePushWithdraw = ${JSON.stringify(phonePushWithdrawChange)}\n    public static let phoneTailscale = ${JSON.stringify(PHONE_TAILSCALE_CHANGE)}\n    public static let pushRelay = ${JSON.stringify(PHONE_PUSH_RELAY)}\n    public static let privacyPolicyPage = ${JSON.stringify(PRIVACY_POLICY_PAGE)}\n    public static let downloadsPage = ${JSON.stringify(DOWNLOADS_PAGE)}\n    public static let appStorePage = ${JSON.stringify(APP_STORE_PAGE)}\n    public static let messagesWhileReading = ${JSON.stringify(MESSAGES_WHILE_READING)}\n    public static let homeUpdate = ${JSON.stringify(HOME_UPDATE)}\n    public static let homeUpdateFolded = ${HOME_UPDATE_FOLDED}\n    public static let takeBackMessage = ${JSON.stringify(takeBackChange)}\n    public static let ownThemesWorked = ${JSON.stringify(ownThemesChange)}\n    public static let crewGrouping = ${JSON.stringify(crewGroupingChange)}\n    public static let automationSeveralTimes = ${JSON.stringify(automationSeveralTimesChange)}\n    public static let automationPreviewRule = ${JSON.stringify(automationPreviewRuleChange)}\n    public static let projectFileRules = ${JSON.stringify(projectFileRulesChange)}\n    public static let sentPictures = ${JSON.stringify(sentPicturesChange)}\n    public static let sentFiles = ${JSON.stringify(sentFilesChange)}\n    public static let pictureSets = ${JSON.stringify(pictureSetsChange)}\n    public static let crewmateTabFiles = ${JSON.stringify(crewmateTabFilesChange)}\n    public static let crewmateTranscriptHeld = ${JSON.stringify(crewmateTranscriptHeldChange)}\n    public static let crewmateTranscriptTails = ${JSON.stringify(crewmateTranscriptTailsChange)}\n    public static let pastCardFiles = ${JSON.stringify(pastCardFilesChange)}\n    public static let homeMoveReachPhone = ${JSON.stringify(homeMoveReachPhoneChange)}\n    public static let connectionPort = ${CONNECTION_PORT}\n    public static let homeAddedAddresses = ${JSON.stringify(homeAddedAddressesChange)}\n    public static let planStepsInBody = ${JSON.stringify(planStepsInBodyChange)}\n    public static let takeBackWindowMs: Double = ${TAKE_BACK_WINDOW_MS}\n    public static let cards = ${JSON.stringify(reads.cards)}\n    public static let feed = ${JSON.stringify(reads.feed)}\n    public static let hereWords = ${JSON.stringify([HERE.This, HERE.this])}\n    public static let placeThis = ${JSON.stringify(PLACE_SAID.this.m)}\n    public static let placeHere = ${JSON.stringify(PLACE_SAID.here.m)}\n    public static let welcomeBodyMark = ${JSON.stringify(WELCOME_BODY_MARK)}\n    public static let welcomeTitle = ${JSON.stringify(welcomeTitle)}\n    public static let cardWordsMark = ${JSON.stringify(CARD_WORDS_MARK)}\n    public static let saidList = ${JSON.stringify(SAID_LIST)}\n    public static let placeOn = ${JSON.stringify((placesAs({ m: "x", a: { place: PLACE_SAID.here } }, "N").a?.place as { m: string }).m)}\n}\n\nenum FeedChange: String {\n${cases}\n}\n`;
  // INF-499 #2: past-card attribution uses the shared wording owner for every published ending.
  const { pastEndingWords } = await runner.import<typeof import("../src/shared/pastCard.ts")>(join(REPO_ROOT, "src/shared/pastCard.ts"));
  const catalog = await runner.import<typeof import("../src/shared/i18n/messages.generated.ts")>(join(REPO_ROOT, "src/shared/i18n/messages.generated.ts"));
  type Ending = Parameters<typeof pastEndingWords>[0];
  const ending = contract.requests["inf:cards:past"].response.anyOf.find((part: { type: string }) => part.type === "object").properties.ending.properties;
  const endingCases = ending.how.enum.map((how: Ending["how"]) => {
    const variants = new Map<string, string[]>();
    for (const by of ending.by.enum as NonNullable<Ending["by"]>[]) {
      const words = pastEndingWords({ how, by, at: 0, label: "{label}" });
      variants.set(words, [...(variants.get(words) ?? []), by]);
    }
    const fallback = pastEndingWords({ how, at: 0, label: "{label}" });
    return [...variants].sort(([left], [right]) => Number(left === fallback) - Number(right === fallback)).map(([words, authors]) => {
      const match = words === fallback ? `(${JSON.stringify(how)}, _)` : authors.map((by) => `(${JSON.stringify(how)}, ${JSON.stringify(by)})`).join(", ");
      return `        case ${match}: ${swiftWords(words, words.includes("{label}") ? { "{label}": "label" } : {})}`;
    }).join("\n");
  }).join("\n");
  const pastWords = `\npublic enum PhonePastEnding {\n    public static func words(_ ending: PhoneJSON) -> String {\n        let label = ending["label"].text ?? ${swiftWords(catalog.pastEndingAnOption())}\n        return switch (ending["how"].text ?? "unknown", ending["by"].text ?? "captain") {\n${endingCases}\n        default: ${swiftWords(pastEndingWords({ how: "unknown", at: 0 }))}\n        }\n    }\n}\n`;
  // INF-1183: the fixed commands a phone runs over SSH come from the home's door owner, never a native copy.
  const link = await runner.import<typeof import("../src/shared/phoneLink.ts")>(join(REPO_ROOT, "src/shared/phoneLink.ts"));
  const sshCommands = `\npublic enum PhoneSSHCommand {\n    public static let header = ${JSON.stringify(link.PHONE_LINK_HEADER)}\n    public static let version = ${JSON.stringify(link.PHONE_LINK_VERSION)}\n    public static let link = ${JSON.stringify(link.PHONE_LINK_COMMAND)}\n    public static let placeKey = ${JSON.stringify(link.PHONE_PLACE_KEY_COMMAND)}\n    public static let placed = ${JSON.stringify(link.PHONE_KEY_PLACED)}\n    public static let notOpen = ${JSON.stringify(link.PHONE_LINK_NONE.notOpen)}\n    public static let tooOld = ${JSON.stringify(link.PHONE_LINK_NONE.tooOld)}\n    public static let noCurl = ${JSON.stringify(link.PHONE_LINK_NONE.noCurl)}\n}\n`;
  // INF-7045's plan, part 2: what counts as an address in a thread reply, and which addresses a card opens, as the
  // computer's linkify.ts holds them; the phone's PhoneLinkedWords keeps the twin of its trimming and opener logic.
  const linkify = await runner.import<typeof import("../src/shared/linkify.ts")>(join(REPO_ROOT, "src/shared/linkify.ts"));
  const closers = Object.entries(linkify.URL_CLOSERS).map(([close, open]) => `${JSON.stringify(close)}: ${JSON.stringify(open)}`).join(", ");
  const addressRule = `\npublic enum PhoneAddressRule {\n    public static let pattern = ${JSON.stringify(linkify.URL_IN_TEXT)}\n    public static let trailing = ${JSON.stringify(linkify.URL_TRAILING_PUNCTUATION)}\n    public static let closers: [Character: Character] = [${closers}]\n    public static let loopbackHosts = ${JSON.stringify(linkify.LOOPBACK_HOSTS)}\n    public static let localhostSuffix = ${JSON.stringify(linkify.LOCALHOST_SUFFIX)}\n    public static let openMax = ${linkify.OPEN_EXTERNAL_HREF_MAX}\n}\n`;
  // INF-2928 piece 1: a Tasks row's dim word, its reach and its header's counts, in the Mac's own words (src/panels/now/words.ts).
  const rowWords = await runner.import<typeof import("../src/panels/now/words.ts")>(join(REPO_ROOT, "src/panels/now/words.ts"));
  const rowWordsEnum = `\npublic enum PhoneTaskRowWords {\n${Object.entries(rowWords.ROW_WORDS).map(([name, words]) => `    public static let ${name} = ${swiftWords(words)}`).join("\n")}\n${Object.entries(rowWords.ROW_REACH_WORDS).map(([name, words]) => `    public static let reach${name.charAt(0).toUpperCase() + name.slice(1)} = ${swiftWords(words)}`).join("\n")}\n    public static let earlier = ${capitalized(rowWords.EARLIER_LABEL)}\n    public static let pinned = ${capitalized(rowWords.PINNED_LABEL)}\n    public static let start = ${swiftWords(rowWords.ROW_START_LABEL)}\n    public static let tryAgain = ${swiftWords(rowWords.ROW_TRY_AGAIN_LABEL)}\n    public static func foundOn(_ key: String) -> String { ${swiftWords(rowWords.foundOnWords("INF-7"), { "INF-7": "key" })} }\n    public static func newCount(_ count: Int) -> String { ${swiftWords(rowWords.newCountWords(7), { 7: "count" })} }\n    public static func failedCount(_ count: Int) -> String { ${swiftWords(rowWords.failedCountWords(7), { 7: "count" })} }\n}\n`;
  // INF-2928 piece 3: the task board's menu and its asks name their moves in these words (src/panels/now/boardMoves.ts).
  const boardMoves = await runner.import<{ QUEUE_LABEL: string; UNQUEUE_LABEL: string; START_LABEL: string; START_NOW_LABEL: string;
    STARTED_BACKLOG_TEXT: string; PIN_DETAIL: string; UNPIN_DETAIL: string }>(join(REPO_ROOT, "src/panels/now/boardMoves.ts"));
  // INF-3127: Pin and Unpin, the board menu's and the row's own words (src/shared/taskPin.ts).
  const pinWords = await runner.import<typeof import("../src/shared/taskPin.ts")>(join(REPO_ROOT, "src/shared/taskPin.ts"));
  const rowMoveWordsEnum = `\npublic enum PhoneRowMoveWords {\n    public static let queue = ${swiftWords(boardMoves.QUEUE_LABEL)}\n    public static let unqueue = ${swiftWords(boardMoves.UNQUEUE_LABEL)}\n    public static let start = ${swiftWords(boardMoves.START_LABEL)}\n    public static let startNow = ${swiftWords(boardMoves.START_NOW_LABEL)}\n    public static let startedBacklog = ${swiftWords(boardMoves.STARTED_BACKLOG_TEXT)}\n    public static let pin = ${swiftWords(pinWords.PIN_WORDS.pin)}\n    public static let unpin = ${swiftWords(pinWords.PIN_WORDS.unpin)}\n    public static let pinDetail = ${swiftWords(boardMoves.PIN_DETAIL)}\n    public static let unpinDetail = ${swiftWords(boardMoves.UNPIN_DETAIL)}\n}\n`;
  // INF-2935 (INF-2928 piece 2): the task record's own words on the Mac - its tabs, its bar's buttons, Drop task's
  // question, the Crewmate tab's status line and the More row's policies - from their owners.
  const bar = await runner.import<typeof import("../src/shared/recordBar.ts")>(join(REPO_ROOT, "src/shared/recordBar.ts"));
  const drop = await runner.import<typeof import("../src/shared/recordDrop.ts")>(join(REPO_ROOT, "src/shared/recordDrop.ts"));
  const tabWords = await runner.import<typeof import("../src/shared/taskBrowser.ts")>(join(REPO_ROOT, "src/shared/taskBrowser.ts"));
  const crewWords = await runner.import<typeof import("../src/shared/crewTranscript.ts")>(join(REPO_ROOT, "src/shared/crewTranscript.ts"));
  const policyWords = await runner.import<typeof import("../src/shared/taskPolicies.ts")>(join(REPO_ROOT, "src/shared/taskPolicies.ts"));
  const { RIGOR_LABELS } = await runner.import<typeof import("../src/shared/vocabulary.ts")>(join(REPO_ROOT, "src/shared/vocabulary.ts"));
  const swiftTable = (record: Readonly<Record<string, string>>) => `[${Object.entries(record).map(([key, words]) => `${JSON.stringify(key)}: ${swiftWords(words)}`).join(", ")}]`;
  const crewNames = ["working", "stop", "stopping", "idle", "waiting", "paused", "closed", "field", "placeholderWorking",
    "placeholderIdle", "empty", "unreadable", "brief", "firstmate", "app"] as const;
  const recordWordsEnum = `\npublic enum PhoneRecordWords {\n    public static let info = ${swiftWords(tabWords.INFO_TAB_LABEL)}\n    public static let cards = ${swiftWords(tabWords.CARDS_TAB_LABEL)}\n    public static let activity = ${swiftWords(tabWords.ACTIVITY_TAB_LABEL)}\n    public static let crewmate = ${swiftWords(crewWords.CREWMATE_TAB_LABEL)}\n    public static let next = ${swiftTable(bar.RECORD_NEXT_LABELS)}\n    public static let dropTask = ${swiftWords(drop.DROP_TASK_LABEL)}\n    public static let dropCancel = ${swiftWords(drop.DROP_CANCEL_LABEL)}\n    public static let dropReviewStale = ${swiftWords(drop.DROP_REVIEW_STALE)}\n${crewNames.map((name) => `    public static let crew${name.charAt(0).toUpperCase() + name.slice(1)} = ${swiftWords(crewWords.CREWMATE_WORDS[name])}`).join("\n")}\n    public static let care = ${swiftTable(RIGOR_LABELS)}\n    public static let policyDelivery = ${swiftTable(policyWords.POLICY_LABELS.delivery)}\n    public static let policyMergesOn = ${swiftWords(policyWords.POLICY_LABELS.merging.on)}\n    public static let policyMergesOff = ${swiftWords(policyWords.POLICY_LABELS.merging.off)}\n    public static let policySource = ${swiftTable(policyWords.POLICY_LABELS.source)}\n    public static let policyHelper = ${swiftWords(policyWords.POLICY_LABELS.helper)}\n    public static let policyCareBound = ${swiftWords(policyWords.POLICY_LABELS.careBound)}\n}\n`;
  const cardWords = await phoneCardWords(runner);
  const wordsPath = join(REPO_ROOT, "ios/Infinitary/InfinitaryApp/PhoneCardWords.generated.swift");
  if (process.argv.includes("--check")) {
    if (readFileSync(wordsPath, "utf8") !== cardWords) throw staleGeneratedFile(relative(REPO_ROOT, wordsPath), "node scripts/generate-phone-contract.ts");
  } else writeFileSync(wordsPath, cardWords);
  // The bytes a phone signs come from the verifier's own layout, so the order has one owner.
  const { DECISION_FORMAT, DECISION_BINDINGS, DECISION_ALLOW, DECISION_ALLOW_TASK, ROWS_DECISION_FORMAT, ROWS_DECISION_TASK, ROWS_DECISION_HEAD, ROWS_DECISION_USE } = await runner.import<typeof import("../src/core/secrets/approvals.ts")>(join(REPO_ROOT, "src/core/secrets/approvals.ts"));
  const decisionTypes: Record<(typeof DECISION_BINDINGS)[number], string> = {
    home: "String", device: "String", generation: "Int", request: "String", digest: "String", nonce: "String", expires: "Int64",
  };
  const decisionParameters = DECISION_BINDINGS.map((binding) => `${binding}: ${decisionTypes[binding]}`).join(", ");
  const decisionLines = DECISION_BINDINGS.map((binding) => `${JSON.stringify(`${binding}:`).slice(0, -1)}\\(${binding})"`).join(", ");
  // One signature over a shared card's ticked rows (INF-10968's plan, part 2): the same owner's head and per-use layout.
  const rowsHead = ROWS_DECISION_HEAD.map((binding) => `${JSON.stringify(`${binding}:`).slice(0, -1)}\\(${binding})"`).join(", ");
  const rowsUse = ROWS_DECISION_USE.map((binding) => `${JSON.stringify(`${binding}:`).slice(0, -1)}\\($0.${binding})"`).join(", ");
  const rowsTuple = ROWS_DECISION_USE.map((binding) => `${binding}: ${decisionTypes[binding]}`).join(", ");
  const rowsHeadParameters = ROWS_DECISION_HEAD.map((binding) => `${binding}: ${decisionTypes[binding]}`).join(", ");
  // The approval card's own words, so the phone's Allow and Deny read as the Mac's.
  const { SECRETS_WORDS, SECRET_ROW_FIELD, SECRET_ROW_VALUE } = await runner.import<typeof import("../src/shared/secrets.ts")>(join(REPO_ROOT, "src/shared/secrets.ts"));
  const decision = `\npublic enum PhoneDecision {\n    public static let format = ${JSON.stringify(DECISION_FORMAT)}\n    public static let allow = ${JSON.stringify(DECISION_ALLOW)}\n    public static let allowWords = ${swiftWords(SECRETS_WORDS.once)}\n    public static let denyWords = ${swiftWords(SECRETS_WORDS.deny)}\n    /// A shared Secrets card's row box: its answer name is this prefix and the use's request, ticked when it holds \`rowValue\`.\n    public static let rowField = ${JSON.stringify(SECRET_ROW_FIELD)}\n    public static let rowValue = ${JSON.stringify(SECRET_ROW_VALUE)}\n    /// The exact bytes the home's verifier checks, one binding per line in its order.\n    public static func message(${decisionParameters}) -> String {\n        [format, ${decisionLines}, allow].joined(separator: "\\n")\n    }\n    /// The first line of one signature over a shared card's ticked rows.\n    public static let rowsFormat = ${JSON.stringify(ROWS_DECISION_FORMAT)}\n    /// What the computer lists beside \`rowsFormat\` when it reads the same list signed as Allow for this task.\n    public static let taskFormat = ${JSON.stringify(ROWS_DECISION_TASK)}\n    /// The last line of a list signed as Allow for this task: each use runs and its task holds the allowance.\n    public static let allowTask = ${JSON.stringify(DECISION_ALLOW_TASK)}\n    /// The exact bytes the home's verifier checks for several uses: the head's lines, their count, then each use's lines in order, then \`allow\`, or \`allowTask\` with \`task\`.\n    public static func rowsMessage(${rowsHeadParameters}, uses: [(${rowsTuple})], task: Bool = false) -> String {\n        ([rowsFormat, ${rowsHead}, "uses:\\(uses.count)"] + uses.flatMap { [${rowsUse}] } + [task ? allowTask : allow]).joined(separator: "\\n")\n    }\n}\n`;
  // INF-3454's phone part: Google's notice, its waiting words and the pasted return say what the Mac's Settings says,
  // and the phone lists the same contract change before a sign-in's return may cross (docs/ios.md, "Google in Settings").
  for (const push of ["inf:app:sign-in-page", "inf:app:sign-in-ended"]) {
    if (!contract.pushes[push]) throw new Error(`The phone cannot hear ${push}`);
  }
  const { SIGN_IN_RETURN } = await runner.import<typeof import("../src/core/signInReturns.ts")>(join(REPO_ROOT, "src/core/signInReturns.ts"));
  const integrationWords = await runner.import<typeof import("../src/shared/integrations.ts")>(join(REPO_ROOT, "src/shared/integrations.ts"));
  const view = await runner.import<typeof import("../src/renderer/src/devices/viewWords.ts")>(join(REPO_ROOT, "src/renderer/src/devices/viewWords.ts"));
  const notice = integrationWords.INTEGRATION_NOTICES.google;
  if (!notice) throw new Error("Google has no notice to show");
  const google = integrationWords.INTEGRATION_KIND_NAMES.google;
  const sampleMac = { name: "{mac}" } as Parameters<typeof view.googleUpdateThereWords>[0];
  // The notice keeps the English Google reviewed; the words around it come from the catalog.
  const noticeGroups = notice.groups.map((group) => `        .init(heading: ${JSON.stringify(group.heading)}, items: [${group.items.map((item) => `.init(name: ${item.name ? JSON.stringify(item.name) : "nil"}, text: ${JSON.stringify(item.text)})`).join(", ")}])`).join(",\n");
  const googleWords = `\npublic enum PhoneGoogleWords {\n    public static let signInReturn = ${JSON.stringify(SIGN_IN_RETURN)}\n    public static let setupPage = ${JSON.stringify(integrationWords.GOOGLE_CLIENT_SETUP_PAGE)}\n    public static let clientFileBytes = ${integrationWords.integrationClientFileSchema.maxLength}\n    /// Seconds between the computer's follow-up checks after a check that finds Google refusing (\`GOOGLE_FOLLOW_UP_WAITS_MS\`).\n    public static let followUpWaits: [Double] = [${integrationWords.GOOGLE_FOLLOW_UP_WAITS_MS.map((ms) => ms / 1000).join(", ")}]\n    public static let kind = "google"\n    public static let name = ${JSON.stringify(google)}\n    public struct Item: Sendable { public let name: String?; public let text: String }\n    public struct Group: Sendable { public let heading: String; public let items: [Item] }\n    public static let noticeTitle = ${JSON.stringify(notice.title)}\n    public static let noticeLead = ${JSON.stringify(notice.lead)}\n    public static let noticeGroups: [Group] = [\n${noticeGroups}\n    ]\n    public static let noticeClosing = ${JSON.stringify(notice.closing)}\n    public static let accept = ${JSON.stringify(notice.accept)}\n    public static let cancel = ${JSON.stringify(notice.cancel)}\n    public static let waiting = ${swiftWords(integrationWords.INTEGRATIONS_BROWSER_SIGN_IN_WORDS.waiting(google), { [google]: "name" })}\n    public static let again = ${swiftWords(integrationWords.INTEGRATIONS_BROWSER_SIGN_IN_WORDS.again)}\n    public static let stop = ${swiftWords(integrationWords.INTEGRATIONS_BROWSER_SIGN_IN_WORDS.cancel)}\n    public static let pasteLead = ${swiftWords(view.RETURN_PASTE_WORDS.lead(google), { [google]: "name" })}\n    public static let pasteLabel = ${swiftWords(view.RETURN_PASTE_WORDS.label(google), { [google]: "name" })}\n    public static let pastePlaceholder = ${swiftWords(view.RETURN_PASTE_WORDS.placeholder)}\n    public static let pasteRefused = ${swiftWords(view.RETURN_PASTE_WORDS.refused)}\n    public static func send(_ mac: String) -> String { ${swiftWords(view.RETURN_PASTE_WORDS.send(sampleMac), { "{mac}": "mac" })} }\n    public static func updateThere(_ mac: String) -> String { ${swiftWords(view.googleUpdateThereWords(sampleMac), { "{mac}": "mac" })} }\n}\n`;
  // INF-3830 piece 2: the channels a panel on the phone may ask for and hear, from the read catalog every panel reads
  // through and the requests the desktop's panel host sends (docs/ios.md, "Panels"). Native code passes no other.
  const panelsChange = "panels-on-the-phone";
  // INF-6295 piece A: the app's own panels the computer shows, which a computer that lists this change answers.
  const appPanelsChange = "app-panels-on-the-phone";
  // A computer that lists this change takes a panel's setting change and task moves from the phone.
  const settingsChange = "panel-settings-from-a-view";
  for (const change of [appPanelsChange, settingsChange]) {
    if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${change}.md`))) throw new Error(`No contract change ${change}`);
  }
  const { readCatalog } = await runner.import<typeof import("../src/shared/reads.ts")>(join(REPO_ROOT, "src/shared/reads.ts"));
  type Invalidation = { pushes?: readonly string[]; valueFromPush?: string; deltaFromPush?: { channel: string } };
  const reading = Object.values(readCatalog) as unknown as { channel: string; invalidate: Invalidation }[];
  const panelHostRequests = ["inf:plugins:invoke", "inf:plugins:db", "inf:plugins:integrations", "inf:plugins:fetch",
    "inf:plugins:retry", "inf:plugins:update", "inf:plugins:ask-again", "inf:plugins:ask-firstmate", "inf:plugins:library", "inf:plugins:files", "inf:plugins:personal:list", "inf:shell:preferences", "inf:cards:list",
    "inf:plugins:app-panels", "inf:plugins:app-panel-files",
    // The captain's own panel's `files.show`: native code reads the kept file a piece at a time into the system viewer.
    "inf:plugins:kept-file",
    // A panel's granted setting change, once the computer takes it from a view (`panel-settings-from-a-view`), and the
    // task moves and pins of a panel that moves tasks, each sent only on the captain's own tap in the panel's page
    // (panelHost.ts).
    "inf:plugins:settings:change", "inf:task:run", "inf:task:pin"];
  // A read only the computer's own window may ask, such as Observe's, stays out: the phone could never be answered.
  const panelChannels = [...new Set([...reading.map((read) => read.channel), ...panelHostRequests])]
    .filter((channel) => contract.requests[channel]?.reach === "views" || panelHostRequests.includes(channel)).sort();
  for (const channel of panelChannels) {
    if (contract.requests[channel]?.reach !== "views") throw new Error(`The phone cannot ask ${channel}`);
  }
  const panelPushes = [...new Set(["inf:event", "inf:cards", "inf:plugins:db", "inf:plugins:personal", "inf:plugins:app-panels", "inf:shell:preferences",
    ...reading.flatMap((read) => [...(read.invalidate.pushes ?? []), ...(read.invalidate.valueFromPush ? [read.invalidate.valueFromPush] : []),
      ...(read.invalidate.deltaFromPush ? [read.invalidate.deltaFromPush.channel] : [])])])].sort();
  for (const push of panelPushes) if (!contract.pushes[push]) throw new Error(`The phone cannot hear ${push}`);
  // INF-5531 piece 2: the channels a crewmate card's page may ask, the reads a card may declare (a custom panel's
  // list and the record's views) and the cards its board and task reads are presented against. Never a change, a
  // panel's own store, files or background work.
  const { PANEL_READ_NAMES } = await runner.import<typeof import("../src/shared/personal/manifest.ts")>(join(REPO_ROOT, "src/shared/personal/manifest.ts"));
  const readsByName = readCatalog as unknown as Record<string, { channel: string }>;
  const cardReadChannels = [...new Set([...[...PANEL_READ_NAMES, "sql"].map((name) => readsByName[name]!.channel), "inf:cards:list"])].sort();
  for (const channel of cardReadChannels) {
    if (!panelChannels.includes(channel) || contract.requests[channel]?.effect === "change") throw new Error(`A card on the phone cannot ask ${channel}`);
  }
  // The granted settings a panel's page on the phone is handed: those that live with the first mate (`shared`). A
  // window's own look, layout or update is a computer window's, and the rest stay with the first mate's computer.
  const { PANEL_CHANGES } = await runner.import<typeof import("../src/shared/panelChanges.ts")>(join(REPO_ROOT, "src/shared/panelChanges.ts"));
  const { panelChangePlace } = await runner.import<typeof import("../src/shared/panelChangePlace.ts")>(join(REPO_ROOT, "src/shared/panelChangePlace.ts"));
  const sharedChanges = Object.keys(PANEL_CHANGES).filter((action) => panelChangePlace(action) === "shared").sort();
  if (sharedChanges.length === 0) throw new Error("No setting a panel may change lives with the first mate");
  const caseName = (channel: string) => channel.replace(/^inf:/, "").replace(/[:-]([a-z])/g, (_, letter: string) => letter.toUpperCase());
  const panelCases = panelChannels.map((channel) => `    case \`${caseName(channel)}\` = ${JSON.stringify(channel)}`).join("\n");
  const panelChanges = panelChannels.filter((channel) => contract.requests[channel].effect === "change").map((channel) => `.${caseName(channel)}`).join(", ");
  // INF-3830 piece 3: a panel's cards on Home and its header's buttons keep the desktop's bounds and icons.
  const cardBounds = await runner.import<typeof import("../src/shared/plugins/panelCards.ts")>(join(REPO_ROOT, "src/shared/plugins/panelCards.ts"));
  const panelCardWords = `    public static let openCardsMax = ${cardBounds.PANEL_OPEN_CARDS_MAX}\n    public static let defaultCardWidth = ${JSON.stringify(cardBounds.DEFAULT_PANEL_CARD_WIDTH)}\n    public static let defaultCardHeight = ${JSON.stringify(cardBounds.DEFAULT_PANEL_CARD_HEIGHT)}\n    public static let headerIcons = [${cardBounds.PANEL_HEADER_ICONS.map((icon) => JSON.stringify(icon)).join(", ")}]\n`;
  const panelEnum = `\npublic enum PhonePanelRequest: String, Sendable, CaseIterable {\n${panelCases}\n    public var changes: Bool {\n        switch self { case ${panelChanges}: true; default: false }\n    }\n    /// The pushes a panel's page hears: what its reads re-read on, and its store's and the panel list's own.\n    public static let pushes: Set<String> = [${panelPushes.map((push) => JSON.stringify(push)).join(", ")}]\n    /// The asks a crewmate card's page may make for its live reads: only reads, never a panel's store, files or work.\n    public static let cardReads: Set<PhonePanelRequest> = [${cardReadChannels.map((channel) => `.${caseName(channel)}`).join(", ")}]\n    public static let change = ${JSON.stringify(panelsChange)}\n    public static let appPanelsChange = ${JSON.stringify(appPanelsChange)}\n    public static let settingsChange = ${JSON.stringify(settingsChange)}\n    /// The settings a panel may be granted that a phone may change: those that live with the first mate.\n    public static let sharedChanges: Set<String> = [${sharedChanges.map((action) => JSON.stringify(action)).join(", ")}]\n}\n\npublic enum PhonePanelWords {\n    public static let retry = ${swiftWords(catalog.panelRetry())}\n    public static let unresponsive = ${swiftWords(catalog.panelUnresponsiveLine())}\n    public static func couldNotOpen(_ failure: String) -> String { ${swiftWords(catalog.panelCouldNotOpen({ failure: "{failure}" }), { "{failure}": "failure" })} }\n${panelCardWords}}\n`;
  const path = join(REPO_ROOT, "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneContract.generated.swift");
  // INF-4207 piece 9: taking over from the phone (docs/devices.md, "Taking over from a phone"; src/shared/standbyPhone.ts).
  const standbyPhone = await runner.import<typeof import("../src/shared/standbyPhone.ts")>(join(REPO_ROOT, "src/shared/standbyPhone.ts"));
  const { HOME_ROUTES_LIVE } = await runner.import<typeof import("../src/shared/standby.ts")>(join(REPO_ROOT, "src/shared/standby.ts"));
  if (!existsSync(join(REPO_ROOT, `src/shared/contract-changes/${standbyPhone.STANDBY_PHONE_CHANGE}.md`))) throw new Error(`No contract change ${standbyPhone.STANDBY_PHONE_CHANGE}`);
  const standbyEnum = `\npublic enum PhoneStandbyContract {\n    public static let change = ${JSON.stringify(standbyPhone.STANDBY_PHONE_CHANGE)}\n    public static let path = ${JSON.stringify(standbyPhone.STANDBY_PHONE_PATH)}\n    public static let maxFrameBytes = ${standbyPhone.STANDBY_PHONE_FRAME_BYTES}\n    public static let offer = ${JSON.stringify(standbyPhone.STANDBY_PHONE_OFFER)}\n    public static let takeOver = ${JSON.stringify(standbyPhone.STANDBY_PHONE_TAKE_OVER)}\n    public static let routes = ${JSON.stringify(HOME_ROUTES_LIVE)}\n}\n`;
  const generated = text + cardEnum + requestEnum + limits + groupEnum + rowWordsEnum + rowMoveWordsEnum + recordWordsEnum + pastWords + sshCommands + addressRule + diagnosticsEnum + decision + googleWords + panelEnum + standbyEnum;
  if (process.argv.includes("--check")) {
    if (readFileSync(path, "utf8") !== generated) throw staleGeneratedFile(relative(REPO_ROOT, path), "node scripts/generate-phone-contract.ts");
  } else writeFileSync(path, generated);

  // The Android kit's twin of the same file (docs/android-build.md, "Generated files"). A word is a getter, never a
  // stored value: Android changes the app's language without a new process, and a getter words it again each read.
  const ktWords = (words: string, samples?: Record<string, string>) => kotlinWords(words, samples);
  const ktCapitalized = (words: string) =>
    isMarked(words) ? `PhoneWords.sentence(${ktWords(words)})` : kt(words.charAt(0).toUpperCase() + words.slice(1));
  const ktConst = (name: string, value: string | number) =>
    `    const val ${name} = ${typeof value === "number" ? value : kt(value)}`;
  const ktWord = (name: string, words: string) => `    val ${name}: String\n        get() = ${words}`;
  const ktContract = [
    "object PhoneContract {",
    ktConst("cardCurrentUpdateSeen", "card-current-update-seen"),
    ktConst("cardCurrentUpdateSeenSince", Number(CARD_SEEN_UPDATE_SINCE.split(".")[0])),
    ktConst("sceneObservations", "native-scene-observations"),
    ktConst("sceneObservationsSince", Number(SCENE_OBSERVATIONS_SINCE.split(".")[0])),
    ktConst("phoneDiagnosticsSince", Number(PHONE_DIAGNOSTICS_SINCE.split(".")[0])),
    ktConst("foldedInto16Since", Number(FOLDED_INTO_16_SINCE.split(".")[0])),
    ktConst("version", contract.protocolVersion),
    ktConst("viewFloor", contract.versionRule.viewFloor),
    ktConst("pairPath", contract.connection.pair.path),
    ktConst("connectionPath", contract.connection.path),
    ktConst("maxFrameBytes", contract.connection.maxFrameBytes),
    ...Object.entries({
      frameParts: partsChange, cardAnnotations: annotationsChange, boardWithoutClosed: boardWithoutClosedChange,
      secretsAsk: secretsAskChange, secretsBring: secretsBringChange, secretBringCardPrefix: bringCardPrefix,
      cardAnswerSkipped: answerSkippedChange, cardAnsweredByCrewmate: answeredByCrewmateChange, settingsCurrent: settingsCurrentChange,
      cardDrafts: cardDraftsChange, choiceAttachments: choiceAttachmentsChange, catchUpShown: catchUpShownChange,
      removalNotice: removalNoticeChange,
    }).map(([name, value]) => ktConst(name, value)),
    ktConst("draftQuietMs", DRAFT_QUIET_MS),
    ...Object.entries({
      phonePush: phonePushChange, phonePushWithdraw: phonePushWithdrawChange, phonePushFcm: phonePushFcmChange,
      phoneTailscale: PHONE_TAILSCALE_CHANGE,
      pushRelay: PHONE_PUSH_RELAY,
      privacyPolicyPage: PRIVACY_POLICY_PAGE, downloadsPage: DOWNLOADS_PAGE, appStorePage: APP_STORE_PAGE,
      messagesWhileReading: MESSAGES_WHILE_READING, homeUpdate: HOME_UPDATE,
    }).map(([name, value]) => ktConst(name, value)),
    ktConst("homeUpdateFolded", HOME_UPDATE_FOLDED),
    ...Object.entries({
      takeBackMessage: takeBackChange, ownThemesWorked: ownThemesChange, crewGrouping: crewGroupingChange,
      automationSeveralTimes: automationSeveralTimesChange, automationPreviewRule: automationPreviewRuleChange,
      projectFileRules: projectFileRulesChange, sentPictures: sentPicturesChange, sentFiles: sentFilesChange,
      pictureSets: pictureSetsChange, crewmateTabFiles: crewmateTabFilesChange,
      crewmateTranscriptHeld: crewmateTranscriptHeldChange, crewmateTranscriptTails: crewmateTranscriptTailsChange,
      pastCardFiles: pastCardFilesChange,
      planStepsInBody: planStepsInBodyChange,
      androidSystem: androidSystemChange, phoneSceneLevel: phoneSceneLevelChange,
    }).map(([name, value]) => ktConst(name, value)),
    `    const val takeBackWindowMs: Double = ${ktDouble(TAKE_BACK_WINDOW_MS)}`,
    ktConst("cards", reads.cards),
    ktConst("feed", reads.feed),
    `    val hereWords = ${ktStrings([HERE.This, HERE.this])}`,
    ktConst("placeThis", PLACE_SAID.this.m),
    ktConst("placeHere", PLACE_SAID.here.m),
    ktConst("welcomeBodyMark", WELCOME_BODY_MARK),
    ktConst("welcomeTitle", welcomeTitle),
    ktConst("cardWordsMark", CARD_WORDS_MARK),
    ktConst("saidList", SAID_LIST),
    ktConst("placeOn", (placesAs({ m: "x", a: { place: PLACE_SAID.here } }, "N").a?.place as { m: string }).m),
    "}",
  ].join("\n");
  const ktFeed = ktEnum("FeedChange", FEED_EVENT_TYPES.map((type) => [type, type] as const));
  const ktRequests = ktEnum("PhoneRequest", Object.entries(requests), {
    changes: Object.entries(requests).filter(([, channel]) => contract.requests[channel].effect === "change").map(([name]) => name),
  });
  const ktCardRequests = ktEnum("PhoneCardRequest", Object.entries(cardRequests), {
    changes: Object.entries(cardRequests).filter(([, channel]) => contract.requests[channel].effect === "change").map(([name]) => name),
  });
  const ktLimits = `\nobject PhoneLimits {\n${[
    ["images", TURN_IMAGES_MAX], ["messagePictures", MESSAGE_PICTURES_MAX_BYTES],
    ["imageBase64", imageSchema.images.items.properties.data.maxLength], ["text", imageSchema.text.maxLength],
    ["steer", contract.requests[requests.steer].request.prefixItems[1].maxLength],
    ["reply", contract.requests["inf:cards:reply"].request.prefixItems[1].anyOf.find((part: { type: string }) => part.type === "object").properties.text.maxLength],
  ].map(([name, value]) => ktConst(name as string, value as number)).join("\n")}\n}\n`;
  const ktGroupRows = Array.from({ length: groups.length / 8 }, (_, row) => "        " + groups.slice(row * 8, row * 8 + 8).map((group) => (group ? ktName(group) : "null")).join(", ")).join(",\n");
  const ktGroups = ktEnum("PhoneTaskGroup", NOW_GROUPS.map((group) => [group, group] as const), {
    body: `\n    val title: String\n        get() = when (this) {\n${NOW_GROUPS.map((group) => `            ${ktName(group)} -> ${ktCapitalized(NOW_GROUP_TITLES[group])}`).join("\n")}\n        }\n`,
    companion: [
      `/** The Mac's group for a task, read from its table of every input (src/shared/nowPanel.ts). */\nfun reading(status: String, work: Boolean, required: Boolean, waiting: Boolean, starting: Boolean, onRequest: Boolean, minimized: Boolean = false, backlog: Boolean = false, handed: Boolean = false): PhoneTaskGroup? {\n    val state = ${ktStrings(statuses)}.indexOf(status)\n    if (state < 0) return null\n    val bits = (if (handed) 128 else 0) + (if (backlog) 64 else 0) + (if (minimized) 32 else 0) + (if (work) 16 else 0) + (if (required) 8 else 0) + (if (waiting) 4 else 0) + (if (starting) 2 else 0) + (if (onRequest) 1 else 0)\n    return readings[state * 256 + bits]\n}\n`,
      `private val readings: List<PhoneTaskGroup?> by lazy {\n    listOf(\n${ktGroupRows},\n    )\n}\n`,
    ],
  });
  const ktRowWords = `\nobject PhoneTaskRowWords {\n${[
    ...Object.entries(rowWords.ROW_WORDS).map(([name, words]) => ktWord(name, ktWords(words))),
    ...Object.entries(rowWords.ROW_REACH_WORDS).map(([name, words]) => ktWord(`reach${name.charAt(0).toUpperCase() + name.slice(1)}`, ktWords(words))),
    ktWord("earlier", ktCapitalized(rowWords.EARLIER_LABEL)),
    ktWord("pinned", ktCapitalized(rowWords.PINNED_LABEL)),
    ktWord("start", ktWords(rowWords.ROW_START_LABEL)),
    ktWord("tryAgain", ktWords(rowWords.ROW_TRY_AGAIN_LABEL)),
    `    fun foundOn(key: String): String = ${ktWords(rowWords.foundOnWords("INF-7"), { "INF-7": "key" })}`,
    `    fun newCount(count: Int): String = ${ktWords(rowWords.newCountWords(7), { 7: "count" })}`,
    `    fun failedCount(count: Int): String = ${ktWords(rowWords.failedCountWords(7), { 7: "count" })}`,
  ].join("\n")}\n}\n`;
  const ktRowMoves = `\nobject PhoneRowMoveWords {\n${[
    ["queue", boardMoves.QUEUE_LABEL], ["unqueue", boardMoves.UNQUEUE_LABEL], ["start", boardMoves.START_LABEL],
    ["startNow", boardMoves.START_NOW_LABEL], ["startedBacklog", boardMoves.STARTED_BACKLOG_TEXT], ["pin", pinWords.PIN_WORDS.pin],
    ["unpin", pinWords.PIN_WORDS.unpin], ["pinDetail", boardMoves.PIN_DETAIL], ["unpinDetail", boardMoves.UNPIN_DETAIL],
  ].map(([name, words]) => ktWord(name as string, ktWords(words as string))).join("\n")}\n}\n`;
  const ktMap = (record: Readonly<Record<string, string>>) => ktTable(record, (words) => ktWords(words));
  const ktMapWord = (name: string, record: Readonly<Record<string, string>>) => `    val ${name}: Map<String, String>\n        get() = ${ktMap(record)}`;
  const ktRecordWords = `\nobject PhoneRecordWords {\n${[
    ktWord("info", ktWords(tabWords.INFO_TAB_LABEL)), ktWord("cards", ktWords(tabWords.CARDS_TAB_LABEL)),
    ktWord("activity", ktWords(tabWords.ACTIVITY_TAB_LABEL)), ktWord("crewmate", ktWords(crewWords.CREWMATE_TAB_LABEL)),
    ktMapWord("next", bar.RECORD_NEXT_LABELS),
    ktWord("dropTask", ktWords(drop.DROP_TASK_LABEL)), ktWord("dropCancel", ktWords(drop.DROP_CANCEL_LABEL)),
    ktWord("dropReviewStale", ktWords(drop.DROP_REVIEW_STALE)),
    ...crewNames.map((name) => ktWord(`crew${name.charAt(0).toUpperCase() + name.slice(1)}`, ktWords(crewWords.CREWMATE_WORDS[name]))),
    ktMapWord("care", RIGOR_LABELS), ktMapWord("policyDelivery", policyWords.POLICY_LABELS.delivery),
    ktWord("policyMergesOn", ktWords(policyWords.POLICY_LABELS.merging.on)), ktWord("policyMergesOff", ktWords(policyWords.POLICY_LABELS.merging.off)),
    ktMapWord("policySource", policyWords.POLICY_LABELS.source),
    ktWord("policyHelper", ktWords(policyWords.POLICY_LABELS.helper)), ktWord("policyCareBound", ktWords(policyWords.POLICY_LABELS.careBound)),
  ].join("\n")}\n}\n`;
  const ktEndingCases = ending.how.enum.flatMap((how: Ending["how"]) => {
    const variants = new Map<string, string[]>();
    for (const by of ending.by.enum as NonNullable<Ending["by"]>[]) {
      const words = pastEndingWords({ how, by, at: 0, label: "{label}" });
      variants.set(words, [...(variants.get(words) ?? []), by]);
    }
    const fallback = pastEndingWords({ how, at: 0, label: "{label}" });
    return [...variants].sort(([left], [right]) => Number(left === fallback) - Number(right === fallback)).map(([words, authors]) => {
      const match = words === fallback ? `how == ${kt(how)}` : `how == ${kt(how)} && (${authors.map((by) => `by == ${kt(by)}`).join(" || ")})`;
      return `            ${match} -> ${ktWords(words, words.includes("{label}") ? { "{label}": "shown" } : {})}`;
    });
  }).join("\n");
  const ktPastWords = `\nobject PhonePastEnding {\n    /** A past card's ending in words: how it ended, who ended it and the label of the choice, as the Mac's pastEndingWords says it. */\n    fun words(ended: String?, endedBy: String?, label: String?): String {\n        val shown = label ?: ${ktWords(catalog.pastEndingAnOption())}\n        val how = ended ?: "unknown"\n        val by = endedBy ?: "captain"\n        return when {\n${ktEndingCases}\n            else -> ${ktWords(pastEndingWords({ how: "unknown", at: 0 }))}\n        }\n    }\n}\n`;
  const ktSsh = `\nobject PhoneSSHCommand {\n${[
    ["header", link.PHONE_LINK_HEADER], ["version", link.PHONE_LINK_VERSION], ["link", link.PHONE_LINK_COMMAND],
    ["placeKey", link.PHONE_PLACE_KEY_COMMAND], ["placed", link.PHONE_KEY_PLACED], ["notOpen", link.PHONE_LINK_NONE.notOpen],
    ["tooOld", link.PHONE_LINK_NONE.tooOld], ["noCurl", link.PHONE_LINK_NONE.noCurl],
  ].map(([name, value]) => ktConst(name as string, value as string)).join("\n")}\n}\n`;
  const ktAddressRule = `\nobject PhoneAddressRule {\n${ktConst("pattern", linkify.URL_IN_TEXT)}\n${ktConst("trailing", linkify.URL_TRAILING_PUNCTUATION)}\n    val closers: Map<Char, Char> = mapOf(${Object.entries(linkify.URL_CLOSERS).map(([close, open]) => `${ktChar(close)} to ${ktChar(open)}`).join(", ")})\n    val loopbackHosts = ${ktStrings(linkify.LOOPBACK_HOSTS)}\n${ktConst("localhostSuffix", linkify.LOCALHOST_SUFFIX)}\n${ktConst("openMax", linkify.OPEN_EXTERNAL_HREF_MAX)}\n}\n`;
  const ktDiagnostics = ktEnum("PhoneDiagnosticEvent", (diagnosticEvent.name.enum as string[]).map((name) =>
    [name.replace(/^ios_/, "").replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), name] as const), {
    companion: [ktConst("request", diagnosticsRequest).trim(), ktConst("change", diagnosticsChange).trim()],
  }) + ktEnum("PhoneDiagnosticDevice", (diagnosticEvent.data.properties.device.enum as string[]).map((device) => [device, device] as const));
  const ktDecisionTypes: Record<(typeof DECISION_BINDINGS)[number], string> = {
    home: "String", device: "String", generation: "Int", request: "String", digest: "String", nonce: "String", expires: "Long",
  };
  const ktDecision = `\nobject PhoneDecision {\n${ktConst("format", DECISION_FORMAT)}\n${ktConst("allow", DECISION_ALLOW)}\n${ktWord("allowWords", ktWords(SECRETS_WORDS.once))}\n${ktWord("denyWords", ktWords(SECRETS_WORDS.deny))}\n\n    /** The exact bytes the home's verifier checks, one binding per line in its order. */\n    fun message(${DECISION_BINDINGS.map((binding) => `${binding}: ${ktDecisionTypes[binding]}`).join(", ")}): String =\n        listOf(format, ${DECISION_BINDINGS.map((binding) => `${kt(`${binding}:`).slice(0, -1)}\${${binding}}"`).join(", ")}, allow).joinToString("\\n")\n\n    /** A shared Secrets card's row box: its answer name is this prefix and the use's request, ticked when it holds \`rowValue\`. */\n${ktConst("rowField", SECRET_ROW_FIELD)}\n${ktConst("rowValue", SECRET_ROW_VALUE)}\n    /** The first line of one signature over a shared card's ticked rows. */\n${ktConst("rowsFormat", ROWS_DECISION_FORMAT)}\n    /** What the computer lists beside \`rowsFormat\` when it reads the same list signed as Allow for this task. */\n${ktConst("taskFormat", ROWS_DECISION_TASK)}\n    /** The last line of a list signed as Allow for this task: each use runs and its task holds the allowance. */\n${ktConst("allowTask", DECISION_ALLOW_TASK)}\n\n    /** One use a rows signature covers, in the card's order. */\n    data class Use(${ROWS_DECISION_USE.map((binding) => `val ${binding}: ${ktDecisionTypes[binding]}`).join(", ")})\n\n    /** The exact bytes the home's verifier checks for several uses: the head's lines, their count, then each use's lines in order, then \`allow\`, or \`allowTask\` with \`task\`. */\n    fun rowsMessage(${ROWS_DECISION_HEAD.map((binding) => `${binding}: ${ktDecisionTypes[binding]}`).join(", ")}, uses: List<Use>, task: Boolean = false): String =\n        (listOf(rowsFormat, ${ROWS_DECISION_HEAD.map((binding) => `${kt(`${binding}:`).slice(0, -1)}\${${binding}}"`).join(", ")}, "uses:\${uses.size}") + uses.flatMap { listOf(${ROWS_DECISION_USE.map((binding) => `${kt(`${binding}:`).slice(0, -1)}\${it.${binding}}"`).join(", ")}) } + (if (task) allowTask else allow)).joinToString("\\n")\n}\n`;
  const ktNoticeGroups = notice.groups.map((group) => `            Group(${kt(group.heading)}, listOf(${group.items.map((item) => `Item(${item.name ? kt(item.name) : "null"}, ${kt(item.text)})`).join(", ")})),`).join("\n");
  const clientFileLimit = integrationWords.integrationClientFileSchema.maxLength;
  if (clientFileLimit === null) throw new Error("The client file schema has no size limit");
  const ktGoogle = `\nobject PhoneGoogleWords {\n${[
    ktConst("signInReturn", SIGN_IN_RETURN), ktConst("setupPage", integrationWords.GOOGLE_CLIENT_SETUP_PAGE),
    ktConst("clientFileBytes", clientFileLimit),
    "    /** Seconds between the computer's follow-up checks after a check that finds Google refusing (`GOOGLE_FOLLOW_UP_WAITS_MS`). */",
    `    val followUpWaits: List<Double> = listOf(${integrationWords.GOOGLE_FOLLOW_UP_WAITS_MS.map((ms) => ktDouble(ms / 1000)).join(", ")})`,
    "    /** Milliseconds a sign-in waits for the browser before the computer ends it (`SIGN_IN_WAIT_MS`). */",
    `    const val signInWaitMs = ${integrationWords.SIGN_IN_WAIT_MS}L`,
    ktConst("kind", "google"), ktConst("name", google),
    "    data class Item(val name: String?, val text: String)",
    "    data class Group(val heading: String, val items: List<Item>)",
    ktConst("noticeTitle", notice.title), ktConst("noticeLead", notice.lead),
    `    val noticeGroups: List<Group> =\n        listOf(\n${ktNoticeGroups}\n        )`,
    ktConst("noticeClosing", notice.closing), ktConst("accept", notice.accept), ktConst("cancel", notice.cancel),
    ktWord("waiting", ktWords(integrationWords.INTEGRATIONS_BROWSER_SIGN_IN_WORDS.waiting(google), { [google]: "name" })),
    ktWord("again", ktWords(integrationWords.INTEGRATIONS_BROWSER_SIGN_IN_WORDS.again)),
    ktWord("stop", ktWords(integrationWords.INTEGRATIONS_BROWSER_SIGN_IN_WORDS.cancel)),
    ktWord("pasteLead", ktWords(view.RETURN_PASTE_WORDS.lead(google), { [google]: "name" })),
    ktWord("pasteLabel", ktWords(view.RETURN_PASTE_WORDS.label(google), { [google]: "name" })),
    ktWord("pastePlaceholder", ktWords(view.RETURN_PASTE_WORDS.placeholder)),
    ktWord("pasteRefused", ktWords(view.RETURN_PASTE_WORDS.refused)),
    `    fun send(mac: String): String = ${ktWords(view.RETURN_PASTE_WORDS.send(sampleMac), { "{mac}": "mac" })}`,
    `    fun updateThere(mac: String): String = ${ktWords(view.googleUpdateThereWords(sampleMac), { "{mac}": "mac" })}`,
  ].join("\n")}\n}\n`;
  const ktPanel = ktEnum("PhonePanelRequest", panelChannels.map((channel) => [caseName(channel), channel] as const), {
    changes: panelChannels.filter((channel) => contract.requests[channel].effect === "change").map(caseName),
    companion: [
      `/** The pushes a panel's page hears: what its reads re-read on, and its store's and the panel list's own. */\nval pushes: Set<String> = setOf(${panelPushes.map(kt).join(", ")})\n`,
      `/** The asks a crewmate card's page may make for its live reads: only reads, never a panel's store, files or work. */\nval cardReads: Set<PhonePanelRequest> by lazy { setOf(${cardReadChannels.map((channel) => ktName(caseName(channel))).join(", ")}) }\n`,
      ktConst("change", panelsChange).trim(),
      ktConst("appPanelsChange", appPanelsChange).trim(),
      ktConst("settingsChange", settingsChange).trim(),
      `/** The settings a panel may be granted that a phone may change: those that live with the first mate. */\nval sharedChanges: Set<String> = setOf(${sharedChanges.map(kt).join(", ")})\n`,
    ],
  }) + `\nobject PhonePanelWords {\n${[
    ktWord("retry", ktWords(catalog.panelRetry())), ktWord("unresponsive", ktWords(catalog.panelUnresponsiveLine())),
    `    fun couldNotOpen(failure: String): String = ${ktWords(catalog.panelCouldNotOpen({ failure: "{failure}" }), { "{failure}": "failure" })}`,
    ktConst("openCardsMax", cardBounds.PANEL_OPEN_CARDS_MAX), ktConst("defaultCardWidth", cardBounds.DEFAULT_PANEL_CARD_WIDTH),
    ktConst("defaultCardHeight", cardBounds.DEFAULT_PANEL_CARD_HEIGHT), `    val headerIcons = ${ktStrings(cardBounds.PANEL_HEADER_ICONS)}`,
  ].join("\n")}\n}\n`;
  const ktStandby = `\nobject PhoneStandbyContract {\n${[
    ktConst("change", standbyPhone.STANDBY_PHONE_CHANGE), ktConst("path", standbyPhone.STANDBY_PHONE_PATH),
    ktConst("maxFrameBytes", standbyPhone.STANDBY_PHONE_FRAME_BYTES), ktConst("offer", standbyPhone.STANDBY_PHONE_OFFER),
    ktConst("takeOver", standbyPhone.STANDBY_PHONE_TAKE_OVER), ktConst("routes", HOME_ROUTES_LIVE),
  ].join("\n")}\n}\n`;
  keepGenerated(
    `${ANDROID_KIT}/PhoneContract.generated.kt`,
    `${ktHeader("scripts/generate-phone-contract.ts", "docs/contract.json, the computer's word owners and the message catalog", "kit")}\n${ktContract}\n${ktFeed}${ktCardRequests}${ktRequests}${ktLimits}${ktGroups}${ktRowWords}${ktRowMoves}${ktRecordWords}${ktPastWords}${ktSsh}${ktAddressRule}${ktDiagnostics}${ktDecision}${ktGoogle}${ktPanel}${ktStandby}`,
    "node scripts/generate-phone-contract.ts",
  );
  keepGenerated(`${ANDROID_APP}/PhoneCardWords.generated.kt`, await phoneCardWordsKotlin(runner), "node scripts/generate-phone-contract.ts");
} finally { await runner.close(); }

/**
 * INF-1524: a phone card says what the Mac's card says, read from the Mac's own word owners. A count, a key or a time
 * is a sample here, swapped for the Swift value it stands for; every other word is the owner's own.
 */
async function phoneCardWords(runner: Awaited<ReturnType<typeof openModuleRunner>>): Promise<string> {
  const load = <T>(file: string) => runner.import<T>(join(REPO_ROOT, file));
  const cards = await load<typeof import("../src/shared/cards.ts")>("src/shared/cards.ts");
  const risk = await load<typeof import("../src/shared/risk.ts")>("src/shared/risk.ts");
  const browser = await load<typeof import("../src/shared/taskBrowser.ts")>("src/shared/taskBrowser.ts");
  const leave = await load<typeof import("../src/shared/cardLeave.ts")>("src/shared/cardLeave.ts");
  const required = await load<typeof import("../src/renderer/src/cards/requiredActionsWords.ts")>("src/renderer/src/cards/requiredActionsWords.ts");
  const afterMerge = await load<typeof import("../src/shared/afterMerge.ts")>("src/shared/afterMerge.ts");
  const thread = await load<typeof import("../src/renderer/src/cards/threadWords.ts")>("src/renderer/src/cards/threadWords.ts");
  const answers = await load<typeof import("../src/renderer/src/cards/answersLine.ts")>("src/renderer/src/cards/answersLine.ts");
  const revised = await load<typeof import("../src/renderer/src/cards/revisedLine.ts")>("src/renderer/src/cards/revisedLine.ts");
  const notes = await load<typeof import("../src/shared/cardNotes.ts")>("src/shared/cardNotes.ts");
  const formats = await load<typeof import("../src/shared/i18n/format.ts")>("src/shared/i18n/format.ts");
  const text = (words: string) => swiftWords(words);
  /** The owner's words with each sample swapped for the Swift value it stands for; a sample must appear exactly once. */
  const fill = (words: string, samples: Record<string, string> | [string, string][]) =>
    swiftWords(words, Array.isArray(samples) ? Object.fromEntries(samples) : samples);
  // Every card says how many required questions wait, else how many are picked, then how many are
  // left to their Default (INF-4425), whatever its shape (INF-8777).
  const answerCases = [0, 6].flatMap((unanswered) =>
    [0, 2].flatMap((defaults) => [0, 4].map((changed) => {
      const words = answers.answersLine({ answered: 3, of: 5, changed, unanswered, defaults });
      const samples: Record<string, string> = {
        ...(unanswered ? { 6: "toAnswer" } : { 3: "answered", 5: "of" }),
        ...(defaults ? { 2: "defaults" } : {}),
        ...(changed ? { 4: "changed" } : {}),
      };
      return `        case (${unanswered > 0}, ${defaults > 0}, ${changed > 0}): ${fill(words, samples)}`;
    })));
  const at = new Date(2026, 0, 2, 9, 41).getTime();
  const time = revised.clock(at, at);
  const revisedCases = [0, 1, 7].flatMap((added) => [0, 1, 9].map((removed) => {
    const words = revised.revisedLine({ at, added, removed, rewritten: false, marks: [] }, at);
    const samples: [string, string][] = [[time, "time"]];
    if (added === 7) samples.push(["7", "added"]);
    if (removed === 9) samples.push(["9", "removed"]);
    return `        case (${added === 7 ? "_" : added}, ${removed === 9 ? "_" : removed}): ${fill(words, samples)}`;
  }));
  const rewritten = fill(revised.revisedLine({ at, added: 0, removed: 0, rewritten: true, marks: [] }, at), { [time]: "time" });
  const dimensions = risk.RISK_DIMENSIONS.map((dimension) => {
    const words = risk.RISK_LABELS[dimension];
    const levels = risk.RISK_LEVELS.map((level) => `${JSON.stringify(level)}: ${text(words.levels[level])}`).join(", ");
    return `        Dimension(id: ${JSON.stringify(dimension)}, label: ${text(words.label)}, levels: [${levels}]),`;
  }).join("\n");
  const tones = risk.RISK_LEVELS.map((level) => `${JSON.stringify(level)}: ${JSON.stringify(risk.riskTone(level))}`).join(", ");
  // The crew's wait line: how many keys, and the keys joined as the phone's language lists them.
  const waitKeys = ["KEY-A", "KEY-B", "KEY-C", "KEY-D", "KEY-E", "KEY-F", "KEY-G"];
  const waitWords = fill(afterMerge.afterMergeWaitWords(waitKeys), { 7: "keys.count", [formats.formatList(waitKeys)]: "PhoneFormats.list(keys)" });
  const table = (record: Record<string, string>) => `[${Object.entries(record).map(([key, words]) => `${JSON.stringify(key)}: ${text(words)}`).join(", ")}]`;
  return `// Generated by scripts/generate-phone-contract.ts from src/shared/cards.ts, src/shared/risk.ts, src/shared/taskBrowser.ts,
// src/shared/afterMerge.ts, src/shared/cardNotes.ts and src/renderer/src/cards/
// (requiredActionsWords.ts, threadWords.ts, answersLine.ts, revisedLine.ts).
import InfinitaryKit

enum PhoneCardWords {
    static let replyHint = ${text(cards.CARD_REPLY_HINT)}
    static let chat = ${text(cards.CARD_CHAT_LABEL)}
    static let anythingElse = ${JSON.stringify(cards.ANYTHING_ELSE_ANSWER)}
    static let sentWithChoice = ${text(cards.PAST_CARD_WORDS_LEAD)}
    static let filesFirst = ${text(cards.CARD_FILES_FIRST)}
    static let reviewFinding = ${text(cards.REVIEW_FINDING_LABEL)}
    static let panelLeave = ${text(leave.CARD_LEAVE["window-panel"].label)}
    static let panelLeaveRest = ${text(leave.CARD_LEAVE["window-panel"].restWords)}
    static let recordLeave = ${text(leave.CARD_LEAVE.record.label)}
    static let recordLeaveRest = ${text(leave.CARD_LEAVE.record.restWords)}
    static let done = ${text(leave.ANSWER_DONE_LABEL)}
    static func doneRest(_ taskKey: String) -> String {
        ${fill(leave.answerDoneRest("__TASK_KEY__"), { __TASK_KEY__: "taskKey" })}
    }
    static let decline = ${text(leave.DECLINE_LABEL)}
    static let putAside = ${text(leave.CARD_LEAVE.note.label)}
    static let putAsideRest = ${text(leave.CARD_LEAVE.note.restWords)}
    static let requiredActionsLead = ${text(required.REQUIRED_ACTIONS_LEAD)}
    static let captainStepsLead = ${text(required.CAPTAIN_STEPS_LEAD)}
    static let afterMergeLead = ${text(afterMerge.AFTER_MERGE_LEAD)}
    static let afterMergeDoer = ${table(afterMerge.AFTER_MERGE_DOER_WORDS)}
    static let threadWho = ${table(thread.THREAD_WHO_LABELS)}
    static let threadWorking = ${text(thread.THREAD_WORKING)}
    static let threadCard = ${isMarked(thread.THREAD_CARD) ? `PhoneWords.sentence(${text(thread.THREAD_CARD)})` : JSON.stringify(thread.THREAD_CARD.charAt(0).toUpperCase() + thread.THREAD_CARD.slice(1))}
    static let threadCardUpdated = ${text(thread.THREAD_CARD_UPDATED)}
    static let driverWords = ${table(browser.DRIVER_WORDS)}
    static let stopLineWords = ${table(browser.STOP_LINE_WORDS)}
    static let staleBrowser = ${text(browser.STALE_ATTACHMENT_LINE)}
    static let pointAt = ${text(notes.POINT_AT)}
    static let pointedAt = ${text(notes.POINTED_AT)}
    static let annotate = ${text(notes.ANNOTATE)}
    static let queueNote = ${text(notes.QUEUE_NOTE)}
    static let noteCommentLabel = ${text(notes.NOTE_COMMENT_LABEL)}
    static let noteCancel = ${text(notes.NOTE_CANCEL)}
    static let noteEdit = ${text(notes.NOTE_EDIT)}
    static let noteRemove = ${text(notes.NOTE_REMOVE)}
    static let notePlaceholder = ${text(notes.NOTE_PLACEHOLDER)}
    static let noteDiscardHint = ${text(notes.NOTE_DISCARD_HINT)}
    static let staleNote = ${text(notes.STALE_NOTE)}
    static let unavailableNote = ${text(notes.UNAVAILABLE_NOTE)}
    static let emptyNote = ${text(notes.EMPTY_NOTE)}
    static func queuedNotes(_ count: Int) -> String {
        ${fill(notes.queuedNotesWords(7), { 7: "count" })}
    }
    /** The Mac's noteLabel: what a note points at, as a reader reads it. */
    static func noteLabel(kind: String, excerpt: String) -> String {
        ${fill(notes.noteLabel({ kind: "KIND-1", excerpt: "EXCERPT-1" }), { "KIND-1": "kind", "EXCERPT-1": "excerpt" })}
    }

    static func afterMergeWait(_ keys: [String]) -> String {
        ${waitWords}
    }
    static func settingsCount(_ count: Int) -> String {
        ${fill(thread.settingsCountWords(7), { 7: "count" })}
    }
    static func messageCount(_ count: Int) -> String {
        ${fill(thread.messageCountWords(7), { 7: "count" })}
    }
    static func newCount(_ count: Int) -> String { ${fill(thread.newCountWords(7), { 7: "count" })} }
    static func threadCount(_ count: Int) -> String { ${fill(thread.threadCountWords(7), { 7: "count" })} }
    static func threadJump(_ count: Int) -> String {
        count == 0 ? ${text(thread.threadJumpWords(0))} : ${fill(thread.threadJumpWords(7), { 7: "count" })}
    }
    /** Who really wrote a thread line, and whether it came after the card closed ("Shared cards"). */
    static func contributor(host: Bool, label: String?, clarification: Bool) -> String {
        switch (host, label, clarification) {
        case (true, let label?, false): ${fill(thread.contributorWords({ host: true, label: "LABEL-1" }), { "LABEL-1": "label" })}
        case (true, let label?, true): ${fill(thread.contributorWords({ host: true, label: "LABEL-1", clarification: true }), { "LABEL-1": "label" })}
        case (false, let label?, false): ${fill(thread.contributorWords({ host: false, label: "LABEL-1" }), { "LABEL-1": "label" })}
        case (false, let label?, true): ${fill(thread.contributorWords({ host: false, label: "LABEL-1", clarification: true }), { "LABEL-1": "label" })}
        case (_, nil, true): ${text(thread.contributorWords({ host: false, clarification: true }))}
        default: ""
        }
    }
    static func answersLine(answered: Int, of: Int, changed: Int, toAnswer: Int, defaults: Int) -> String {
        switch (toAnswer > 0, defaults > 0, changed > 0) {
${answerCases.join("\n")}
        }
    }
    /** \`time\` is the time of day, with the date in front when it was not today, as the Mac's clock writes it. */
    static func revisedLine(time: String, added: Int, removed: Int, rewritten: Bool) -> String {
        if rewritten { return ${rewritten} }
        return switch (min(added, 2) == 2 ? -1 : added, min(removed, 2) == 2 ? -1 : removed) {
${revisedCases.map((line) => line.replaceAll("_,", "-1,").replace(", _)", ", -1)")).join("\n")}
        default: ""
        }
    }

    struct Dimension { let id: String; let label: String; let levels: [String: String] }
    /** The seven dimensions in the Mac's order, each with its name and what each level means. */
    static let riskDimensions: [Dimension] = [
${dimensions}
    ]
    /** A level's color, in the checks' language. */
    static let riskTone: [String: String] = [${tones}]
}
`;
}

/** The Android app's twin of `phoneCardWords`: the same owners' words, written in Kotlin (docs/android-build.md). */
async function phoneCardWordsKotlin(runner: Awaited<ReturnType<typeof openModuleRunner>>): Promise<string> {
  const load = <T>(file: string) => runner.import<T>(join(REPO_ROOT, file));
  const cards = await load<typeof import("../src/shared/cards.ts")>("src/shared/cards.ts");
  const risk = await load<typeof import("../src/shared/risk.ts")>("src/shared/risk.ts");
  const browser = await load<typeof import("../src/shared/taskBrowser.ts")>("src/shared/taskBrowser.ts");
  const leave = await load<typeof import("../src/shared/cardLeave.ts")>("src/shared/cardLeave.ts");
  const required = await load<typeof import("../src/renderer/src/cards/requiredActionsWords.ts")>("src/renderer/src/cards/requiredActionsWords.ts");
  const afterMerge = await load<typeof import("../src/shared/afterMerge.ts")>("src/shared/afterMerge.ts");
  const thread = await load<typeof import("../src/renderer/src/cards/threadWords.ts")>("src/renderer/src/cards/threadWords.ts");
  const answers = await load<typeof import("../src/renderer/src/cards/answersLine.ts")>("src/renderer/src/cards/answersLine.ts");
  const revised = await load<typeof import("../src/renderer/src/cards/revisedLine.ts")>("src/renderer/src/cards/revisedLine.ts");
  const notes = await load<typeof import("../src/shared/cardNotes.ts")>("src/shared/cardNotes.ts");
  const formats = await load<typeof import("../src/shared/i18n/format.ts")>("src/shared/i18n/format.ts");
  const text = (words: string) => kotlinWords(words);
  const fill = (words: string, samples: Record<string, string> | [string, string][]) =>
    kotlinWords(words, Array.isArray(samples) ? Object.fromEntries(samples) : samples);
  const word = (name: string, words: string) => `    val ${name}: String\n        get() = ${words}`;
  const table = (record: Record<string, string>) => ktTable(record, text);
  const answerCases = [0, 6].flatMap((unanswered) =>
    [0, 2].flatMap((defaults) => [0, 4].map((changed) => {
      const words = answers.answersLine({ answered: 3, of: 5, changed, unanswered, defaults });
      const samples: Record<string, string> = {
        ...(unanswered ? { 6: "toAnswer" } : { 3: "answered", 5: "of" }),
        ...(defaults ? { 2: "defaults" } : {}),
        ...(changed ? { 4: "changed" } : {}),
      };
      return `            Triple(${unanswered > 0}, ${defaults > 0}, ${changed > 0}) -> ${fill(words, samples)}`;
    })));
  const at = new Date(2026, 0, 2, 9, 41).getTime();
  const time = revised.clock(at, at);
  // A count of 2 or more reads as -1, as one sample of 7 or 9 stands for every such count.
  const revisedCases = [0, 1, 7].flatMap((added) => [0, 1, 9].map((removed) => {
    const words = revised.revisedLine({ at, added, removed, rewritten: false, marks: [] }, at);
    const samples: [string, string][] = [[time, "time"]];
    if (added === 7) samples.push(["7", "added"]);
    if (removed === 9) samples.push(["9", "removed"]);
    return `            Pair(${added === 7 ? -1 : added}, ${removed === 9 ? -1 : removed}) -> ${fill(words, samples)}`;
  }));
  const rewritten = fill(revised.revisedLine({ at, added: 0, removed: 0, rewritten: true, marks: [] }, at), { [time]: "time" });
  const dimensions = risk.RISK_DIMENSIONS.map((dimension) => {
    const words = risk.RISK_LABELS[dimension];
    const levels = risk.RISK_LEVELS.map((level) => `${kt(level)} to ${text(words.levels[level])}`).join(", ");
    return `            Dimension(${kt(dimension)}, ${text(words.label)}, mapOf(${levels})),`;
  }).join("\n");
  const tones = risk.RISK_LEVELS.map((level) => `${kt(level)} to ${kt(risk.riskTone(level))}`).join(", ");
  const waitKeys = ["KEY-A", "KEY-B", "KEY-C", "KEY-D", "KEY-E", "KEY-F", "KEY-G"];
  const waitWords = fill(afterMerge.afterMergeWaitWords(waitKeys), { 7: "keys.size", [formats.formatList(waitKeys)]: "PhoneWords.list(keys)" });
  const contributor = (host: boolean, clarification: boolean) =>
    fill(thread.contributorWords({ host, label: "LABEL-1", ...(clarification ? { clarification } : {}) }), { "LABEL-1": "label" });
  const lines = [
    word("replyHint", text(cards.CARD_REPLY_HINT)),
    word("chat", text(cards.CARD_CHAT_LABEL)),
    `    const val anythingElse = ${kt(cards.ANYTHING_ELSE_ANSWER)}`,
    word("sentWithChoice", text(cards.PAST_CARD_WORDS_LEAD)),
    word("filesFirst", text(cards.CARD_FILES_FIRST)),
    word("reviewFinding", text(cards.REVIEW_FINDING_LABEL)),
    word("panelLeave", text(leave.CARD_LEAVE["window-panel"].label)),
    word("panelLeaveRest", text(leave.CARD_LEAVE["window-panel"].restWords)),
    word("recordLeave", text(leave.CARD_LEAVE.record.label)),
    word("recordLeaveRest", text(leave.CARD_LEAVE.record.restWords)),
    word("done", text(leave.ANSWER_DONE_LABEL)),
    `    fun doneRest(taskKey: String): String = ${fill(leave.answerDoneRest("__TASK_KEY__"), { __TASK_KEY__: "taskKey" })}`,
    word("decline", text(leave.DECLINE_LABEL)),
    word("putAside", text(leave.CARD_LEAVE.note.label)),
    word("putAsideRest", text(leave.CARD_LEAVE.note.restWords)),
    word("requiredActionsLead", text(required.REQUIRED_ACTIONS_LEAD)),
    word("captainStepsLead", text(required.CAPTAIN_STEPS_LEAD)),
    word("afterMergeLead", text(afterMerge.AFTER_MERGE_LEAD)),
    `    val afterMergeDoer: Map<String, String>\n        get() = ${table(afterMerge.AFTER_MERGE_DOER_WORDS)}`,
    `    val threadWho: Map<String, String>\n        get() = ${table(thread.THREAD_WHO_LABELS)}`,
    word("threadWorking", text(thread.THREAD_WORKING)),
    word("threadCard", isMarked(thread.THREAD_CARD) ? `PhoneWords.sentence(${text(thread.THREAD_CARD)})` : kt(thread.THREAD_CARD.charAt(0).toUpperCase() + thread.THREAD_CARD.slice(1))),
    word("threadCardUpdated", text(thread.THREAD_CARD_UPDATED)),
    `    val driverWords: Map<String, String>\n        get() = ${table(browser.DRIVER_WORDS)}`,
    `    val stopLineWords: Map<String, String>\n        get() = ${table(browser.STOP_LINE_WORDS)}`,
    word("staleBrowser", text(browser.STALE_ATTACHMENT_LINE)),
    ...Object.entries({
      pointAt: notes.POINT_AT, pointedAt: notes.POINTED_AT, annotate: notes.ANNOTATE, queueNote: notes.QUEUE_NOTE,
      noteCommentLabel: notes.NOTE_COMMENT_LABEL, noteCancel: notes.NOTE_CANCEL, noteEdit: notes.NOTE_EDIT,
      noteRemove: notes.NOTE_REMOVE, notePlaceholder: notes.NOTE_PLACEHOLDER, noteDiscardHint: notes.NOTE_DISCARD_HINT,
      staleNote: notes.STALE_NOTE, unavailableNote: notes.UNAVAILABLE_NOTE, emptyNote: notes.EMPTY_NOTE,
    }).map(([name, words]) => word(name, text(words))),
    `    fun queuedNotes(count: Int): String = ${fill(notes.queuedNotesWords(7), { 7: "count" })}`,
    "",
    "    /** The Mac's noteLabel: what a note points at, as a reader reads it. */",
    `    fun noteLabel(kind: String, excerpt: String): String = ${fill(notes.noteLabel({ kind: "KIND-1", excerpt: "EXCERPT-1" }), { "KIND-1": "kind", "EXCERPT-1": "excerpt" })}`,
    "",
    `    fun afterMergeWait(keys: List<String>): String = ${waitWords}`,
    "",
    `    fun settingsCount(count: Int): String = ${fill(thread.settingsCountWords(7), { 7: "count" })}`,
    "",
    `    fun messageCount(count: Int): String = ${fill(thread.messageCountWords(7), { 7: "count" })}`,
    "",
    `    fun newCount(count: Int): String = ${fill(thread.newCountWords(7), { 7: "count" })}`,
    "",
    `    fun threadCount(count: Int): String = ${fill(thread.threadCountWords(7), { 7: "count" })}`,
    "",
    `    fun threadJump(count: Int): String = if (count == 0) ${text(thread.threadJumpWords(0))} else ${fill(thread.threadJumpWords(7), { 7: "count" })}`,
    "",
    '    /** Who really wrote a thread line, and whether it came after the card closed ("Shared cards"). */',
    "    fun contributor(host: Boolean, label: String?, clarification: Boolean): String =",
    "        when {",
    `            host && label != null && !clarification -> ${contributor(true, false)}`,
    `            host && label != null && clarification -> ${contributor(true, true)}`,
    `            !host && label != null && !clarification -> ${contributor(false, false)}`,
    `            !host && label != null && clarification -> ${contributor(false, true)}`,
    `            label == null && clarification -> ${text(thread.contributorWords({ host: false, clarification: true }))}`,
    '            else -> ""',
    "        }",
    "",
    "    fun answersLine(answered: Int, of: Int, changed: Int, toAnswer: Int, defaults: Int): String =",
    "        when (Triple(toAnswer > 0, defaults > 0, changed > 0)) {",
    ...answerCases,
    '            else -> ""',
    "        }",
    "",
    "    /** `time` is the time of day, with the date in front when it was not today, as the Mac's clock writes it. */",
    "    fun revisedLine(time: String, added: Int, removed: Int, rewritten: Boolean): String {",
    `        if (rewritten) return ${rewritten}`,
    "        return when (Pair(if (added >= 2) -1 else added, if (removed >= 2) -1 else removed)) {",
    ...revisedCases,
    '            else -> ""',
    "        }",
    "    }",
    "",
    "    data class Dimension(val id: String, val label: String, val levels: Map<String, String>)",
    "",
    "    /** The seven dimensions in the Mac's order, each with its name and what each level means. */",
    "    val riskDimensions: List<Dimension>",
    "        get() = listOf(",
    dimensions,
    "        )",
    "",
    "    /** A level's color, in the checks' language. */",
    `    val riskTone: Map<String, String> = mapOf(${tones})`,
  ];
  return `${ktHeader("scripts/generate-phone-contract.ts", "src/shared/cards.ts, src/shared/risk.ts, src/shared/taskBrowser.ts, src/shared/afterMerge.ts, src/shared/cardNotes.ts and src/renderer/src/cards/", "app")}
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneWords

internal object PhoneCardWords {
${lines.join("\n")}
}
`;
}
