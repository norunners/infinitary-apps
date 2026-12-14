import Foundation
import Observation

/// All product content is in memory. Only the joined computer's public routing facts persist.
@MainActor @Observable public final class ReadOnlySession {
    /// The last authenticated route, separate from saved preference. Never a route merely attempted.
    public private(set) var reachedAddress: String?
    /// True when the current authenticated connection reached the computer through the phone's embedded Tailscale device.
    public private(set) var reachedOverTailscale = false
    /// True when Tailscale in this app is enabled, so each dial round schedules Tailscale attempts 1.5 s after direct.
    @ObservationIgnored public var tailscaleEnabledProvider: (@MainActor () -> Bool)?
    /// Supplies the embedded Tailscale loopback proxy when the Tailscale step starts (1.5 s into a round), waiting for a starting device within the round.
    @ObservationIgnored public var tailscaleProxyProvider: (@MainActor () async -> PhoneTailscaleProxy?)?
    public private(set) var mac: JoinedMac
    /// What the screens show: the home's last snapshot with the captain's pending intents folded over it (INF-2553).
    public private(set) var cards: [PhoneCard] = [] { didSet { settleHome() } }
    public private(set) var activity: [ActivityLine] = []
    public private(set) var threads: [String: PhoneJSON] = [:]
    public private(set) var pastCards: [PhoneCard] = [] { didSet { homeReadings.settleCardTasks(board: board, cards: cards + pastCards) } }
    public var showCardID: String?
    @ObservationIgnored private var threadRevisions: [String: Int] = [:]
    public private(set) var board: PhoneBoard? {
        // The board's first read, or a project losing its pill, can move the focus the conversation reads for, which
        // `settleHome` works out first.
        didSet { settleHome(); readStripForFocus() }
    }
    /// INF-2820 piece 2, the captain's "Its own, saved on the phone for each computer": the project last picked in the
    /// Filter sheet for this computer, kept on the phone by its pin; `projectFocus` is the one that holds.
    public var savedProjectFocus: String? {
        didSet {
            PhoneProjectFocus.save(savedProjectFocus, computer: mac.pin)
            // A card pointed at stays on Home only until the focus changes (INF-2820 piece 3), so a return to the
            // earlier project holds it again.
            if savedProjectFocus != oldValue { letThrough = PhoneProjectFocus.LetThrough() }
            settleHome()
            readStripForFocus()
        }
    }
    /// The held cards the captain pointed at under the focus that holds now (`pointAt`).
    public private(set) var letThrough = PhoneProjectFocus.LetThrough() { didSet { settleHome() } }
    /// What the bar, Home and the Filter read of the board, worked out again when what it rests on changes (`PhoneHomeReadings`).
    private let homeReadings = PhoneHomeReadings()
    /// The project the phone is focused on now (`PhoneProjectFocus.held`), or nil for All projects.
    public var projectFocus: String? { homeReadings.projectFocus }
    /// The project the conversation's reads ask for (docs/project-focus.md): the focus that holds, once the board is
    /// read. Before then the saved focus may name a project that lost its pill, and as Home holds nothing back until
    /// the board is read, the conversation shows every project too.
    public var conversationFocus: String? { board == nil ? nil : projectFocus }
    /// The projects the Filter sheet offers; none before the board is read.
    public var projectPills: PhoneProjectFocus.Pills { homeReadings.projectPills }
    /// Whether the bar offers Filter, apart from the pills' counts, which change far more often.
    public var projectFilterShown: Bool { homeReadings.projectFilterShown }
    public private(set) var lastTurn: PhoneLastTurn?
    public private(set) var firstRun: PhoneFirstRun?
    /// INF-6366: the conversation's newest rounds for the strip, nil before the first read and while the computer
    /// cannot answer it; the strip then shows the last turn alone (`stripRounds`).
    public private(set) var stripPage: [PhoneConversationRound]?
    /// The last turn as `stripPage` was read, which says which of its messages were sent since (`sentSince`).
    public private(set) var stripReadAt: PhoneLastTurn?
    /// The project `stripPage` was read for (`conversationFocus`).
    @ObservationIgnored private var stripFocus: String?
    /// Moves each time the newest rounds read differently, so an open Conversation reads its newest page again.
    public private(set) var conversationRevision = 0
    @ObservationIgnored private var stripReading: Task<Void, Never>?
    @ObservationIgnored private var stripOwed = false
    /// False once this connection's computer refused the read: an older one, which answers it at no later ask.
    @ObservationIgnored private var conversationReadable = true
    /// INF-2553: the home's own snapshots, never edited; the shown values above are these with `intents` folded over.
    @ObservationIgnored private var syncedCards: [PhoneCard] = [] {
        // INF-5445 piece 2: a card or opening the phone did not hold before may have a draft it never read.
        didSet { if cardDrafts.cards(syncedCards) { readDrafts() } }
    }
    @ObservationIgnored private var syncedThreads: [String: PhoneJSON] = [:]
    @ObservationIgnored private var syncedBoard: PhoneBoard?
    @ObservationIgnored private var syncedTurn: PhoneLastTurn?
    /// The captain's changes this phone already shows and its computer has not yet confirmed, in the order sent.
    public private(set) var ledger = PhoneIntentLedger()
    /// Why a change shown at the tap was taken back: the home refused it, or could not confirm it after reconnecting.
    public var changeNotice: PhoneChangeNotice?
    /// INF-2553, the captain's pick: an iPhone on its side shows no notice pill, so the same words stay on the place's
    /// own line (`PhoneIntent.place`) until that place's next change or the upright pill shows them, never cleared unseen.
    public private(set) var takenBack: [String: String] = [:]
    @ObservationIgnored private var restorers: [Int: @MainActor () -> Void] = [:]
    /// Each welcome counts, so a change whose result was lost is settled by a snapshot read after the next one.
    @ObservationIgnored private var welcomes = 0
    /// The journal's newest push when the last welcome came: the pushes up to it are replayed catch-up.
    @ObservationIgnored private var welcomeSeq = 0
    /// Only the home's busy snapshot or numbered firstmate_state event establishes a conversational turn.
    /// An older home keeps event-only activity; there is still no phone dictation/listening signal.
    public private(set) var firstmateBusy = false
    public private(set) var firstmateObserved = false
    /// INF-3011: the first mate is shortening its conversation (`firstmate_state` folding), heard live only;
    /// `firstmateFoldStarts` counts each start, so one heard starting and ending at once still plays the cinch.
    public private(set) var firstmateFolding = false
    public private(set) var firstmateFoldStarts = 0
    public private(set) var computers: [PhoneComputerPresence] = []
    /// Every welcome settles its initial roster rather than replaying arrivals or packets.
    public private(set) var sceneGeneration = 0
    @ObservationIgnored private var sceneObservations = false
    public private(set) var workRevision = 0
    /// Runs once for each Secrets change the home announces and each time contact comes back, so this phone reads its
    /// approvals again (`PhoneSecrets.changed`). It is called here, never through a view: SwiftUI drops a `.task(id:)`
    /// restart when its id moves twice in one frame, and the last of several changes that arrived together went unread.
    @ObservationIgnored public var onSecretsChanged: (() -> Void)?
    /// Bumps when the computer says something a Settings page shows changed: an allowance reading, a sign-in on a
    /// computer that runs work, an automation or a project. The page that is open reads again.
    public private(set) var settingsRevision = 0
    /// The pushes and events the computer's own Settings pages read again on.
    private static let settingsPushes: Set<String> = ["inf:quota", "inf:models:changed", "inf:devices:sign-ins"]
    private static let settingsEvents: Set<String> = [
        "firstmate_note", "personalized", "repo_setup", "repo_configured", "repo_runs_on", "repo_batch", "repo_queue", "repo_unregistered",
    ]
    public private(set) var access = "read"
    /// The contract the computer's welcome said it speaks, which names the side a reads-only phone updates.
    public private(set) var homeVersion: String?
    public var notice: PhoneNotice?
    /// INF-2631: what this phone's usage events say of it; nil sends none.
    public var usage: PhoneUsage?
    @ObservationIgnored private var usageWaiting = PhoneDiagnosticsQueue()
    /// The computer's welcome named the change that takes a phone's usage events.
    @ObservationIgnored private var homeTakesUsage = false
    /// Offers the stage has drawn while the person could see it, kept for this computer's session only.
    private var seenCards = Set<String>()
    public private(set) var sharedCardSeen = false
    /// INF-3296's phone piece: the home takes typed notes on a card's reply and keeps them on its thread, so a card
    /// offers Point at and Annotate; a home without them sends its notes as plain Pointed at lines.
    public private(set) var cardNotes = false
    /// The home reads a skipped question's answer marked skipped (`card-answer-skipped`, INF-4425); one that does not reads
    /// answers strictly, so a click and a reply leave the mark out there.
    public private(set) var homeReadsSkips = false
    /// INF-5608 piece 2: the home takes a card button's press that carries the field's photos and queued notes
    /// (`choice-attachments`); against one that does not, the buttons wait while either waits, as the Mac's do.
    public private(set) var homeTakesChoiceAttachments = false
    /// The home takes a whole set of pictures in one message, up to `PhoneLimits.messagePictures` together
    /// (`message-picture-sets`); against one that does not, each box takes `PhoneLimits.images` (`PhonePictureBudget`).
    public private(set) var homeTakesPictureSets = false
    /// The home takes a Crewmate tab line of pictures alone (`crewmate-tab-files`), so the record's steer box offers Photos.
    public private(set) var homeTakesCrewmateFiles = false
    /// Whether the home answers a Crewmate tab read that names the transcript it holds (`crewmate-transcript-held`).
    public private(set) var homeHoldsTranscripts = false
    /// INF-5445 piece 2: each open card's unsent picks, the words in its field and its queued notes, which follow the
    /// captain between the phone and every other screen through a computer whose welcome lists `card-drafts`
    /// (docs/ios.md, "Unsent picks on the phone"); a computer without it leaves them on this phone, in memory, as before.
    @ObservationIgnored public private(set) var cardDrafts: PhoneCardDrafts!
    @ObservationIgnored private var homeKeepsDrafts = false
    /// INF-6763's plan, part 3: the computer takes back the captain's newest message (`take-back-message`), so the strip
    /// offers the revert icon and Edit while changes are on.
    public private(set) var homeTakesBack = false
    /// Whether the revert icon and Edit may stand beside the newest message now.
    public var canTakeBack: Bool { homeTakesBack && canChange }
    /// How the computer's crew animation groups the crew (`crew-grouping`, docs/ios.md, "Grouping the crew by
    /// project"): `project` seats each project's crew together, as the computer's own Appearance chose.
    public private(set) var crewGrouping = "computer"
    /// Whether the computer reads and sets the grouping, so the phone's Appearance offers its switch.
    public private(set) var homeGroupsCrew = false
    /// Whether the computer counts a saved interval rule's preview from that rule's own next run when the phone names
    /// the rule beside its schedule (`automation-preview-rule`); a computer without it refuses the rule's id.
    public private(set) var homePreviewsRule = false
    /// The Mac's stage rule: a new card waits for its author's close-out, but a replied-under card stays.
    /// A minimized card leaves the phone's stack and count too (INF-944 item 3).
    public var openStack: [PhoneCard] { cards.filter { ($0.awaiting == nil || $0.sentBackAt != nil) && !$0.minimized } }
    /// Home's row, pager and NEW count: `openStack` less the cards the project focus holds back (INF-2820 piece 3). A
    /// held card is neither closed, put aside nor written, so every other screen sees it as before.
    public var stack: [PhoneCard] {
        let open = openStack, held = homeReadings.heldBack
        return held.isEmpty ? open : open.filter { !held.contains($0.id) }
    }

    private func settleHome() {
        homeReadings.settle(board: board, open: openStack, cards: cards + pastCards, saved: savedProjectFocus, letThrough: letThrough)
    }

    /// The task `id` a card is about (`PhoneHomeReadings.cardTask`).
    public func cardTask(_ id: String) -> PhoneCardTask? { homeReadings.cardTask(id) { board } }

