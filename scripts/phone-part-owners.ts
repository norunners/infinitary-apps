import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PHONE_PARTS } from "./phone-test-plan.ts";

// The approved phone-check cuts: explicit ownership for production files; new files
// must acquire owners rather than silently dropping out of branch coverage.
const ALL = PHONE_PARTS.map(({ name }) => name);
const family = (name: string) => ALL.filter((part) => part.split("-")[0] === name);
const GROUPS: { parts: readonly string[]; files: readonly string[] }[] = [
  { parts: ALL, files: [
    "ios/ExportOptions.plist",
    "ios/Infinitary/Infinitary.xcodeproj/project.pbxproj",
    "ios/Infinitary/Infinitary.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved",
    "ios/Infinitary/Infinitary.xcodeproj/xcshareddata/xcschemes/Infinitary.xcscheme",
    "ios/Infinitary/InfinitaryApp/Assets.xcassets/AppIcon.appiconset/AppIcon.png",
    "ios/Infinitary/InfinitaryApp/Assets.xcassets/AppIcon.appiconset/Contents.json",
    "ios/Infinitary/InfinitaryApp/Assets.xcassets/Contents.json",
    "ios/Infinitary/InfinitaryApp/Assets.xcassets/LaunchBackground.colorset/Contents.json",
    "ios/Infinitary/InfinitaryApp/Fonts/Font-licenses.txt",
    "ios/Infinitary/InfinitaryApp/Fonts/JetBrainsMono.ttf",
    "ios/Infinitary/InfinitaryApp/Fonts/SpaceGrotesk.ttf",
    // Each language's InfoPlist.strings, the words of the permission prompts every part can raise, and the Shortcuts
    // actions' Localizable.strings and AppShortcuts.strings, which iOS reads beside them.
    "ios/Infinitary/InfinitaryApp/ar.lproj/",
    "ios/Infinitary/InfinitaryApp/de.lproj/",
    "ios/Infinitary/InfinitaryApp/en.lproj/",
    "ios/Infinitary/InfinitaryApp/es.lproj/",
    "ios/Infinitary/InfinitaryApp/fr.lproj/",
    "ios/Infinitary/InfinitaryApp/ja.lproj/",
    "ios/Infinitary/InfinitaryApp/ko.lproj/",
    "ios/Infinitary/InfinitaryApp/pt-BR.lproj/",
    "ios/Infinitary/InfinitaryApp/ru.lproj/",
    "ios/Infinitary/InfinitaryApp/vi.lproj/",
    "ios/Infinitary/InfinitaryApp/zh-Hans.lproj/",
    "ios/Infinitary/InfinitaryApp/zh-Hant.lproj/",
    "ios/Infinitary/InfinitaryApp/InfinitaryApp.swift",
    "ios/Infinitary/InfinitaryApp/MessageComposer.swift",
    // What every part's message box, card field and steer box takes from the photo picker, and its chips.
    "ios/Infinitary/InfinitaryApp/PhonePhotoPicking.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhonePictureBudget.swift",
    "ios/Infinitary/InfinitaryApp/PhoneConversationSheet.swift",
    // The rows under the captain's words in the conversation every part's strip opens, and on its cards.
    "ios/Infinitary/InfinitaryApp/PhoneSentRows.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSent.swift",
    // The conversation's rounds every part's strip reads (ReadOnlySession.swift).
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneConversation.swift",
    // Which newest message the revert icon and Edit may name on every part's strip (MessageComposer.swift).
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneTakeBack.swift",
    "ios/Infinitary/InfinitaryApp/Notices/swift-asn1-LICENSE.txt",
    "ios/Infinitary/InfinitaryApp/Notices/swift-asn1-NOTICE.txt",
    "ios/Infinitary/InfinitaryApp/Notices/swift-certificates-LICENSE.txt",
    "ios/Infinitary/InfinitaryApp/Notices/swift-certificates-NOTICE.txt",
    "ios/Infinitary/InfinitaryApp/Notices/swift-crypto-LICENSE.txt",
    "ios/Infinitary/InfinitaryApp/Notices/swift-crypto-NOTICE.txt",
    "ios/Infinitary/InfinitaryApp/Notices/libtailscale-LICENSE.txt",
    "ios/Infinitary/InfinitaryApp/Notices/libtailscale-NOTICE.txt",
    "ios/Infinitary/InfinitaryKit/Sources/CLibtailscale/include/tailscale.h",
    "ios/Infinitary/InfinitaryKit/Sources/CLibtailscale/shim.c",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneTailscale.swift",
    // What the phone tells its computer of its Tailscale, which every part's welcome starts.
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneTailscaleReport.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/ReadOnlySession+Dial.swift",
    "ios/Infinitary/InfinitaryApp/LibtailscaleBackend.swift",
    "ios/Infinitary/InfinitaryApp/PhoneAppearance.swift",
    // INF-6888's part 3: the chosen color theme every part's window carries, and the Theme tiles in Settings.
    "ios/Infinitary/InfinitaryApp/PhoneColorTheme.swift",
    "ios/Infinitary/InfinitaryApp/PhoneThemeTiles.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneColorThemes.generated.swift",
    // The person's own themes the computer sends, kept for Yours, and the rule cards and panels draw them with.
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneOwnThemes.swift",
    "ios/Infinitary/CardRuntime/themeRule.ts",
    "ios/Infinitary/InfinitaryApp/PhoneCardBodies.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCardRow.swift",
    // INF-5408: how far and after what rest a finger went on the card row and the deck (PhoneCardRow.swift).
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneTouchTrail.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCardDeck.swift",
    // The Maximize card control in every card head beside a side panel (PhoneCards.swift).
    "ios/Infinitary/InfinitaryApp/PhoneCardSize.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCardWords.generated.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCards.swift",
    "ios/Infinitary/InfinitaryApp/PhoneStageGreeting.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCardFoot.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCardActions.swift",
    // A bring card's tick rows sit on every card's face beside its buttons (PhoneCardFoot.swift).
    "ios/Infinitary/InfinitaryApp/PhoneCardBring.swift",
    "ios/Infinitary/InfinitaryApp/PhoneFont.swift",
    // The computer's own update under every part's message box and in Settings (MessageComposer.swift).
    "ios/Infinitary/InfinitaryApp/PhoneHomeUpdateViews.swift",
    "ios/Infinitary/InfinitaryApp/PhoneModel.swift",
    // INF-5265: the kept computers every part's model restores.
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneKeptMacs.swift",
    // Home's pages and the one-row bar every tab and sheet asks for (PhoneWorkspace.swift, PhoneStyle.swift).
    "ios/Infinitary/InfinitaryApp/PhonePages.swift",
    // The Apple Pencil watch and placement under every part's Home and message box (PhoneWorkspace.swift).
    "ios/Infinitary/InfinitaryApp/PhonePencilWatch.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhonePencil.swift",
    // INF-2820 piece 2: Filter in every part's top bar, and the focus every tab and the crew read.
    "ios/Infinitary/InfinitaryApp/PhoneProjectFilter.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneProjectFocus.swift",
    // INF-8811: what the bar, Home and the Filter read of the board, which every part's Home draws.
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneHomeReadings.swift",
    "ios/Infinitary/InfinitaryApp/PhoneQuestionBubble.swift",
    "ios/Infinitary/InfinitaryApp/PhoneSettingsSheet.swift",
    "ios/Infinitary/InfinitaryApp/PhoneStyle.swift",
    "ios/Infinitary/InfinitaryApp/PhoneSymbol.swift",
    "ios/Infinitary/InfinitaryApp/PhoneTheme.generated.swift",
    "ios/Infinitary/InfinitaryApp/PhoneWorkspace.swift",
    "ios/Infinitary/InfinitaryKit/Package.resolved",
    "ios/Infinitary/InfinitaryKit/Package.swift",
    // The version its hello tells its computer, which every part's connection says.
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneAppVersion.swift",
    // The change names its computer's welcome lists, which the session reads at each welcome.
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneChangeNames.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneContract.generated.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneDiagnostics.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneFirstRun.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneFormats.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneFrame.swift",
    // What the session every part connects through hears, shows and sends (ReadOnlySession.swift): Activity's lines,
    // a card's in-app notice, the connection's socket and the changes a reading-only phone still sends.
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/ActivityLine.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneNotice.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneReadOnlyAsks.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSocket.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneHomeMove.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneHomeUpdate.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneIntents.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneLook.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSwipeToDecide.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneCardDeckOrder.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneMessages.generated.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneRecordRules.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneUpdate.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneWords.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/ReadOnlySession.swift",
    // INF-5445 piece 2: every card's draft, which the session reads at each welcome and every card on Home writes.
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneCardDrafts.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneDraftSync.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/Resources/",
    // The last turn's whole-word cut, which every part's message box draws (MessageComposer.swift).
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/WholeWords.swift",
    "ios/Infinitary/Info.plist",
    "ios/Infinitary/PhoneLoadClock/PhoneOrbitPace.swift",
    "ios/Infinitary/PhoneLoadClock/PhoneWaitDeadline.swift",
    "ios/Infinitary/Simulator.entitlements",
    "ios/Infinitary/SimulatorTests.xcconfig",
    // INF-4794: the app's delegate owns the model every part drives, and its entitlements sign every build.
    "ios/Infinitary/InfinitaryApp/PhonePushApp.swift",
    "ios/Infinitary/Infinitary.entitlements",
    // INF-7417: the Home Screen widget's record, which every connected window writes, and the widget part every build
    // embeds; no part draws the widget itself, which iOS draws on the Home Screen.
    "ios/Infinitary/InfinitaryApp/PhoneGlanceWriter.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryGlance/",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneGlanceFacts.swift",
    "ios/Infinitary/InfinitaryWidget/",
    "ios/Infinitary/InfinitaryWidget.entitlements",
    "ios/Infinitary/SimulatorWidget.entitlements",
    "ios/Infinitary/WidgetInfo.plist",
  ] },
  // INF-4794: card pushes, their Settings row and the notification part that opens each one.
  { parts: family("push"), files: [
    "ios/Infinitary/InfinitaryApp/PhonePushSection.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhonePush.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryPush/PhonePushSeal.swift",
    "ios/Infinitary/InfinitaryNotifications.entitlements",
    "ios/Infinitary/InfinitaryNotifications/NotificationService.swift",
    "ios/Infinitary/NotificationsInfo.plist",
    "ios/Infinitary/SimulatorNotifications.entitlements",
    "tests/helpers/phonePushRelay.ts",
  ] },
  // INF-5265: the kept computers, Settings' Your computer page that switches them and the second computer beside the test home.
  { parts: family("homes"), files: [
    "tests/helpers/phoneSecondHome.ts",
    "tests/helpers/phoneSecondHomeProcess.ts",
  ] },
  // INF-5608's plan, piece 2: the cards-carried part's card on the test home.
  { parts: ["cards-carried"], files: ["tests/helpers/phoneCarried.ts"] },
  // INF-1183: the Mac's own sshd beside the test home, which joining by address signs in to.
  { parts: ["address"], files: ["tests/helpers/phoneSsh.ts"] },
  // The made-up computer the first screen offers, which only the sample part opens.
  { parts: ["sample"], files: ["ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSample.swift"] },
  // INF-9620 part 2: embedded Tailscale UI section, build script, tests, and stand-in journey.
  { parts: ["tailscale"], files: [
    "ios/Infinitary/InfinitaryApp/PhoneTailscaleSection.swift",
    "ios/Infinitary/InfinitaryUITests/PhoneJourney+Tailscale.swift",
    "ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/PhoneTailscaleTests.swift",
    "scripts/build-phone-tailscale.sh",
  ] },
  // INF-7521's plan, parts 2 and 3: the sent-rows part's pictures and pastes on the test home.
  { parts: ["sent-rows"], files: ["tests/helpers/phoneSentRows.ts"] },
  // INF-2820 pieces 2 and 3: the project-filter parts' three projects on the test home, and south-pier's later cards.
  { parts: ["project-filter", "project-filter-cards"], files: ["tests/helpers/phoneProjectFilter.ts"] },
  // INF-7282's plan: the cards-secret-bring part's brings on the test home, and the rest part's Secrets approvals
  // journey's bring that gives a kept key to its program (part 2).
  { parts: ["cards-secret-bring", "rest"], files: ["tests/helpers/phoneSecretBrings.ts"] },
  // INF-7344: the tasks-rest part's resting tasks on the test home.
  { parts: ["tasks-rest"], files: ["tests/helpers/phoneTasksRest.ts"] },
  // INF-4541 and INF-7399: the new cards "N new" walks on the test home, in the pager ring and the new cards walk.
  { parts: ["cards-merge", "cards-new"], files: ["tests/helpers/phoneNewCards.ts"] },
  // INF-6865: the cards-revised-scroll part's long card on the test home.
  { parts: ["cards-revised-scroll"], files: ["tests/helpers/phoneRevisedCard.ts"] },
  // INF-7472: the scene-drift part's crew and cards on the test home.
  { parts: ["scene-drift"], files: ["tests/helpers/phoneSceneDrift.ts"] },
  // The cards-run part's automation run card on the test home.
  { parts: ["cards-run"], files: ["tests/helpers/phoneRunCard.ts"] },
  { parts: family("cards"), files: [
    "ios/Infinitary/CardRuntime/cardHost.ts",
    "ios/Infinitary/InfinitaryApp/CardAssets/CardHost.generated.js",
    "ios/Infinitary/InfinitaryApp/CardAssets/jetbrainsmono-italic-cyrillic-ext.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/jetbrainsmono-italic-cyrillic.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/jetbrainsmono-italic-greek.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/jetbrainsmono-italic-latin-ext.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/jetbrainsmono-italic-latin.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/jetbrainsmono-italic-vietnamese.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/jetbrainsmono-normal-cyrillic-ext.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/jetbrainsmono-normal-cyrillic.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/jetbrainsmono-normal-greek.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/jetbrainsmono-normal-latin-ext.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/jetbrainsmono-normal-latin.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/jetbrainsmono-normal-vietnamese.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/spacegrotesk-latin-ext.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/spacegrotesk-latin.woff2",
    "ios/Infinitary/InfinitaryApp/CardAssets/spacegrotesk-vietnamese.woff2",
    "ios/Infinitary/InfinitaryApp/CardLogView.swift",
    "ios/Infinitary/InfinitaryApp/CardMediaView.swift",
    "ios/Infinitary/InfinitaryApp/CardWebView.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCardCarry.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCardNotes.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCardParts.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/CardValues.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneCardDeparture.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneChoiceCarry.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneLinkedWords.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSecretAsk.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSecretBring.swift",
  ] },
  // INF-5531 piece 2: the reads a card's page and a panel's page run, and the test home's live card.
  { parts: [...family("cards"), ...family("panels")], files: ["ios/Infinitary/CardRuntime/phoneReads.ts"] },
  { parts: ["cards-reads"], files: ["tests/helpers/phoneCardReads.ts"] },
  // A card's sound strip: the cards-media part plays, pauses and leaves a clip, and task-files plays one from a record.
  { parts: ["cards-media", "task-files"], files: ["ios/Infinitary/InfinitaryApp/CardSoundStrip.swift"] },
  // INF-7850 part 2: a card's file rows and their Open, read, checks and copy, which the cards-files part opens and a
  // task record's Files tab (task-files) lists.
  { parts: ["cards-files", "task-files"], files: [
    "ios/Infinitary/InfinitaryApp/PhoneCardFileRows.swift",
    "tests/helpers/phoneCardFiles.ts",
  ] },
  // The opening behind a card's file Open, which a task record's Files tab (task-files) also opens files through, and
  // which a panel's files.show reads and keeps its copy with.
  { parts: ["cards-files", "panels-files", "task-files"], files: [
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneCardFiles.swift",
  ] },
  { parts: family("rest"), files: [
    "ios/Infinitary/InfinitaryApp/CharacterCatalog.swift",
    "ios/Infinitary/InfinitaryApp/CharacterCalm.swift",
    "ios/Infinitary/InfinitaryApp/CharacterCinch.swift",
    "ios/Infinitary/InfinitaryApp/CharacterDisplayClock.swift",
    "ios/Infinitary/InfinitaryApp/CharacterFlicker.swift",
    "ios/Infinitary/InfinitaryApp/CharacterFrameMetrics.swift",
    "ios/Infinitary/InfinitaryApp/CharacterGarnish.swift",
    "ios/Infinitary/InfinitaryApp/CharacterMachine.swift",
    "ios/Infinitary/InfinitaryApp/CharacterMeteors.swift",
    "ios/Infinitary/InfinitaryApp/CharacterReply.swift",
    "ios/Infinitary/InfinitaryApp/CharacterSky.swift",
    "ios/Infinitary/InfinitaryApp/CharacterSupernova.swift",
    "ios/Infinitary/InfinitaryApp/CharacterWarp.swift",
    "ios/Infinitary/InfinitaryApp/PenBatch.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCharacter.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCrewGroups.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCrewPainter.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCrewScene.swift",
    "ios/Infinitary/InfinitaryApp/PhoneCrewSummary.swift",
    "ios/Infinitary/InfinitaryApp/PhoneFixedStars.swift",
    "ios/Infinitary/InfinitaryApp/PhoneFocusLight.swift",
    "ios/Infinitary/InfinitaryApp/PhoneLargeFleet.swift",
    "ios/Infinitary/InfinitaryApp/PhoneSceneCompanions.swift",
    "ios/Infinitary/InfinitaryApp/PhoneSceneData.generated.json",
    "ios/Infinitary/InfinitaryApp/PhoneSceneRate.swift",
    "ios/Infinitary/InfinitaryApp/PhoneSceneRenderer.swift",
    "ios/Infinitary/InfinitaryApp/PhoneSceneRoster.swift",
    "ios/Infinitary/InfinitaryApp/PhoneSceneSeats.swift",
    "ios/Infinitary/InfinitaryApp/PhoneSceneTouches.swift",
    "ios/Infinitary/InfinitaryApp/PhoneSceneViewport.swift",
    "ios/Infinitary/InfinitaryApp/ScenePen.swift",
    "ios/Infinitary/InfinitaryApp/ScenePenGPU.swift",
    "ios/Infinitary/InfinitaryApp/ScenePenShaders.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSceneFacts.swift",
    // Secrets setup, exact approvals and damaged-key recovery, plus ApprovalKeyTests, run in rest.
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/ApprovalKey.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSecrets.swift",
    // INF-7418: the Shortcuts actions, which no journey drives; PhoneShortcutSendTests, app-hosted, runs in rest.
    "ios/Infinitary/InfinitaryApp/PhoneShortcuts.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneShortcuts.swift",
  ] },
  { parts: family("join"), files: [
    "ios/Infinitary/InfinitaryApp/CodeScanner.swift",
    "ios/Infinitary/InfinitaryApp/NearbyComputers.swift",
    "ios/Infinitary/InfinitaryApp/NearbyMacs.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/JoinLink.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneIdentity.swift",
  ] },
  // INF-4207 piece 9: Take over on Settings' Your computer page, the link to a computer that keeps a copy and the test
  // home's computer that keeps a copy beside it; join-activity draws the page out of reach, without a copy kept.
  // INF-5265: the homes part lists the other kept computers on it and adds one; the sample part leaves the sample from it.
  { parts: [...family("take"), ...family("join"), ...family("homes"), ...family("move"), "sample"], files: [
    "ios/Infinitary/InfinitaryApp/PhoneComputerPage.swift",
    "ios/Infinitary/InfinitaryApp/PhoneTakeOverSection.swift",
  ] },
  // Outside request #386: a move's reach check answered from the phone, and Reach it at another address out of reach.
  { parts: family("move"), files: [
    "ios/Infinitary/InfinitaryApp/PhoneReachAnother.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneMoveReach.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/ReadOnlySession+MoveReach.swift",
    "tests/helpers/phoneMoveReach.ts",
  ] },
  { parts: family("take"), files: [
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneTakeOver.swift",
    "tests/helpers/phoneTakeOver.ts",
  ] },
  { parts: family("address"), files: [
    "ios/Infinitary/InfinitaryApp/PhoneAddressSheet.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSSHKey.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/SSHJoin.swift",
  ] },
  { parts: family("keyboard"), files: [
    "ios/Infinitary/InfinitaryApp/PhoneHideKeyboard.swift",
  ] },
  { parts: family("google"), files: [
    "ios/Infinitary/InfinitaryApp/PhoneGoogleSection.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneGoogle.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSignInReturn.swift",
  ] },
  // INF-3830 pieces 2 and 3: the Panels tab, its frames and the panel order; a panel's title-row buttons and its cards on Home;
  // where a panel's point.openSettings opens Settings; the status mark by a panel's title. INF-2820 piece 2: the
  // project-filter part reads the phone's focus in a panel.
  { parts: [...family("panels"), "project-filter"], files: [
    "ios/Infinitary/CardRuntime/panelActions.ts",
    "ios/Infinitary/CardRuntime/panelHost.ts",
    "ios/Infinitary/InfinitaryApp/CardAssets/PanelHost.generated.js",
    "ios/Infinitary/InfinitaryApp/PanelWebView.swift",
    "ios/Infinitary/InfinitaryApp/PhonePanelCardPane.swift",
    "ios/Infinitary/InfinitaryApp/PhonePanelFileStrip.swift",
    "ios/Infinitary/InfinitaryApp/PhonePanelStatusMark.swift",
    "ios/Infinitary/InfinitaryApp/PhonePanels.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhonePanelCards.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhonePanels.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSettingsPlace.swift",
  ] },
  // INF-3563: the Settings list reads its five computer rows in the join-read part too, so what answers them is
  // both parts'; each page's own drawing is the settings part's.
  { parts: [...family("settings"), "join-read"], files: [
    "ios/Infinitary/InfinitaryApp/SettingsWords.generated.js",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSettings.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneSettingsWords.swift",
  ] },
  { parts: family("settings"), files: [
    "ios/Infinitary/InfinitaryApp/PhoneAutomationPage.swift",
    "ios/Infinitary/InfinitaryApp/PhoneIntelligencePage.swift",
    "ios/Infinitary/InfinitaryApp/PhoneProjectsPage.swift",
    "ios/Infinitary/InfinitaryApp/PhoneRunbooksPage.swift",
    "ios/Infinitary/InfinitaryApp/PhoneSettingsParts.swift",
    "ios/Infinitary/InfinitaryApp/PhoneUsagePage.swift",
    "ios/Infinitary/SettingsRuntime/settingsWords.ts",
  ] },
  { parts: family("pick"), files: [
    "ios/Infinitary/InfinitaryApp/PhoneMenuTapProbe.swift",
  ] },
  // The Files tab journey reads its own fixture, never the task list's.
  { parts: family("task").filter((part) => part !== "task-files"), files: ["tests/helpers/phoneTaskFixtures.ts"] },
  // INF-9315 part files-place-phone: a task record's Files tab and the list it draws. The same record's Timeline tab
  // is pictured and pressed there too.
  { parts: ["task-files"], files: [
    "ios/Infinitary/InfinitaryApp/PhoneTaskFiles.swift",
    "ios/Infinitary/InfinitaryApp/PhoneTaskTimeline.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneTaskFilesList.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneTaskTime.swift",
    "tests/helpers/phoneTaskFiles.ts",
  ] },
  { parts: [...family("talk"), "tasks-rest", ...family("task")], files: [
    "ios/Infinitary/InfinitaryApp/PhoneTaskRecord.swift",
    "ios/Infinitary/InfinitaryApp/PhoneTasks.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneRowMoves.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneTaskFacts.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneTaskList.swift",
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneWork.swift",
  ] },
  { parts: ALL, files: [
    "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PinnedTransport.swift",
  ] },
  { parts: [...family("cards"), ...family("panels")], files: ["scripts/generate-phone-cards.ts"] },
  // A held press: both the cards and panels parts draw pictures in frames that carry the rule, and both scroll their
  // frames natively under the watch that tells the frame a press moved.
  { parts: [...family("cards"), ...family("panels")], files: [
    "ios/Infinitary/CardRuntime/pressRule.ts",
    "ios/Infinitary/InfinitaryApp/PressMoveWatch.swift",
  ] },
  // The device's Text Size on cards and panels: the cards and panels parts draw at it, and join-read checks a card
  // grows at iOS's largest standard size.
  { parts: [...family("cards"), ...family("panels"), "join-read"], files: [
    "ios/Infinitary/CardRuntime/textSize.ts",
    "ios/Infinitary/InfinitaryApp/PhoneTextSize.swift",
  ] },
  { parts: family("settings"), files: ["scripts/generate-phone-settings.ts"] },
  // The test home's appearance commands sit with its settings seeds: the panels part turns the music on, and the
  // join-read part saves and removes an own theme (INF-7024).
  { parts: [...family("settings"), ...family("panels"), "join-read"], files: ["tests/helpers/phoneSettings.ts"] },
  // Every native gate runs the Swift package tests before its part. One smoke part owns their inputs; the weak-link
  // part's own package target (INF-4326) is its test code, read in affected-phone.
  { parts: ["join-read"], files: ["ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/"] },
  // The test phone's identity kept in memory is shared by the package tests and the weak-link part's target.
  { parts: ["join-read", "weak-link"], files: ["ios/Infinitary/InfinitaryKit/Tests/PhoneTestIdentity/"] },
];
export const PART_OWNERS: Record<string, readonly string[]> = Object.fromEntries(
  ALL.map((part) => [part, GROUPS.filter((group) => group.parts.includes(part)).flatMap((group) => group.files)]),
);
export function phoneFileOwners(path: string): string[] {
  return ALL.filter((part) => PART_OWNERS[part]!.some((owned) => owned.endsWith("/") ? path.startsWith(owned) : path === owned));
}
/** Test files are owned by their declaration consumers in affected-phone, never a broad app exemption. */
export function unownedPhoneFiles(paths: readonly string[]): string[] {
  return paths.filter((path) => path.startsWith("ios/") &&
    !/\/(?:InfinitaryUITests|InfinitaryTests|Tests)\//.test(path) && !phoneFileOwners(path).length);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const paths = execFileSync("git", ["ls-files", "-z", "--", "ios/"], { encoding: "utf8" }).split("\0").filter(Boolean);
  const missing = unownedPhoneFiles(paths);
  if (missing.length) { console.error(`Phone files need owning parts:\n${missing.join("\n")}`); process.exitCode = 1; }
}