    /// A card the captain pointed at comes forward on Home without moving the focus, until the focus changes: a
    /// notification's or the in-app notice's tap, a Tasks row, a record's Cards row, a Conversation tile, a panel or the
    /// first mate showing it. Called before the card is looked for on the stack, so a held one is there to show.
    public func pointAt(_ card: String) { letThrough.point(at: card, under: projectFocus) }
    public var unreadCards: Int { stack.filter { !hasSeen($0) }.count }
    public var canChange: Bool { contact == "in-reach" && access == "full" }
    /// The computer's welcome said it hears a phone's plain-text messages while the phone only reads (the
    /// `messages-while-reading` name, on major 15), or it speaks major 16 or later, which folded that name in.
    private var homeHearsWhileReading = false
    /// Reading only, the message box stays on for words alone: no photos, and no hints about what is on screen.
    public var messagesWhileReading: Bool { contact == "in-reach" && access != "full" && homeHearsWhileReading }
    /// Whether the message box sends: everything while changes are on, plain words while `messagesWhileReading`.
    public var canMessage: Bool { canChange || messagesWhileReading }
    /// INF-7418: the computer is in reach and what this phone shows of it is current: every first read, the board
    /// included, has answered and no catch-up is still being read, so Check what's waiting answers from it.
    public var readsCurrent: Bool { contact == "in-reach" && caughtUp && catchingUp == nil && held == nil }
    /// The line under the message box: that the first mate still hears this phone, or why changes are off.
    public var messageLine: String? {
        guard reach == "in-reach", messagesWhileReading else { return nil }
        return PhoneUpdate.side(phone: PhoneContract.version, computer: homeVersion).hearsWords
    }
    public var changeRefusal: String? {
        if contact != "in-reach" { return PhoneMessages.phoneSessionOutOfReach() }
        if access != "full" { return PhoneUpdate.side(phone: PhoneContract.version, computer: homeVersion).words }
        return nil
    }
    /// Where the connection is: what gates reads and changes. The words a person reads are `reach`.
    public private(set) var contact = "reaching" {
        didSet {
            if contact == "in-reach" || contact == "removed" { homeLost = false }
            if contact != oldValue { settleReach(); noteHomeContact(was: oldValue) }
            if contact == "in-reach" && oldValue != "in-reach" { sendOwedSightings() }
        }
    }
    /// INF-4207 piece 9: a whole round failed to reach the home, and it has not answered since. A reopen, such as after
    /// Face ID, says it is reaching again without the home answering, so what rests on the home being out of reach, Take
    /// over among it, stays until the home is in reach again. A deliberate stop, as when the background time ends, lost
    /// nothing, so it never sets this.
    public private(set) var homeLost = false
    /// INF-4012's direction 1: the computer answers its own update's requests (`home-update`), said in its welcome or
    /// implied by the major that folded it in; `homeUpdate` is its last answer (docs/ios.md, "Updating the computer").
    public private(set) var homeUpdates = false
    public private(set) var homeUpdate: PhoneHomeUpdate?
    /// INF-6888's part 3: the person's own color themes as the computer last worked them out, read from a computer whose
    /// welcome lists `own-themes-worked` and again whenever its look changes; a computer without it leaves the list
    /// this phone last read from it (`PhoneOwnThemes`), which the app's appearance keeps.
    public private(set) var ownThemes: [PhoneOwnTheme]
    @ObservationIgnored private var homeWorksOutOwnThemes = false
    /// The connection ended just as the computer was about to restart for its update: the line says Restarting, never
    /// Out of reach, and after `PhoneHomeRestart.patience` says it has not come back. It never claims the update worked.
    public private(set) var homeRestartingSince: Date?
    public private(set) var homeNotBack = false
    @ObservationIgnored private var homeRestartTimer: Task<Void, Never>?
    /// The line under the message box about the computer's update, naming it; nil when there is nothing to say.
    public var homeUpdateLine: String? {
        if homeNotBack { return PhoneMessages.viewHomeUpdateNotBack(name: mac.name) }
        if homeRestartingSince != nil { return PhoneMessages.viewHomeUpdateRestarting(name: mac.name) }
        guard homeUpdates, contact == "in-reach" else { return nil }
        return homeUpdate?.line(name: mac.name)
    }
    /// The phone reads the update again every few seconds only while it moves on by itself, or while the versions
    /// differ, when bringing the computer up to date is the way back to changes.
    public var homeUpdatePolls: Bool {
        homeUpdates && contact == "in-reach" && (homeUpdate?.underWay == true || access != "full")
    }
    /// INF-2668, the captain's answer "about 20 s": what the reach line and Settings' value say. A connection
    /// that was in reach keeps saying In reach while it redials, until the computer has been quiet for `patience`;
    /// only then do the words follow `contact`, so a cell pause passes unnoticed and a dead path is named within
    /// half a minute.
    public private(set) var reach = "reaching"
    /// INF-4207 piece 2: after the words left In reach, how a welcome brings the phone level with the computer, until
    /// what it missed is read: `replay` while the missed pushes arrive, `reload` while it reads everything again. The
    /// patient `reach` says `catching-up` meanwhile, and says In reach only once the screens are current.
    public private(set) var catchingUp: String? {
        didSet { if catchingUp != oldValue { settleReach() } }
    }
    public private(set) var heardAt: Date?
    public private(set) var removed = false
    /// How many times the computer came back in reach after the words said Out of reach (INF-589 item 12; INF-2668,
    /// the captain's answer "only after the line said Out of reach"). A redial the words never showed is not a
    /// return, and neither is the ordinary reconnection when the app opens.
    public private(set) var returns = 0
    public var onMacChanged: ((JoinedMac) -> Void)?
    public var onRemoved: (() -> Void)?
    /// The Mac's first mate reacted (a firstmate_emote), heard live; a replay on reconnect is not a reaction now.
    public var onEmote: ((String) -> Void)?
    public var onSceneSignal: ((PhoneSceneSignal) -> Void)?
    /// INF-3454: a sign-in page the computer would open for its view, heard live, and a sign-in there that stopped
    /// waiting, heard live or replayed (docs/ios.md, "Google in Settings").
    public var onSignInPage: ((PhoneSignInPage) -> Void)?
    public var onSignInEnded: ((String) -> Void)?
    /// The computer takes a sign-in's return from this phone (`sign-in-return`), said in its welcome or folded into major 16.
    public private(set) var homeTakesSignInReturn = false
    /// INF-4794: the computer takes this phone's push registration (`phone-push`), said in its welcome.
    public private(set) var homeTakesPushes = false
    /// The computer's welcome lists `phone-push-withdraw` (docs/phone-push.md, "Withdrawals").
    public private(set) var homeTakesWithdrawals = false
    /// The computer takes this phone's own Tailscale (`phone-tailscale`), said in its welcome (docs/ios.md, "Tailscale
    /// in this app").
    public private(set) var homeTakesPhoneTailscale = false
    /// The computer keeps an address a device reached it at with its key (`home-added-addresses`), said in its welcome.
    @ObservationIgnored private var homeKeepsGivenAddresses = false
    /// The address Try it kept, given to the computer once a connection there is in reach (`giveAddress`).
    @ObservationIgnored private var giving: String?
    /// Each time a connection's welcome turns In reach, where the phone hands its computer what it holds.
    @ObservationIgnored public var onReached: (() -> Void)?
    /// A card a notification's tap opened before this connection read the computer's cards, shown once it is in reach.
    @ObservationIgnored private var openOnReach: String?
    /// Counts the cards a notification's tap opened, so the workspace turns to Home for each.
    public private(set) var pushOpens = 0
    /// INF-3764: the home reads the board without its closed rows (`board-without-closed`), so the first board read
    /// leaves them out; `closedRowsWanted` is set once Tasks shows Done or a search on this connection, and reads them.
    /// INF-3830 piece 2: the computer serves its panels to a phone (`panels-on-the-phone`), said in its welcome or folded
    /// into major 16; an older computer shows no panel here (docs/ios.md, "Panels").
    public private(set) var servesPanels = false
    /// INF-6295 piece A: the computer also serves the app's own panels it shows (`app-panels-on-the-phone`); an older one
    /// answers only the captain's.
    public private(set) var servesAppPanels = false
    /// A panel's page is handed its granted settings: the computer takes a panel's change from a view
    /// (`panel-settings-from-a-view`) and its welcome gave this phone changes. Set at each welcome only, so a drop
    /// keeps the grant, as a Mac window keeps it, and a press meanwhile fails as any change does out of reach.
    public private(set) var panelChangesOn = false
    /// Hears `panelChangesOn` change, so each panel's page is mounted again with its grant or without it.
    @ObservationIgnored public var onPanelGrant: (() -> Void)?
    /// The pushes a panel's page hears (`PhonePanelRequest.pushes`), in order: each live one alone, and a welcome's
    /// replayed ones together once the replay is read (INF-6817 piece 2), and each welcome that reloads what the phone
    /// held, after which every panel read runs again.
    @ObservationIgnored public var onPanelPush: (([PhonePanelPush]) -> Void)?
    @ObservationIgnored public var onPanelResync: (() -> Void)?
    /// A welcome reloaded what the phone held, and the pages hear it once the phone is back in reach: a page's store
    /// catch-up lists its slice over `inf:plugins:db`, which is sent once and refused until then (INF-10410).
    @ObservationIgnored private var resyncOnReach = false
    /// INF-5531 piece 2: each crewmate card's page that reads live (`hearReads`) hears the same pushes and reloads.
    @ObservationIgnored private var readPages: [UUID: (push: (String, PhoneJSON) -> Void, resync: () -> Void)] = [:]
    /// The computer's panels, or a page reading as one, hear its pushes now (`PhoneFrame.decode`'s `panels`).
    private var panelsHear: Bool { (onPanelPush != nil || !readPages.isEmpty) && servesPanels }
    @ObservationIgnored private var homeLeavesClosed = false
    @ObservationIgnored private var closedRowsWanted = false
    /// INF-6817 piece 2: the computer's welcome lists `catch-up-shown`, so it hears how long this phone's catch-up took.
    @ObservationIgnored private var homeHearsShown = false
    /// When this connection's hello went, until the phone has said how long its catch-up took to show.
    @ObservationIgnored private var helloSent: ContinuousClock.Instant?
    /// None for the sample, which reaches no computer and so needs no key of this phone's.
    @ObservationIgnored private let phone: PhoneIdentity?
    /// The made-up computer the first screen offers (`PhoneSampleHome`): its connection is answered on this phone.
    @ObservationIgnored private let sampleHome: PhoneSampleHome?
    /// Whether this is the sample rather than a joined computer.
    public var isSample: Bool { sampleHome != nil }
    @ObservationIgnored private var loop: Task<Void, Never>?
    @ObservationIgnored private var socket: any PhoneSocket?
    @ObservationIgnored private var transport: PinnedTransport?
    /// The address the current connection was dialed at: the route it reached once it turns In reach.
    @ObservationIgnored private var serving: String?
    @ObservationIgnored private var servingOverTailscale = false
    @ObservationIgnored private var epoch: String?
    @ObservationIgnored private var sequence = 0
    @ObservationIgnored private var nextID = 0
    @ObservationIgnored private var pending: [Int: String] = [:]
    @ObservationIgnored private var dirty = Set<String>()
    @ObservationIgnored private var ready = Set<String>()
    @ObservationIgnored private var discoveries: [String] = []
    @ObservationIgnored private var refused = 0
    @ObservationIgnored private var leaving = false
    @ObservationIgnored private var leaveContinuation: CheckedContinuation<Void, Error>?
    @ObservationIgnored private var waitingSince: [Int: Date] = [:]
    @ObservationIgnored private var leaveStarted: Date?
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var calls: [Int: (Bool, CheckedContinuation<Data, Error>)] = [:]
    @ObservationIgnored private var notified: [String: Bool] = [:]
    @ObservationIgnored private var awaited = Set<String>()
    @ObservationIgnored private var primed = false
    @ObservationIgnored private var missed = false
    /// How many times contact became in-reach, and the card reads waiting for the next time.
    @ObservationIgnored private var reaches = 0
    /// When the computer was last heard, on the clock the deadlines use.
    @ObservationIgnored private var heard: ContinuousClock.Instant?
    /// When the computer last sent a frame or a part of one, which a pong is not.
    @ObservationIgnored private var framed: ContinuousClock.Instant?
    @ObservationIgnored private var reachTimer: Task<Void, Never>?
    /// INF-2668: every first read, the board included, has answered since the last reload, so a replaying welcome
    /// needs none of them.
    @ObservationIgnored private var caughtUp = false
    /// Reads that were still out when a connection ended; a replaying welcome sends them again without waiting on them.
    @ObservationIgnored private var owed = Set<String>()
    @ObservationIgnored private var reachWaiters: [UUID: CheckedContinuation<Void, Error>] = [:]
    /// INF-2773, the captain's pick "keep what they showed, then change once when the catch-up is read": while a
    /// welcome's replay is read, its pushes update the synced copies and this record, and the screens change once.
    @ObservationIgnored private var held: HeldCatchUp?
    private struct HeldCatchUp {
        /// The cards before the replay, so the cards that left while away are read into Past once.
        let cards: [PhoneCard]
        var cardsChanged = false
        /// Board deltas not yet applied: a run on one base folds with one sort (`PhoneBoard.applying(run:)`).
        var deltas: [PhoneBoardDelta] = []
        /// The board's seq once those deltas apply, or -1 with no board held.
        var boardSeq: Int
        var work = false
        var busy: Bool?
        var computers: [PhoneComputerPresence]?
        /// The replayed pushes panels hear, handed to them in one call once the replay is read.
        var panelPushes: [PhonePanelPush] = []
    }
    /// INF-3750's option A: the first reads In reach waits for, each small. The computer answers in the order asked,
    /// so these go before the task board, which on a large record outweighs them all and fills in once it arrives.
    private var reachReads: [String] {
        [PhoneContract.cards, PhoneContract.feed, PhoneRequest.lastTurn.rawValue, PhoneRequest.firstRun.rawValue]
            + (sceneObservations ? [PhoneRequest.conversationState.rawValue, PhoneRequest.computers.rawValue] : [])
    }
    /// Every first read, the board last; a replaying welcome needs none of them only once all have answered.
    private var initialReads: [String] { reachReads + [PhoneRequest.board.rawValue] }

    /// No write is queued or retried. A lost reply is explicitly an unknown outcome.
    public func request<T: Decodable & Sendable>(_ channel: PhoneRequest, args: [Any] = [], as: T.Type = T.self) async throws -> T {
        try await request(channel, args: args, as: T.self, waits: true)
    }

    /// `waits` false is an ask the computer answers only once the person finishes elsewhere, such as a sign-in in a
    /// browser: it never counts as a computer that stopped answering.
    public func request<T: Decodable & Sendable>(_ channel: PhoneRequest, args: [Any] = [], as: T.Type = T.self, waits: Bool) async throws -> T {
        let answer = try await invoke(channel.rawValue, changes: channel.changes, args: args, waits: waits)
        try Task.checkCancellation()
        do { return try PhoneWords.decoder(home: mac.name).decode(T.self, from: answer) }
        catch {
            if channel.changes { throw PhoneError.unconfirmed }
            throw PhoneError.invalidReply
        }
    }

    private func invoke(_ channel: String, changes: Bool, args: [Any], waits: Bool = true) async throws -> Data {
        guard !Task.isCancelled, contact == "in-reach", let socket, !removed else { throw PhoneError.unavailable }
        if changes, let reason = changeRefusal, !(messagesWhileReading && Self.plainWords(channel, args)),
           !(homeUpdates && Self.homeUpdateAsk(channel, args)) {
            throw PhoneError.refused(reason)
        }
        nextID += 1
        let id = nextID
        let data = try JSONSerialization.data(withJSONObject: ["t": "invoke", "id": id, "channel": channel, "args": args])
        guard data.count <= PhoneContract.maxFrameBytes, let text = String(data: data, encoding: .utf8) else { throw PhoneError.invalidReply }
        // A cancelled read stops waiting at once and its late answer finds no call (`result` drops it), so a caller's
        // Cancel never waits on the computer. A change keeps waiting: its outcome is the computer's to report.
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Data, Error>) in
                if !changes, Task.isCancelled { continuation.resume(throwing: CancellationError()); return }
                calls[id] = (changes, continuation); if waits { waitingSince[id] = Date() }
                Task {
                    do { try await socket.send(.string(text)) }
                    catch { self.failCall(id) }
                }
            }
        } onCancel: {
            guard !changes else { return }
            Task { @MainActor in self.abandonRead(id) }
        }
    }

    /// Reads the own themes, for the app's appearance to keep under this computer's pin.
    public func readOwnThemes() async throws {
        guard homeWorksOutOwnThemes else { return }
        let answer = try await request(.ownThemes, as: PhoneOwnThemes.Answer.self)
        guard answer.themes != ownThemes else { return }
        ownThemes = answer.themes
    }

    public func readHomeUpdate() async throws {
        guard homeUpdates else { return }
        homeUpdate = try await request(.homeUpdate, as: PhoneHomeUpdate.self)
    }

    /// Update: the computer saves its crew's work and installs the offered version, as its own Version row does.
    public func installHomeUpdate() async throws {
        guard homeUpdates else { throw PhoneError.unavailable }
        homeUpdate = try await request(.homeUpdateInstall, as: PhoneHomeUpdate.self)
    }

    /// Update later: the computer keeps its version, as its own update notice's button does.
    public func laterHomeUpdate() async throws {
        guard homeUpdates else { throw PhoneError.unavailable }
        homeUpdate = try await request(.homeUpdateLater, as: PhoneHomeUpdate.self)
    }

    /// A connection that ends while the computer is about to restart is the restart; one that comes back ends it, and
    /// the update is read again, so what the phone says next is what the computer answers.
    private func noteHomeContact(was: String) {
        if contact == "in-reach" {
            homeRestartTimer?.cancel(); homeRestartTimer = nil
            // What the computer said before it restarted no longer holds: nothing shows until it answers again.
            if homeRestartingSince != nil { homeUpdate = nil }
            homeRestartingSince = nil; homeNotBack = false
            if homeUpdates { Task { [weak self] in try? await self?.readHomeUpdate() } }
            if homeWorksOutOwnThemes { Task { [weak self] in try? await self?.readOwnThemes() } }
            return
        }
        guard was == "in-reach", homeRestartingSince == nil, homeUpdate?.aboutToRestart == true else { return }
        homeRestartingSince = Date()
        homeRestartTimer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(PhoneHomeRestart.patience))
            guard !Task.isCancelled, let self, self.homeRestartingSince != nil else { return }
            self.homeNotBack = true
        }
    }

    public func ask(_ channel: PhoneCardRequest, _ args: [PhoneJSON]) async throws -> PhoneJSON {
        let answer = try await invoke(channel.rawValue, changes: channel.changes, args: args.map { try $0.foundation })
        try Task.checkCancellation()
        do { return try JSONDecoder().decode(PhoneJSON.self, from: answer) }
        catch {
            if channel.changes { throw PhoneError.unconfirmed }
            throw PhoneError.invalidReply
        }
    }

    /// INF-5531 piece 2: a crewmate card's page whose body reads live hears each push a panel's page hears, and each
    /// reload, until `stopHearingReads` with the returned id.
    public func hearReads(push: @escaping (String, PhoneJSON) -> Void, resync: @escaping () -> Void) -> UUID {
        let id = UUID()
        readPages[id] = (push, resync)
        return id
    }
    public func stopHearingReads(_ id: UUID) { readPages[id] = nil }

    /// INF-3830 piece 2: one of the asks a panel's page makes, on a channel the generated list allows. A read waits for
    /// the computer to be in reach and asks again after a reconnect, so a panel out of reach keeps what it last drew; a
    /// change is sent once and never repeated.
    public func panelAsk(_ channel: PhonePanelRequest, _ args: [PhoneJSON]) async throws -> PhoneJSON {
        guard servesPanels else { throw PhoneError.unavailable }
        let ask = { () async throws -> PhoneJSON in
            let answer = try await self.invoke(channel.rawValue, changes: channel.changes, args: args.map { try $0.foundation })
            try Task.checkCancellation()
            do { return try JSONDecoder().decode(PhoneJSON.self, from: answer) }
            catch { throw channel.changes ? PhoneError.unconfirmed : PhoneError.invalidReply }
        }
        if channel.changes { return try await ask() }
        var asked = -1
        while true {
            try await inReach(after: asked)
            asked = reaches
            do { return try await ask() }
            catch PhoneError.unavailable { continue }
        }
    }

    /// INF-1059: a card's own file (a picture, typeface or part of a recording) waits for contact rather than failing
    /// for good. The stage draws a card from the first cards read while the other first reads are still out, and a
    /// reconnect or a trip to the background fails every ask in flight; such an ask is sent again once in reach.
    public func read(_ channel: PhoneCardRequest, _ args: [PhoneJSON]) async throws -> PhoneJSON {
        guard !channel.changes else { return try await ask(channel, args) }
        var asked = -1
        while true {
            try await inReach(after: asked)
            asked = reaches
            do { return try await ask(channel, args) }
            catch PhoneError.unavailable { continue }
        }
    }

    /// Returns once contact is in-reach on a reach other than `asked`; throws if cancelled or this phone was removed.
    private func inReach(after asked: Int) async throws {
        while contact != "in-reach" || reaches == asked {
            if removed { throw PhoneError.unavailable }
            let id = UUID()
            try await withTaskCancellationHandler {
                try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                    if Task.isCancelled { continuation.resume(throwing: CancellationError()) } else { reachWaiters[id] = continuation }
                }
            } onCancel: {
                Task { @MainActor in self.reachWaiters.removeValue(forKey: id)?.resume(throwing: CancellationError()) }
            }
        }
    }

    private func wakeReachWaiters() {
        let waiters = reachWaiters; reachWaiters = [:]
        for continuation in waiters.values { continuation.resume() }
    }

    public func readThread(_ id: String) async throws {
        let revision = threadRevisions[id, default: 0]
        let thread = try await ask(.thread, [.string(id)])
        if revision == threadRevisions[id, default: 0] { syncedThreads[id] = thread; saw(.thread(card: id, thread)) }
    }

    /// INF-4794: a card push's tap opens that card on Home, as the in-app pill's tap does: from the stack, or from Past
    /// once it left the stage. Before the cards are read it waits for In reach.
    public func openCard(_ id: String) {
        switch Self.pushOpening(id, contact: contact, stack: cards.map(\.id)) {
        case .onReach: openOnReach = id
        case .stack: pushOpens += 1; showCardID = id
        case .past: pushOpens += 1; Task { try? await self.readPast(id); self.showCardID = id }
        }
    }

    /// Where a card push's tap finds its card: after In reach, since the cards are not read before; on the stack;
    /// or in Past once it left the stage.
    public enum PushOpening: Equatable { case onReach, stack, past }

    nonisolated public static func pushOpening(_ id: String, contact: String, stack: [String]) -> PushOpening {
        guard contact == "in-reach" else { return .onReach }
        return stack.contains(id) ? .stack : .past
    }

    /// INF-6366: the strip's rounds, newest first.
    public var stripRounds: [PhoneConversationRound] {
        PhoneConversation.strip(turn: lastTurn, page: stripPage, readAt: stripReadAt)
    }

    /// One page of the conversation, newest first, older than `before` when given; with `projectId`, only the rounds
    /// about that project and those about no project (docs/project-focus.md).
    public func readConversation(before: PhoneConversationRound? = nil, limit: Int,
                                 projectId: String?) async throws -> PhoneConversationPage {
        var query: [String: Any] = ["limit": limit]
        if let before { query["before"] = ["at": before.at, "id": before.id] }
        if let projectId { query["projectId"] = projectId }
        return try await request(.conversation, args: [query], as: PhoneConversationPage.self)
    }

    /// Reads the strip's rounds again; asks made while a read is out are owed one read after it.
    private func readStrip() {
        guard conversationReadable, contact == "in-reach" else { return }
        guard stripReading == nil else { stripOwed = true; return }
        let current = generation
        let turn = lastTurn
        let focus = conversationFocus
        stripReading = Task { [weak self] in
            guard let self else { return }
            do {
                let page = try await self.readConversation(limit: PhoneConversation.roundsAtRest, projectId: focus).rounds
                // A page read across a message sent meanwhile cannot say which messages it holds, and one read for a
                // focus since left is about another project; the turn's or the focus's change owes a read after it.
                if current == self.generation, PhoneConversation.sentSince(turn, self.lastTurn) == 0,
                   focus == self.conversationFocus {
                    self.stripReadAt = self.lastTurn
                    self.stripFocus = focus
                    if page != self.stripPage { self.stripPage = page; self.conversationRevision += 1 }
                }
            } catch PhoneError.refused, PhoneError.invalidReply {
                if current == self.generation { self.conversationReadable = false; self.stripPage = nil; self.stripReadAt = nil }
            } catch {}
            self.stripReading = nil
            if self.stripOwed { self.stripOwed = false; self.readStrip() }
        }
    }

    /// The strip's rounds again once the focus moved off the one they were read for.
    private func readStripForFocus() {
        if conversationFocus != stripFocus { readStrip() }
    }

    public func readPast(_ id: String) async throws {
        let result = try await ask(.past, [.string(id)])
        guard result != .null else { return }
        let card = try PhoneCard(result)
        pastCards.removeAll { $0.id == id }; pastCards.insert(card, at: 0)
    }

    private func failCall(_ id: Int) {
        waitingSince.removeValue(forKey: id)
        guard let (changes, continuation) = calls.removeValue(forKey: id) else { return }
        continuation.resume(throwing: changes ? PhoneError.unconfirmed : PhoneError.unavailable)
    }
    private func failCalls() { for id in Array(calls.keys) { failCall(id) } }
    private func abandonRead(_ id: Int) {
        waitingSince.removeValue(forKey: id)
        calls.removeValue(forKey: id)?.1.resume(throwing: CancellationError())
    }

    private func clearContent() {
        computers = []
        held = nil
        syncedCards = []; activity = []; syncedBoard = nil; syncedTurn = nil; notice = nil; firstmateBusy = false; firstmateObserved = false; firstmateFolding = false
        syncedThreads = [:]; pastCards = []; showCardID = nil; threadRevisions = [:]; seenCards = []
        stripPage = nil; stripReadAt = nil; stripFocus = nil; conversationReadable = true
        ledger.clear(); owedSightings = []; restorers = [:]; changeNotice = nil; takenBack = [:]; refold()
        notified = [:]; awaited = []; primed = false; workRevision += 1
        wakeReachWaiters()
    }

    /// Updated homes own every current-update mark; the set is only the older-home fallback.
    public func hasSeen(_ card: PhoneCard) -> Bool {
        sharedCardSeen ? card.currentUpdateSeen : seenCards.contains(card.offerID ?? card.id)
    }

    /// Called only after the current pane drew in an active, visible, connected scene.
    public func markSeen(_ card: PhoneCard) {
        guard contact == "in-reach", let current = cards.first(where: { $0.id == card.id }),
              current.lifecycleID == card.lifecycleID, current.offerID == card.offerID,
              current.currentUpdateID == card.currentUpdateID else { return }
        if !sharedCardSeen { seenCards.insert(card.offerID ?? card.id) }
        if notice?.cardID == card.id { notice = nil }
        let currentGeneration = generation
        Task {
            guard currentGeneration == generation, contact == "in-reach",
                  let newest = cards.first(where: { $0.id == card.id }),
                  newest.lifecycleID == card.lifecycleID, newest.currentUpdateID == card.currentUpdateID else { return }
            if sharedCardSeen {
                guard let lifecycle = card.lifecycleID, let update = card.currentUpdateID else { return }
                await sendSighting(OwedSighting(card: card.id, lifecycle: lifecycle, update: update))
            } else if let offer = card.offerID {
                _ = try? await ask(.seen, [.string(card.id), .string(offer)])
            }
        }
    }

    private struct OwedSighting: Hashable { let card: String; let lifecycle: String; let update: String }
    /// Sightings the computer did not take, sent again the next time it comes back in reach (INF-7399): without them
    /// a card the person read stayed new on the phone.
    @ObservationIgnored private var owedSightings: Set<OwedSighting> = []

    /// INF-4541: the sighting reads at once, so N new walks on before the home's mark comes back; one the home did not
    /// take leaves the card new and is owed until the computer is back in reach.
    private func sendSighting(_ sighting: OwedSighting) async {
        let newest = cards.first { $0.id == sighting.card }
        let seen = newest?.currentUpdateSeen == true
            ? nil : ledger.add(.seen(card: sighting.card, lifecycle: sighting.lifecycle, update: sighting.update))
        if seen != nil { refold() }
        do {
            _ = try await ask(.seenUpdate, [.string(sighting.card), .string(sighting.lifecycle), .string(sighting.update)])
            owedSightings.remove(sighting)
            if let seen { accept(seen) }
        } catch {
            owedSightings.insert(sighting)
            if let seen, ledger.drop(seen) != nil { refold() }
        }
    }

    /// A sighting owed for an update the card no longer shows, or one the computer has marked since, is let go.
    private func sendOwedSightings() {
        let owed = owedSightings
        owedSightings = []
        for sighting in owed {
            guard let card = cards.first(where: { $0.id == sighting.card }), card.lifecycleID == sighting.lifecycle,
                  card.currentUpdateID == sighting.update, !card.currentUpdateSeen else { continue }
            Task { await sendSighting(sighting) }
        }
    }

    private func observeCards(_ snapshot: [PhoneCard]) {
        let live = snapshot.filter { $0.awaiting == nil || $0.sentBackAt != nil }
        let news = live.filter { !$0.minimized && primed && (notified[$0.id] == nil || (notified[$0.id] == true && $0.awaiting == nil)) }
        // A card that waited on its author after the captain's reply returns as a reply: one the stage
        // kept while it waited, or one that left the stage and was awaiting the answer.
        let reply = news.last.map { notified[$0.id] == true || awaited.contains($0.id) } ?? false
        notified = Dictionary(uniqueKeysWithValues: live.map { ($0.id, $0.awaiting != nil) })
        awaited = Set(snapshot.filter { $0.awaiting == "answer" || ($0.awaiting != nil && awaited.contains($0.id)) }.map(\.id))
        primed = true
        guard let newest = news.last, contact == "in-reach" else { return }
        let current = generation
        Task {
            let enabled = try? await request(.notifications, as: Bool.self)
            guard enabled == true, current == generation, contact == "in-reach" else { return }
            // A new card the stage drew while this question was out is already read.
            if let current = cards.first(where: { $0.id == newest.id }), (sharedCardSeen || !reply) && hasSeen(current) { return }
            notice = PhoneNotice(cardID: newest.id, title: newest.title, reply: reply)
        }
    }

    // MARK: INF-2553, the captain's direction B: every tap shows at once and settles on the home's evidence.

    /// Sends a card change and shows it at once. A refusal takes it back with the home's words in `changeNotice` and
    /// runs `restore`; a lost result keeps it shown until a snapshot read after reconnecting settles it. Nothing is
    /// queued or sent again.
    @discardableResult
    public func change(_ kind: PhoneIntent.Kind, _ channel: PhoneCardRequest, _ args: [PhoneJSON],
                       restore: (@MainActor () -> Void)? = nil) async throws -> PhoneJSON {
        let id = begin(kind, restore)
        do {
            let result = try await ask(channel, args)
            if let refusal = result["refusal"].text { refuse(id, refusal); throw PhoneRequestError(refusal) }
            accept(id)
            if channel == .act { noteUsage(.cardAnswered) }
            return result
        } catch { settle(id, after: error); throw error }
    }

    /// The same for a message, a start, an interrupt or a steer, each answered as accepted or not.
    public func change(_ kind: PhoneIntent.Kind, _ channel: PhoneRequest, args: [Any],
                       restore: (@MainActor () -> Void)? = nil) async throws {
        let id = begin(kind, restore)
        do {
            let answer: PhoneAnswer = try await request(channel, args: args)
            if !answer.ok {
                let words = answer.text ?? PhoneMessages.phoneSessionChangeFailed()
                refuse(id, words); throw PhoneError.refused(words)
            }
            accept(id)
            if channel == .converse { noteUsage(.messageSent) }
        } catch { settle(id, after: error); throw error }
    }

    /// A task record's own read, which also settles the intents it speaks about; the record draws `shown(_:)` of it.
    public func readDetail(_ id: String) async throws -> PhoneTask {
        let task: PhoneTask = try await request(.detail, args: [id])
        saw(.task(task))
        return task
    }

    /// The Crewmate tab's transcript; nil when `holding`, the transcript the record already draws, still stands. Only a
    /// home that lists `crewmate-transcript-held` is told its revision, since an older one refuses a second argument; a
    /// home that lists `crewmate-transcript-tails` answers a moved one with the lines from the first that moved, applied
    /// here to `holding`, and one that does not fit it is read again whole.
    public func readCrew(_ id: String, holding: PhoneCrew? = nil) async throws -> PhoneCrew? {
        let held = holding?.taskId == id ? holding : nil
        let args: [Any] = if let revision = held?.revision, homeHoldsTranscripts { [id, revision] } else { [id] }
        let read: PhoneCrewRead = try await request(.crew, args: args)
        let standing = read.standing(holding: held)
        if case .tail = read, standing == nil { return try await readCrew(id) }
        if let standing { saw(.crew(standing)) }
        if case .unchanged = read { return nil }
        return standing
    }

    /// Takes back the newest message (INF-6763's plan, part 3): the strip reads it Reverted at the tap, and settles on
    /// the last turn the computer sends next. A refusal takes the mark back with the phone's words for it.
    public func takeBack(ask: String) async {
        guard canTakeBack else { return }
        let id = begin(.takeBack(ask: ask), nil)
        do {
            let result: PhoneTakeBackResult = try await request(.takeBack, args: [["askId": ask]])
            guard result.holds else { refuse(id, PhoneMessages.refuseNoMessageToRevert()); return }
            accept(id)
            readTurn()
        } catch { settle(id, after: error) }
    }

    /// A message that replaces the newest one (`replaces` on `inf:converse`): the computer takes that one back as it
    /// keeps this one, so the strip shows both at the tap, and a refusal takes both back.
    public func replace(_ ask: String, with send: PhoneIntent.Kind, args: [Any],
                        restore: (@MainActor () -> Void)? = nil) async throws {
        let mark = begin(.takeBack(ask: ask), nil)
        do {
            try await change(send, .converse, args: args, restore: restore)
            accept(mark)
        } catch {
            if ledger.intent(mark)?.state == .sent {
                if case PhoneError.unconfirmed = error { ledger.lose(mark, welcome: welcomes) }
                else if error is CancellationError { ledger.lose(mark, welcome: welcomes) }
                else { ledger.drop(mark); refold() }
            }
            throw error
        }
    }

    /// A record's task or transcript as the screens show it, with the pending intents drawn over it.
    public func shown(_ task: PhoneTask) -> PhoneTask { PhoneIntentFold.task(task, ledger.intents) }
    public func shown(_ crew: PhoneCrew) -> PhoneCrew { PhoneIntentFold.crew(crew, ledger.intents) }

    /// A message to the first mate is on its way: the last turn shows it, marked sending.
    public var messageSending: Bool { ledger.intents.contains { if case .send = $0.kind { true } else { false } } }

    /// How long an accepted change may wait for the snapshot that shows it.
    static let acceptedWait: Duration = .seconds(15)

    private func begin(_ kind: PhoneIntent.Kind, _ restore: (@MainActor () -> Void)?) -> Int {
        let id = ledger.add(kind)
        if let restore { restorers[id] = restore }
        changeNotice = nil
        if let place = ledger.intent(id)?.place { takenBack[place] = nil }
        refold()
        return id
    }

    /// The home accepted it. The snapshot that holds the change retires it; one that never comes lets it go quietly.
    private func accept(_ id: Int) {
        ledger.accept(id)
        guard ledger.intent(id)?.state == .accepted else { restorers.removeValue(forKey: id); return }
        // Ids are never reused, so a reconnect in between leaves the wait to end as it would have.
        Task { [weak self] in
            try? await Task.sleep(for: Self.acceptedWait)
            guard let self, self.ledger.intent(id)?.state == .accepted else { return }
            self.ledger.drop(id); self.restorers.removeValue(forKey: id); self.refold()
        }
    }

    private func settle(_ id: Int, after error: Error) {
        guard ledger.intent(id)?.state == .sent else { return }
        switch error {
        case PhoneError.unconfirmed, is CancellationError: ledger.lose(id, welcome: welcomes)
        case PhoneError.unavailable: refuse(id, changeRefusal ?? error.localizedDescription)
        default: refuse(id, error.localizedDescription)
        }
    }

    private func refuse(_ id: Int, _ words: String) {
        guard let intent = ledger.drop(id) else { return }
        restorers.removeValue(forKey: id)?()
        say(words, at: intent)
        refold()
    }

    private func say(_ words: String, at intent: PhoneIntent) {
        changeNotice = PhoneChangeNotice(words: words, place: intent.place)
        if let place = intent.place { takenBack[place] = words }
    }

    /// The upright pill showed the notice, so its place's line has nothing left unseen to say.
    public func noticeShown(_ change: PhoneChangeNotice) {
        guard changeNotice == change, let place = change.place else { return }
        takenBack[place] = nil
    }

    /// A snapshot from the home: retire what it holds, void what changed under it, and take back with today's
    /// unconfirmed words what it contradicts after reconnecting.
    /// A held snapshot (`show` false) is still checked against every pending change, and shows with the catch-up.
    private func saw(_ snapshot: PhoneSnapshot, replayed: Bool = false, show: Bool = true) {
        if !show && ledger.intents.isEmpty { return }
        let before = ledger.intents.map(\.id)
        // A push the welcome replays can predate a change whose result was lost, so it settles only what it holds.
        let contradicted = ledger.saw(snapshot, welcome: replayed ? Int.min : welcomes)
        for intent in contradicted {
            restorers.removeValue(forKey: intent.id)?()
            say(PhoneError.unconfirmed.localizedDescription, at: intent)
        }
        let after = Set(ledger.intents.map(\.id))
        for id in before where !after.contains(id) { restorers.removeValue(forKey: id) }
        if !show { return }
        // A press, a line under a card or a message each change the rounds; cards and threads push for the first two.
        switch snapshot { case .cards, .thread, .turn: readStrip(); default: break }
        if after.count != before.count { refold(); return }
        switch snapshot {
        case .cards: cards = PhoneIntentFold.cards(syncedCards, ledger.intents)
        case .thread: threads = PhoneIntentFold.threads(syncedThreads, ledger.intents)
        case .board: board = PhoneIntentFold.board(syncedBoard, ledger.intents)
        case .turn: lastTurn = PhoneIntentFold.lastTurn(syncedTurn, ledger.intents)
        case .task, .crew: break
        }
    }

    /// Applies the held board deltas with one sort. A change waiting on the computer has already seen each one.
    private func foldHeldBoard() {
        guard let deltas = held?.deltas, !deltas.isEmpty else { return }
        held?.deltas = []
        guard let board = syncedBoard, let next = board.applying(run: deltas) else { return }
        syncedBoard = next
        saw(.board(next), replayed: true, show: false)
    }

    /// INF-2773: the one change a catch-up makes on the screens, at its last push or when the connection ends first.
    private func showHeld() {
        guard held != nil else { return }
        foldHeldBoard()
        guard let fold = held else { return }
        held = nil
        if fold.cardsChanged {
            let departed = fold.cards.filter { old in !syncedCards.contains { $0.id == old.id } }.map(\.id)
            for id in departed { Task { try? await self.readPast(id) } }
            observeCards(syncedCards)
        }
        refold(); readStrip()
        if fold.work { workRevision += 1 }
        if let busy = fold.busy { firstmateBusy = busy; firstmateObserved = true }
        if let computers = fold.computers { self.computers = computers }
        if !fold.panelPushes.isEmpty { onPanelPush?(fold.panelPushes) }
    }

    private func refold() {
        cards = PhoneIntentFold.cards(syncedCards, ledger.intents)
        threads = PhoneIntentFold.threads(syncedThreads, ledger.intents)
        board = PhoneIntentFold.board(syncedBoard, ledger.intents)
        lastTurn = PhoneIntentFold.lastTurn(syncedTurn, ledger.intents)
    }

    public convenience init(mac: JoinedMac, phone: PhoneIdentity) {
        self.init(mac: mac, phone: phone, sampleHome: nil)
    }

    /// The sample: every read and change goes to a home on this phone, so the app's own views draw it and nothing
    /// leaves the phone.
    public static func sample() -> ReadOnlySession {
        let home = PhoneSampleHome()
        return ReadOnlySession(mac: home.mac, phone: nil, sampleHome: home)
    }

    private init(mac: JoinedMac, phone: PhoneIdentity?, sampleHome: PhoneSampleHome?) {
        self.mac = mac; self.phone = phone; self.sampleHome = sampleHome
        ownThemes = PhoneOwnThemes.saved()[mac.pin] ?? []
        savedProjectFocus = PhoneProjectFocus.saved(computer: mac.pin)
        cardDrafts = PhoneCardDrafts(
            send: { [weak self] cardID, change in
                guard let self else { throw PhoneError.unavailable }
                return try await self.ask(.draft, [.string(cardID), change])
            },
            canSend: { [weak self] in self?.homeKeepsDrafts == true && self?.canChange == true })
        // An initializer's own writes run no observers, so the saved focus holds from the start (`PhoneProjectFocus.held`).
        settleHome()
    }

    /// Reads the computer's crew grouping at each welcome; a look push carries each later change.
    private func readCrewGrouping() {
        guard homeGroupsCrew, contact == "in-reach" else { return }
        Task { [weak self] in
            guard let value = try? await self?.request(.crewGrouping, as: PhoneJSON.self), let self, self.homeGroupsCrew,
                  let grouping = value["grouping"].text else { return }
            self.crewGrouping = grouping
        }
    }

    /// The phone's Appearance switch: the computer's own look changes, and every screen of it follows.
    public func setCrewGrouping(_ grouping: String) async throws {
        let value = try await request(.crewGroupingSet, args: [["grouping": grouping]], as: PhoneJSON.self)
        crewGrouping = value["grouping"].text ?? grouping
    }

    /// Reads every open card's draft, once the cards are read at each welcome and whenever a card or opening arrives.
    private func readDrafts() {
        guard homeKeepsDrafts, contact == "in-reach" else { return }
        Task { [weak self] in
            guard let value = try? await self?.ask(.drafts, []), let self, self.homeKeepsDrafts else { return }
            self.cardDrafts.welcome(value.list.compactMap(PhoneCardDraft.init))
        }
    }

    /// INF-2668: the captain's patience, two missed heartbeats. In reach may stay this long on a quiet connection.
    nonisolated static let patience: Duration = .seconds(20)

    /// The words follow `contact`, except that In reach stays until the computer was last heard `patience` ago.
    private func settleReach() {
        reachTimer?.cancel(); reachTimer = nil
        if reach == "in-reach", contact != "in-reach", contact != "removed", let heard {
            let due = heard + Self.patience
            if ContinuousClock.now < due {
                reachTimer = Task { [weak self] in
                    try? await Task.sleep(until: due)
                    guard !Task.isCancelled else { return }
                    self?.settleReach()
                }
                return
            }
        }
        // INF-4207 piece 2: once the words left In reach, a catch-up is named until what was missed is read; a redial
        // the words never showed stays In reach.
        let target = catchingUp != nil && reach != "in-reach" && (contact == "in-reach" || contact == "reaching")
            ? "catching-up" : contact
        guard reach != target else { return }
        reach = target
        // Only Out of reach said while the phone keeps trying makes the next In reach a return.
        if reach == "lost", loop != nil { missed = true }
    }

    /// Anything from the computer: a frame or a pong.
    private func hear() {
        heardAt = Date(); heard = .now
        if doubted != nil { doubted = nil; replacing?.cancel(); replacing = nil }
    }

    /// INF-2157: the app's reopen, and a change of network, start the loop or, while it runs, look again at once:
    /// a kept connection must answer a ping within `reopenAnswer`, and a wait between rounds ends now.
    public func start() {
        guard !removed else { return }
        guard loop == nil else { lookAgain(); return }
        generation += 1
        let current = generation
        contact = "reaching"
        loop = Task { [weak self] in await self?.run(generation: current) }
    }

    /// INF-2157, INF-2668: the least time a kept connection has to answer the reopen's ping; a slower measured round
    /// trip gives it `roundTrips` of those instead. Unanswered, it is doubted, never cut: a replacement is dialed and
    /// the kept connection is cut only once the replacement opened, unless the kept one is heard first.
    static let reopenAnswer: Duration = .seconds(5)
    static let roundTrips = 4
    /// INF-2668: how long the phone waits on an answer before the silence counts. A ping's pong waits behind an answer
    /// on its way, so while a greeting or read is out the phone gives it twice `patience`.
    static let answerWait: Duration = .seconds(40)
    /// How often a quiet connection is pinged: twice in `patience`.
    nonisolated public static let pingEvery: Duration = .seconds(10)
    /// INF-2668: the longest wait between failed rounds, so a computer that comes back is found within 15 s.
    static let longestWait: Double = 14
    /// INF-2157 (RFC 8305's attempt delay): the private network's lead over the other addresses, so it wins when both answer.
    static let privateLead: Duration = .milliseconds(250)
    /// How long a round's addresses have to open before the round fails, as the watchdog allowed one address before.
    static let dialLimit: Duration = .seconds(10)

    /// Whether a greeting or a read is still out, which gives a quiet connection `answerWait` rather than `patience`.
    /// The weak-link tests read it too, to start a silence the captain's 20 s applies to.
    var awaitsAnswer: Bool { contact != "in-reach" || !waitingSince.isEmpty }

    /// Why the last connection that opened ended, for the app-hosted tests.
    enum Cut: Equatable { case unanswered, quiet, failed }
    @ObservationIgnored private(set) var lastCut: Cut?
    /// When the wait between rounds is due to end, while the loop waits.
    @ObservationIgnored private(set) var pausedUntil: ContinuousClock.Instant?
    @ObservationIgnored private var pause: CheckedContinuation<Void, Never>?
    @ObservationIgnored private var pauseTimer: Task<Void, Never>?
    @ObservationIgnored private var checking: any PhoneSocket?
    /// The last ping's round trip, which scales the reopen's wait.
    @ObservationIgnored private var roundTrip: Duration = .zero
    /// The kept connection a reopen's ping found unanswered, and the dial of its replacement.
    @ObservationIgnored private var doubted: any PhoneSocket?
    @ObservationIgnored private var replacing: Task<Void, Never>?
    @ObservationIgnored private var replacement: Dialed?
    @ObservationIgnored private var cutting: Cut?
    /// A reopen or a change of network ended the wait, so the next round says it is reaching again.
    @ObservationIgnored private var woken = false

    private func lookAgain() {
        if pause != nil { woken = true; contact = "reaching" }
        endPause()
        guard contact == "in-reach", let socket, checking !== socket, doubted == nil else { return }
        checking = socket
        let sent = ContinuousClock.now
        ping(socket)
        let wait = max(Self.reopenAnswer, roundTrip * Self.roundTrips)
        Task { [weak self, weak socket] in
            var since = sent
            while true {
                try? await Task.sleep(until: since + wait)
                guard let self, let socket, self.socket === socket, self.checking === socket else { return }
                // A connection still receiving is answering, however slowly, so the check goes on from what it last
                // sent; a frame already on its way when the ping left proves nothing about the path after it.
                if let heard = self.heard, heard > since { since = heard; continue }
                self.checking = nil
                self.doubt(socket)
                return
            }
        }
    }

    private func ping(_ socket: any PhoneSocket) {
        let sent = ContinuousClock.now
        socket.sendPing { [weak self, weak socket] error in
            Task { @MainActor in
                guard let self, let socket, self.socket === socket else { return }
                if self.checking === socket { self.checking = nil }
                if error != nil { self.cut(socket, .failed) } else { self.roundTrip = .now - sent; self.hear() }
            }
        }
    }

    /// INF-2668: keeps a doubted connection while its replacement dials, and cuts it only once the replacement
    /// opened. Hearing the kept connection first ends the doubt and the dial.
    private func doubt(_ socket: any PhoneSocket) {
        doubted = socket
        let current = generation
        replacing = Task { [weak self] in
            guard let self else { return }
            let dialed = await self.dial(PhoneAddresses.preferred(self.mac.addresses + self.discoveries), generation: current)
            guard let dialed else {
                // No replacement opened: the kept connection stays, under the watchdog, and a later reopen checks it again.
                if !Task.isCancelled, self.doubted === socket { self.doubted = nil; self.replacing = nil }
                return
            }
            guard !Task.isCancelled, self.alive(current), self.doubted === socket, self.socket === socket else {
                dialed.transport?.close(); return
            }
            self.replacing = nil; self.doubted = nil
            self.replacement = dialed
            self.cut(socket, .unanswered)
        }
    }

    private func waitBetweenRounds(_ wait: Duration) async {
        let until = ContinuousClock.now + wait
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            pause = continuation; pausedUntil = until
            pauseTimer = Task { [weak self] in
                try? await Task.sleep(until: until)
                self?.endPause()
            }
        }
    }

    private func endPause() {
        pauseTimer?.cancel(); pauseTimer = nil; pausedUntil = nil
        let continuation = pause; pause = nil
        continuation?.resume()
    }

    public func stop() {
        showHeld()
        generation += 1
        loop?.cancel(); loop = nil
        endPause()
        replacing?.cancel(); replacing = nil; doubted = nil
        replacement?.transport?.close(); replacement = nil
        finishLeave(PhoneError.unavailable)
        failCalls(); notice = nil; access = "read"; firstmateBusy = false; firstmateObserved = false; firstmateFolding = false
        socket?.cancel(with: .goingAway, reason: nil); socket = nil; serving = nil; servingOverTailscale = false
        transport?.close(); transport = nil
        // A deliberate close has nothing to be patient about: the words follow at once, so a reopen reads Reaching
        // until its dial is in reach rather than an In reach no connection backs.
        heard = nil
        contact = "lost"
        settleReach()
    }

    /// INF-4207 piece 9: what Take over rests on at one computer that keeps a copy, read from it over its own link.
    public func takeOverOffer(_ standby: PhoneStandby) async throws -> PhoneTakeOverOffer {
        guard let phone else { throw PhoneError.unavailable }
        return try await StandbyLink.offer(standby, phone: phone)
    }

    /// INF-4207 piece 9: asks one computer that keeps a copy to take over, once the person confirmed it on this phone.
    /// Once it started the first mate the phone looks for the home again at once: the computer that took over answers
    /// at the home's own key with the next number, at addresses each welcome already gave.
    public func takeOver(_ standby: PhoneStandby, id: UUID) async throws -> PhoneTakeOverOffer.Answer {
        guard let phone else { throw PhoneError.unavailable }
        let answer = try await StandbyLink.takeOver(standby, phone: phone, id: id)
        if answer.state == .started { start() }
        return answer
    }

    /// Reach it at another address, while the computer is out of reach: the typed address is dialed once, pinned to
    /// the kept key, and only an address that answered with it is kept, first in the paired record's addresses; the
    /// phone then dials again at once. The address joins the record as it is after the dial, which a welcome or a
    /// move may have changed meanwhile, and only while it still keeps the key the dial was pinned to.
    public func reachAt(_ text: String) async -> PhoneMoveReach.Outcome {
        let pinned = mac.pin
        let (outcome, next) = await PhoneMoveReach.tryAddress(text, mac: mac, dial: moveReachDial)
        guard next != nil, case .reached(let at) = outcome, !removed, mac.pin == pinned else { return outcome }
        mac = PhoneMoveReach.kept(mac, at: at); onMacChanged?(mac)
        giving = at
        start()
        return outcome
    }

    /// Gives the computer the address Try it kept, once, as a computer's window does: only when the connection now in
    /// reach was dialed there, which the dial pinned to the computer's key, and only to a computer that keeps one.
    /// A lost answer is not sent again.
    private func giveAddress() {
        guard let at = giving else { return }
        giving = nil
        guard reachedAddress == at, homeKeepsGivenAddresses, access == "full" else { return }
        Task { _ = try? await request(.devicesAddedAddressAdd, args: [at], as: PhoneJSON.self) }
    }

    public func found(addresses: [String]) {
        discoveries = Array(Set(addresses)).sorted()
    }

    public func leave() async throws {
        guard contact == "in-reach", let socket, !leaving else { throw PhoneError.unavailable }
        leaving = true; leaveStarted = Date()
        defer { leaving = false; leaveStarted = nil }
        try await withCheckedThrowingContinuation { continuation in
            leaveContinuation = continuation
            Task {
                do { try await send(["t": "leave"], on: socket) }
                catch {
                    if self.socket === socket { finishLeave(error) }
                }
            }
        }
    }

    private func cut(_ socket: any PhoneSocket, _ why: Cut) {
        guard self.socket === socket else { return }
        // The first reason holds: cancelling fails every ping still out, which is not why it was cut.
        if cutting == nil { cutting = why }
        socket.cancel(with: .goingAway, reason: nil)
        transport?.close()
    }

    private func finishLeave(_ error: Error? = nil) {
        let continuation = leaveContinuation; leaveContinuation = nil
        if let error { continuation?.resume(throwing: error) } else { continuation?.resume() }
    }

    func alive(_ current: Int) -> Bool { !Task.isCancelled && !removed && current == generation }

    var dialPhone: PhoneIdentity? { phone }

    func recordDialFailure(status: Int?) -> Bool {
        if status == 401 { refused += 1 } else if status != nil { refused = 0 }
        guard refused >= 2 else { return false }
        removed = true; clearContent(); contact = "removed"
        finishLeave(); onRemoved?()
        return true
    }

    /// Each round dials saved and nearby addresses directly first, and when Tailscale in this app is running joins
    /// Tailscale attempts after `PhoneTailscaleRoutePolicy.tailscaleLead` (1.5 s) in the same `dialLimit` round so
    /// whichever opens first wins. "Out of reach" is said once a whole round failed; until then the words say it is reaching.
    private func run(generation current: Int) async {
        var attempt = 0
        while alive(current) {
            failCalls()
            pending.removeAll(); waitingSince.removeAll(); dirty.removeAll(); ready.removeAll()
            catchingUp = nil
            access = "read"; firstmateBusy = false; firstmateObserved = false; firstmateFolding = false
            // Out of reach stays while later rounds try again on their own; a reopen says it is reaching.
            if attempt == 0 || woken { contact = "reaching" }
            woken = false
            // A replacement that opened while its doubted connection was cut is served without dialing again.
            var dialed = replacement; replacement = nil
            if dialed == nil, let sampleHome { dialed = Dialed(address: sampleHome.address, transport: nil, socket: sampleHome.connect(), overTailscale: false) }
            if dialed == nil { dialed = await dial(PhoneAddresses.preferred(mac.addresses + discoveries), generation: current) }
            guard alive(current) else { dialed?.transport?.close(); return }
            if let dialed, await serve(dialed, generation: current) {
                attempt = 0
                continue
            }
            guard alive(current) else { return }
            contact = "lost"
            homeLost = true
            finishLeave(PhoneError.unavailable)
            attempt += 1
            await waitBetweenRounds(Self.wait(after: attempt))
        }
    }

    /// INF-2668: 2, 4, 8 s and so on between failed rounds, each up to a quarter longer at random, never past
    /// `longestWait`. A reopen or a change of network still ends the wait at once.
    static func wait(after attempt: Int, random: Double = Double.random(in: 1...1.25)) -> Duration {
        let doubling = pow(2, Double(min(max(attempt, 1), 5)))
        return .milliseconds(Int(min(longestWait, doubling * random) * 1000))
    }

    /// Greets the opened socket and reads it until it ends; true when the computer was in reach on it.
    private func serve(_ dialed: Dialed, generation current: Int) async -> Bool {
        let (address, transport, socket) = (dialed.address, dialed.transport, dialed.socket)
        self.socket = socket; self.transport = transport; serving = address; servingOverTailscale = dialed.overTailscale; cutting = nil
        var reached = false
        var hello: [String: Any] = ["t": "hello", "protocolVersion": PhoneContract.version,
            "as": "view", "viewFloor": PhoneContract.viewFloor, "system": "ios", "spellings": ["inf"],
            "changes": [PhoneContract.frameParts, PhoneContract.cardAnnotations, PhoneGoogleWords.signInReturn, PhoneContract.secretsAsk, PhoneContract.secretsBring,
                        PhoneContract.cardAnswerSkipped, PhoneContract.cardDrafts, PhoneContract.settingsCurrent,
                        PhoneContract.choiceAttachments, PhoneContract.cardAnsweredByCrewmate, PhoneContract.catchUpShown,
                        PhoneContract.removalNotice,
                        PhoneContract.crewGrouping, PhoneContract.automationSeveralTimes, PhoneContract.sentPictures,
                        PhoneContract.sentFiles, PhoneContract.planStepsInBody, PhoneContract.projectFileRules,
                        PhoneContract.pastCardFiles, PhoneContract.crewmateTranscriptTails,
                        PhoneContract.homeMoveReachPhone]]
        if let epoch { hello["cursor"] = ["epoch": epoch, "seq": sequence] }
        // Its own version, as Settings shows it, which the computer's Devices lists.
        if let version = PhoneAppVersion.forHello(Bundle.main.infoDictionary) { hello["appVersion"] = version }
        let opened = ContinuousClock.now
        // INF-2668: the connection is cut for silence alone, never because an answer is slow. Quiet for `patience`
        // while nothing is awaited, or for `answerWait` while a greeting or read is out, it is cut and redialed.
        let watchdog = Task { [weak self, weak socket] in
            var pinged = ContinuousClock.now
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, let self, let socket, self.socket === socket else { return }
                let leaveWait = self.leaveStarted.map { Date().timeIntervalSince($0) > 15 } ?? false
                if leaveWait { self.cut(socket, .quiet); return }
                let since = max(opened, self.heard ?? opened)
                if ContinuousClock.now - since > (self.awaitsAnswer ? Self.answerWait : Self.patience) {
                    self.cut(socket, .quiet); return
                }
                // A computer that answers pings but not a read for `answerWait`, while it sends nothing else, is stuck.
                let oldest = self.waitingSince.values.min().map { Date().timeIntervalSince($0) } ?? 0
                if oldest > Double(Self.answerWait.components.seconds),
                   ContinuousClock.now - max(opened, self.framed ?? opened) > Self.answerWait {
                    self.cut(socket, .quiet); return
                }
                if ContinuousClock.now - pinged >= Self.pingEvery {
                    pinged = .now
                    self.ping(socket)
                }
            }
        }
        defer { watchdog.cancel() }
        var parts = PhoneParts()
        // INF-6476: a read waits on the socket from the greeting until the socket ends, while the frames before it are
        // still being read. URLSession keeps the computer's close code only for a read waiting when the close arrives:
        // a send after the close, with no read waiting, fails the whole socket with no code, so a removal pushed right
        // behind a frame the phone answers was read as a lost connection. The reader ends when `transport` closes; the
        // sample's connection has no transport, so its socket is cancelled as this serve ends, which ends its reader.
        // INF-7084: a send still going as the close arrives loses the code even with a read waiting, so a computer
        // that lists `removalNotice` says `unpaired` as a frame first, which the reader always gets.
        let (messages, delivered) = AsyncThrowingStream<URLSessionWebSocketTask.Message, Error>.makeStream()
        Task.detached { [socket] in
            do { while true { delivered.yield(try await socket.receive()) } } catch { delivered.finish(throwing: error) }
        }
        defer { if transport == nil { socket.cancel(with: .goingAway, reason: nil) } }
        var reading = messages.makeAsyncIterator()
        var welcomed = false
        do {
            helloSent = .now
            try await send(hello, on: socket)
            while !Task.isCancelled {
                // The stream ends without an error only when this task is cancelled.
                guard let message = try await reading.next() else { throw CancellationError() }
                guard current == generation, !Task.isCancelled else { break }
                guard case .string(let text) = message else { throw PhoneError.invalidReply }
                // INF-2832: each part of a long frame is the computer sending, heard as it arrives; the frame is read
                // once whole, so an answer still arriving is never cut as a stuck one. A welcome is heard only once it
                // is this phone's home (`receive`), so neither are its parts: a refused home whose welcome runs past one
                // piece would otherwise be heard at every attempt, and the words would stay at Live.
                guard let whole = try parts.read(text) else {
                    if welcomed { hear(); framed = .now }
                    continue
                }
                // INF-2566: the frame is parsed and its payload decoded off the main thread, then read here in order.
                let frame = try await PhoneFrame.decode(whole, reads: pending, home: mac.name, panels: panelsHear)
                guard current == generation, !Task.isCancelled else { break }
                try await receive(frame, on: socket)
                if frame.frame["t"] as? String == "welcome" { welcomed = true }
                guard current == generation, !Task.isCancelled, !removed else { break }
                if contact == "in-reach" { refused = 0; reached = true }
            }
        } catch {
            guard current == generation, !Task.isCancelled else {
                if current == generation { showHeld() }
                transport?.close(); return reached
            }
            lastCut = cutting ?? .failed; cutting = nil
            if socket.closeCode.rawValue == 4401 {
                removed = true; clearContent()
                contact = "removed"; finishLeave(); onRemoved?()
            } else {
                finishLeave(PhoneError.unavailable)
            }
        }
        if current == generation { showHeld() }
        owed.formUnion(pending.values)
        failCalls(); firstmateBusy = false; firstmateObserved = false; firstmateFolding = false
        transport?.close()
        guard current == generation else { return reached }
        self.socket = nil; self.transport = nil; serving = nil; servingOverTailscale = false; checking = nil
        if doubted === socket { doubted = nil; replacing?.cancel(); replacing = nil }
        return reached
    }

    private func receive(_ decoded: PhoneFrame, on socket: any PhoneSocket) async throws {
        let frame = decoded.frame
        guard let kind = frame["t"] as? String else { throw PhoneError.invalidReply }
        // A welcome is heard only once it is this phone's home: a home it refuses never keeps the words at In reach.
        if kind != "welcome" { hear(); framed = .now }
        // A held catch-up covers only the run of replayed pushes; anything else shows it first.
        if kind != "push" { showHeld() }
        switch kind {
        case "welcome":
            guard let epoch = frame["epoch"] as? String, !epoch.isEmpty,
                  let seq = frame["seq"] as? Int, seq >= 0,
                  let catchUp = frame["catchUp"] as? String, ["replay", "reload"].contains(catchUp)
            else { throw PhoneError.invalidReply }
            // A home a move left behind is never this phone's home again: it waits for the new one.
            let homeNumber = PhoneHomeMove.number(inWelcome: frame)
            guard PhoneHomeMove.accepts(welcome: homeNumber, known: mac.homeNumber) else { throw PhoneError.wrongMac }
            // INF-4207 piece 9: a second first mate that says the same number after another takeover is refused too.
            guard !PhoneTakeOver.secondHome(frame, mac: mac) else { throw PhoneError.wrongMac }
            hear(); framed = .now
            if let welcomed = PhoneTakeOver.welcomed(mac, frame: frame) { mac = welcomed; onMacChanged?(mac) }
            if let kept = PhoneHomeMove.kept(mac, welcome: homeNumber) { mac = kept; onMacChanged?(mac) }
            if catchUp == "reload" { self.sequence = seq; primed = false; notified = [:]; awaited = []; caughtUp = false; owed = [] }
            access = frame["access"] as? String == "full" ? "full" : "read"
            homeVersion = frame["protocolVersion"] as? String
            self.epoch = epoch
            welcomeSeq = seq
            if catchUp == "replay", seq > sequence {
                held = HeldCatchUp(cards: syncedCards, boardSeq: syncedBoard?.seq ?? -1)
            }
            welcomes += 1
            refused = 0
            if let name = frame["name"] as? String, !name.isEmpty {
                mac.name = name; onMacChanged?(mac)
            }
            if let alternatives = frame["addresses"] as? [String] {
                // Metadata belongs to this pinned, authenticated socket, never to discovery.
                // Keep old fallbacks (and the working route); refresh never restarts the socket.
                let refreshed = Array(PhoneAddresses.preferred(alternatives + mac.addresses).prefix(25))
                if !refreshed.isEmpty && refreshed != mac.addresses {
                    mac.addresses = refreshed; onMacChanged?(mac)
                }
            }
            let homeChanges = PhoneChangeNames.listed(inWelcome: frame)
            // A major folds every earlier change name in, so a home from sceneObservationsSince on has them without naming them.
            let homeMajor = ((frame["protocolVersion"] as? String)?.split(separator: ".").first).flatMap { Int($0) } ?? 0
            sharedCardSeen = homeMajor >= PhoneContract.cardCurrentUpdateSeenSince
                || homeChanges.contains(PhoneContract.cardCurrentUpdateSeen)
            sceneObservations = homeMajor >= PhoneContract.sceneObservationsSince
                || homeChanges.contains(PhoneContract.sceneObservations)
            // Major 16 folded the names below in and kept views: a home from it on has them, and one on major 15 lists them.
            let folded = homeMajor >= PhoneContract.foldedInto16Since
            cardNotes = folded || homeChanges.contains(PhoneContract.cardAnnotations)
            homeTakesUsage = homeMajor >= PhoneContract.phoneDiagnosticsSince
                || homeChanges.contains(PhoneDiagnosticEvent.change)
            homeTakesSignInReturn = folded || homeChanges.contains(PhoneGoogleWords.signInReturn)
            homeLeavesClosed = folded || homeChanges.contains(PhoneContract.boardWithoutClosed)
            homeReadsSkips = homeChanges.contains(PhoneContract.cardAnswerSkipped)
            homeKeepsDrafts = homeChanges.contains(PhoneContract.cardDrafts)
            homeTakesChoiceAttachments = homeChanges.contains(PhoneContract.choiceAttachments)
            homeTakesPictureSets = homeChanges.contains(PhoneContract.pictureSets)
            homeTakesCrewmateFiles = homeChanges.contains(PhoneContract.crewmateTabFiles)
            homeHoldsTranscripts = homeChanges.contains(PhoneContract.crewmateTranscriptHeld)
            homeHearsShown = homeChanges.contains(PhoneContract.catchUpShown)
            homeTakesBack = homeChanges.contains(PhoneContract.takeBackMessage)
            homeGroupsCrew = homeChanges.contains(PhoneContract.crewGrouping)
            homePreviewsRule = homeChanges.contains(PhoneContract.automationPreviewRule)
            if !homeGroupsCrew { crewGrouping = "computer" }
            homeWorksOutOwnThemes = homeChanges.contains(PhoneContract.ownThemesWorked)
            homeTakesPushes = homeChanges.contains(PhoneContract.phonePush)
            homeTakesWithdrawals = homeChanges.contains(PhoneContract.phonePushWithdraw)
            homeTakesPhoneTailscale = homeChanges.contains(PhoneContract.phoneTailscale)
            homeKeepsGivenAddresses = homeChanges.contains(PhoneContract.homeAddedAddresses)
            servesPanels = folded || homeChanges.contains(PhonePanelRequest.change)
            servesAppPanels = servesPanels && homeChanges.contains(PhonePanelRequest.appPanelsChange)
            let grants = servesPanels && homeChanges.contains(PhonePanelRequest.settingsChange) && access == "full"
            if grants != panelChangesOn { panelChangesOn = grants; onPanelGrant?() }
            if catchUp == "reload" { resyncOnReach = true }
            homeUpdates = PhoneHomeUpdate.supported(homeVersion: frame["protocolVersion"] as? String,
                                                    changes: homeChanges)
            if !homeUpdates { homeUpdate = nil }
            homeHearsWhileReading = folded
                || homeChanges.contains(PhoneContract.messagesWhileReading)
            closedRowsWanted = false
            if !sceneObservations { computers = [] }
            sceneGeneration += 1
            contact = "reaching"
            // INF-2668: a replay brings every push the phone missed, so what it holds is current once the replay is
            // read; only the scene's two small reads, and reads a cut left unanswered, go again, unawaited. A change
            // whose result was lost still waits on the full reads that settle it.
            let lost = ledger.intents.contains { if case .unknown = $0.state { true } else { false } }
            // INF-4207 piece 2: a catch-up after the phone was in reach before is named; the first connection is not one.
            let named = reaches > 0
            if catchUp == "replay", caughtUp, !lost {
                catchingUp = named && seq > sequence ? "replay" : nil
                let again = owed.union(sceneObservations ? [PhoneRequest.conversationState.rawValue, PhoneRequest.computers.rawValue] : [])
                ready.formUnion(initialReads); markReady(PhoneContract.cards)
                for channel in again.sorted() {
                    guard self.socket === socket, !Task.isCancelled else { return }
                    try await refresh(channel, on: socket)
                }
                return
            }
            catchingUp = named ? "reload" : nil
            for channel in initialReads {
                guard self.socket === socket, !Task.isCancelled else { return }
                try await refresh(channel, on: socket)
            }
        case "push":
            guard epoch != nil, let seq = frame["seq"] as? Int else { throw PhoneError.invalidReply }
            if seq <= sequence { return }
            guard seq == sequence + 1 else { epoch = nil; throw PhoneError.invalidReply }
            sequence = seq
            let replayed = seq <= welcomeSeq
            if !replayed { showHeld() }
            let holding = held != nil
            defer { if seq >= welcomeSeq { showHeld(); settleCatchUp() } }
            if holding, frame["channel"] as? String == "inf:cards" {
                guard frame["payload"] != nil else { throw PhoneError.invalidReply }
                syncedCards = try decoded.cards(); held?.cardsChanged = true
                saw(.cards(syncedCards), replayed: true, show: false)
            } else if frame["channel"] as? String == "inf:cards" {
                guard frame["payload"] != nil else { throw PhoneError.invalidReply }
                let updated = try decoded.cards()
                let departed = syncedCards.filter { old in !updated.contains { $0.id == old.id } }.map(\.id)
                syncedCards = updated
                for id in departed { Task { try? await self.readPast(id) } }
                observeCards(syncedCards)
                saw(.cards(updated), replayed: replayed)
                // A replayed push can predate a lost change, so the cards read sent at the welcome still settles it.
                if !replayed { supersede(PhoneContract.cards) }
            }
            if frame["channel"] as? String == "inf:computers:presence", frame["payload"] != nil, sceneObservations {
                if holding { held?.computers = try decoded.computers() } else { computers = try decoded.computers() }
                supersede(PhoneRequest.computers.rawValue)
            }
            if holding, frame["channel"] as? String == "inf:tasks", frame["payload"] != nil {
                syncedBoard = try decoded.board()
                held?.deltas = []; held?.boardSeq = syncedBoard!.seq; held?.work = true
                saw(.board(syncedBoard!), replayed: true, show: false)
            } else if frame["channel"] as? String == "inf:tasks", frame["payload"] != nil {
                syncedBoard = try decoded.board()
                saw(.board(syncedBoard!), replayed: replayed)
                if !replayed { supersede(PhoneRequest.board.rawValue) }
                workRevision += 1
            }
            // A delta folds onto the board held, as on the Mac (INF-1854); a full read is the contract's resync path
            // for a delta with no base to apply to.
            if holding, let base = held?.boardSeq, frame["channel"] as? String == "inf:tasks:delta", frame["payload"] != nil {
                let delta = try decoded.delta()
                if delta.seq <= base {
                    // Older than the board held, as `applying` passes it over.
                } else if syncedBoard != nil, delta.baseSeq == base {
                    held?.deltas.append(delta); held?.boardSeq = delta.seq; held?.work = true
                    // A change waiting on the computer sees every board, as it does one push at a time.
                    if !ledger.intents.isEmpty { foldHeldBoard() }
                } else {
                    foldHeldBoard()
                    try await refresh(PhoneRequest.board.rawValue, on: socket)
                }
            } else if frame["channel"] as? String == "inf:tasks:delta", frame["payload"] != nil {
                let delta = try decoded.delta()
                if let held = syncedBoard, let next = held.applying(delta) {
                    if next.seq != held.seq { syncedBoard = next; saw(.board(next), replayed: replayed); if !replayed { supersede(PhoneRequest.board.rawValue) }; workRevision += 1 }
                } else {
                    try await refresh(PhoneRequest.board.rawValue, on: socket)
                }
            }
            if frame["channel"] as? String == "inf:event", let event = frame["payload"] as? [String: Any], let type = event["type"] as? String {
                if type == "firstmate_state", let busy = event["busy"] as? Bool {
                    if holding { held?.busy = busy } else { firstmateBusy = busy; firstmateObserved = true }
                    // A shortening replayed while reconnecting is over by now, so only a live one plays.
                    let folding = !replayed && event["folding"] as? Bool == true
                    if folding && !firstmateFolding { firstmateFoldStarts += 1 }
                    firstmateFolding = folding
                    if sceneObservations { supersede(PhoneRequest.conversationState.rawValue) }
                }
                // A reaction replayed while reconnecting is not played (INF-2773: a caught-up replay is in reach).
                if contact == "in-reach", !replayed, let signal = PhoneSceneSignal.read(event) { onSceneSignal?(signal) }
                if type == "firstmate_emote", contact == "in-reach", !replayed, let emote = event["emote"] as? String { onEmote?(emote) }
                if type == "user_turn" || type == "firstmate_reply" {
                    try await refresh(PhoneRequest.lastTurn.rawValue, on: socket)
                }
                if ["task_changed", "task_event", "turn_end", "tool_execution_end"].contains(type) {
                    if holding { held?.work = true } else { workRevision += 1 }
                }
            }
            if panelsHear, let channel = frame["channel"] as? String, PhonePanelRequest.pushes.contains(channel),
               let payload = frame["payload"], let value = decoded.panelPayload ?? (try? PhoneJSON.read(payload)) {
                // Each page's reads then run once for the whole replay rather than once a push.
                if held != nil { held?.panelPushes.append(PhonePanelPush(channel: channel, payload: value)) }
                else { onPanelPush?([PhonePanelPush(channel: channel, payload: value)]) }
                for page in readPages.values { page.push(channel, value) }
            }
            if frame["channel"] as? String == "inf:secrets:changed" { onSecretsChanged?() }
            // The look, pushed whole whenever a screen changes it; a computer that lists the change always names its grouping's absence.
            if homeGroupsCrew, frame["channel"] as? String == "inf:shell:preferences",
               let look = (frame["payload"] as? [String: Any])?["appearance"] as? [String: Any] {
                crewGrouping = look["crewGrouping"] as? String ?? "computer"
            }
            // Saving, changing or removing an own theme changes the look; a replay ends in the welcome's own read.
            if !replayed, homeWorksOutOwnThemes, frame["channel"] as? String == "inf:shell:preferences" {
                Task { [weak self] in try? await self?.readOwnThemes() }
            }
            // A replay ends in reach, where the open page reads again anyway.
            if !replayed, let channel = frame["channel"] as? String,
               Self.settingsPushes.contains(channel)
                || (channel == "inf:event" && Self.settingsEvents.contains((frame["payload"] as? [String: Any])?["type"] as? String ?? "")) {
                settingsRevision += 1
            }
            // A page opens only as it is asked; an ending still ends the wait after a reconnect.
            if frame["channel"] as? String == "inf:app:sign-in-page", !replayed, let page = PhoneSignInPage(frame["payload"]) {
                onSignInPage?(page)
            }
            if frame["channel"] as? String == "inf:app:sign-in-ended", let id = (frame["payload"] as? [String: Any])?["id"] as? String {
                onSignInEnded?(id)
            }
            if frame["channel"] as? String == "inf:cards:thread", let payload = frame["payload"] {
                let thread = try PhoneJSON.read(payload)
                if let id = thread["cardId"].text {
                    threadRevisions[id, default: 0] += 1
                    syncedThreads[id] = thread
                    saw(.thread(card: id, thread), replayed: replayed, show: !holding)
                }
            }
            if frame["channel"] as? String == "inf:event", let event = frame["payload"] as? [String: Any],
               let id = event["cardId"] as? String {
                if event["type"] as? String == "past_card_shown" {
                    Task { try? await self.readPast(id); self.showCardID = id }
                } else if event["type"] as? String == "open_card_shown" { showCardID = id }
            }
            // The Mac still owns feed wording. Only types that can change it cause a read.
            if frame["channel"] as? String == "inf:event",
               let event = frame["payload"] as? [String: Any], let type = event["type"] as? String,
               FeedChange(rawValue: type) != nil,
               type != "task_event" || event["feed"] as? Bool == true {
                try await refresh(PhoneContract.feed, on: socket)
            }
        case "result":
            guard let id = frame["id"] as? Int else { throw PhoneError.invalidReply }
            if let (_, continuation) = calls.removeValue(forKey: id) {
                waitingSince.removeValue(forKey: id)
                if frame["ok"] as? Bool == true, frame["value"] != nil {
                    if let answer = decoded.answer { continuation.resume(returning: answer) }
                    else { continuation.resume(throwing: PhoneError.invalidReply) }
                } else {
                    continuation.resume(throwing: PhoneError.refused((frame["error"] as? [String: Any])?["message"] as? String ?? frame["error"] as? String ?? PhoneMessages.phoneSessionRequestRefused()))
                }
                return
            }
            guard let channel = pending.removeValue(forKey: id) else { return }
            waitingSince.removeValue(forKey: id)
            guard frame["ok"] as? Bool == true, frame["value"] != nil else {
                throw PhoneError.invalidReply
            }
            switch channel {
            case PhoneContract.cards: syncedCards = try decoded.cards(); observeCards(syncedCards); saw(.cards(syncedCards))
            case PhoneContract.feed: activity = try decoded.feed()
            case PhoneRequest.board.rawValue: syncedBoard = try decoded.board(); saw(.board(syncedBoard!)); workRevision += 1
            case PhoneRequest.conversationState.rawValue: firstmateBusy = try decoded.conversation().busy; firstmateObserved = true
            case PhoneRequest.computers.rawValue: computers = try decoded.computers()
            case PhoneRequest.lastTurn.rawValue: syncedTurn = try decoded.lastTurn(); saw(.turn(syncedTurn))
            case PhoneRequest.firstRun.rawValue: firstRun = try decoded.firstRun()
            default: break
            }
            markReady(channel)
            if dirty.remove(channel) != nil { try await refresh(channel, on: socket) }
        case "live":
            // INF-5445 piece 2: another screen changed a card's draft. A frame missed while away is read at the next welcome.
            if frame["channel"] as? String == "inf:cards:draft", let payload = frame["payload"],
               let value = try? PhoneJSON.read(payload), let draft = PhoneCardDraft(value) {
                cardDrafts.heard(draft)
            }
            // The first mate moved: keep where the new home answers, then end this connection and dial there.
            if frame["channel"] as? String == PhoneHomeMove.movedChannel,
               let followed = PhoneHomeMove.followed(mac, payload: frame["payload"]) {
                mac = followed; onMacChanged?(mac)
                throw PhoneError.unavailable
            }
            // The home checks a move's addresses from this phone before the move (`home-move-reach-phone`).
            if frame["channel"] as? String == PhoneMoveReach.askChannel,
               let ask = PhoneMoveReach.ask(frame["payload"], deviceID: mac.deviceID) {
                answerReach(ask)
            }
            // INF-4207 piece 9: the computers that keep a copy, and the routes, as the home now lists them.
            if frame["channel"] as? String == PhoneStandbyContract.routes,
               let routed = PhoneTakeOver.routed(mac, payload: frame["payload"]) {
                mac = routed; onMacChanged?(mac)
            }
        case "unpaired":
            // INF-7084: this phone was removed. The computer waits for it to close the connection, since a close that
            // arrives while a read is still being sent is lost and the phone would read it as out of reach.
            removed = true; clearContent()
            contact = "removed"; finishLeave(); onRemoved?()
            socket.cancel(with: .normalClosure, reason: nil)
        default: break // Later envelope fields and frame kinds do not widen what this client sends.
        }
    }

    private func supersede(_ channel: String) {
        if let id = pending.first(where: { $0.value == channel })?.key {
            pending.removeValue(forKey: id); waitingSince.removeValue(forKey: id)
        }
        markReady(channel)
    }

    private func markReady(_ channel: String) {
        ready.insert(channel); owed.remove(channel)
        if initialReads.allSatisfy({ ready.contains($0) }) { caughtUp = true }
        guard reachReads.allSatisfy({ ready.contains($0) }) else { return }
        let reached = contact != "in-reach"
        if reached { reachRoute() }
        contact = "in-reach"
        if missed { missed = false; returns += 1 }
        if reached { reaches += 1; onSecretsChanged?(); wakeReachWaiters(); handUsage(); giveAddress(); onReached?(); readDrafts(); readCrewGrouping()
            if resyncOnReach { resyncOnReach = false; onPanelResync?(); for page in readPages.values { page.resync() } }
            conversationReadable = true; readStrip()
            if let id = openOnReach { openOnReach = nil; openCard(id) }
        }
        settleCatchUp()
    }

    /// INF-4207 piece 2: the catch-up ends once every first read has answered and the replay's last push is shown.
    private func settleCatchUp() {
        guard contact == "in-reach", caughtUp, sequence >= welcomeSeq, held == nil else { return }
        tellShown()
        catchingUp = nil
    }

    /// INF-6817 piece 2: the computer's catch-up line hears how long this connection's catch-up took to show, by this
    /// phone's clock, since the computer's own acknowledgment comes once the bytes arrive, before they are read.
    private func tellShown() {
        guard let sent = helloSent, let socket else { return }
        helloSent = nil
        guard homeHearsShown else { return }
        let ms = Int(((ContinuousClock.now - sent) / .milliseconds(1)).rounded())
        Task { try? await self.send(["t": "shown", "ms": max(0, ms)], on: socket) }
    }

    /// INF-2773: the route and its preference are worked out once per connection, in the step that turns it In reach,
    /// so nothing reads In reach beside the last connection's route while the catch-up's reads are still being sent.
    private func reachRoute() {
        guard let address = serving else { return }
        if reachedAddress != address { reachedAddress = address }
        if reachedOverTailscale != servingOverTailscale { reachedOverTailscale = servingOverTailscale }
        let preferred = Array(PhoneAddresses.preferred(mac.addresses + [address]).prefix(25))
        if mac.addresses != preferred {
            mac.addresses = preferred
            onMacChanged?(mac)
        }
    }

    // MARK: INF-2631: the phone's usage events go to its computer, which alone decides whether any leaves.

    /// Notes one usage event: it waits in memory until the computer is in reach, then is handed over once.
    public func noteUsage(_ event: PhoneDiagnosticEvent) {
        guard usage != nil, !removed else { return }
        usageWaiting.note(event, at: Date())
        handUsage()
    }

    /// Hands every waiting event to a computer in reach. One that does not take them, or that this phone may only read
    /// from, is sent nothing and keeps nothing. A lost answer is never sent again.
    private func handUsage() {
        guard let usage, contact == "in-reach", socket != nil else { return }
        guard homeTakesUsage, access == "full" else { usageWaiting.drop(); return }
        for argument in usageWaiting.handOver(as: usage) {
            Task { _ = try? await self.invoke(PhoneDiagnosticEvent.request, changes: true, args: [argument]) }
        }
    }

    private func refresh(_ channel: String, on socket: any PhoneSocket) async throws {
        if pending.values.contains(channel) { dirty.insert(channel); return }
        nextID += 1; pending[nextID] = channel; waitingSince[nextID] = Date()
        // INF-3764: the board leaves out its closed rows until Tasks shows them.
        let lesser = channel == PhoneRequest.board.rawValue && homeLeavesClosed && !closedRowsWanted
        let args: [Any] = lesser ? [["closed": false]] : []
        try await send(["t": "invoke", "id": nextID, "channel": channel, "args": args], on: socket)
    }

    /// Reads the last turn again: a take back sends no push of its own, and its mark settles on the next last turn.
    private func readTurn() {
        guard let socket else { return }
        Task { try? await self.refresh(PhoneRequest.lastTurn.rawValue, on: socket) }
    }

    /// INF-3764: Tasks shows Done or a search, so the closed rows the first board read left out are read now, and every
    /// board read on this connection reads them too.
    public func readClosedRows() {
        guard !closedRowsWanted else { return }
        closedRowsWanted = true
        guard syncedBoard?.closedLeftOut != nil, let socket else { return }
        Task { try? await self.refresh(PhoneRequest.board.rawValue, on: socket) }
    }

    private func send(_ object: [String: Any], on socket: any PhoneSocket) async throws {
        let data = try JSONSerialization.data(withJSONObject: object)
        guard let text = String(data: data, encoding: .utf8) else { throw PhoneError.invalidReply }
        try await socket.send(.string(text))
    }
}
