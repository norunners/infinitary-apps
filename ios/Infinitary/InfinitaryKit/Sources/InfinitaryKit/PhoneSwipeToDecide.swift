import Foundation

/// INF-9611's approved plan: Swipe to decide, a device-only switch under Settings → Appearance, off by default,
/// saved beside this device's Theme and never sent to the computer.
public enum PhoneSwipeToDecide {
    static let key = "phone-swipe-to-decide"

    public static func saved(in defaults: UserDefaults = .standard) -> Bool {
        defaults.bool(forKey: key)
    }

    public static func save(_ enabled: Bool, in defaults: UserDefaults = .standard) {
        defaults.set(enabled, forKey: key)
    }
}

/// The motion and timing constants from INF-9611's submitted `swipe-settings`.
public enum PhoneSwipeDecideMotion {
    public static let leanDeg: Double = 8
    public static let decidePercent: Double = 0.40
    public static let decideCapPt: Double = 160
    public static let flickPtPerSecond: Double = 800
    public static let flickMinPercent: Double = 0.10
    public static let undoHoldSeconds: Double = 4
    public static let heldMovesPercent: Double = 0.30
    public static let flySeconds: Double = 0.30
    public static let peekPt: Double = 8
    public static let peekScale: Double = 0.97
    public static let startPt: Double = 10
    public static let fadeSeconds: Double = 0.16
    public static let menuWakeSeconds: Double = 0.30

    /// The horizontal travel in points that arms and decides a throw on a card of `cardWidth`.
    public static func decideDistance(cardWidth: Double) -> Double {
        guard cardWidth > 0 else { return 0 }
        return min(cardWidth * decidePercent, decideCapPt)
    }

    /// Whether releasing a drag at `offset` and horizontal `velocity` (pt/s) counts as a deciding throw.
    public static func decides(offset: Double, velocity: Double?, cardWidth: Double) -> Bool {
        let line = decideDistance(cardWidth: cardWidth)
        guard cardWidth > 0, line > 0, offset != 0 else { return false }
        if abs(offset) >= line { return true }
        guard let velocity else { return false }
        let sameDirection = (velocity > 0 && offset > 0) || (velocity < 0 && offset < 0)
        return sameDirection && abs(velocity) >= flickPtPerSecond && abs(offset) >= cardWidth * flickMinPercent
    }
}

/// INF-10660's bookmark, the captain's pick for the throw's label: a tab drawn behind the card's face on the edge the
/// card moves away from, which slides out as the card travels so its label stays on screen through the whole throw.
public enum PhoneSwipeBookmark {
    /// From the card's top to the bookmark's top edge.
    public static let topPt: Double = 40
    public static let heightPt: Double = 50
    /// Always under the card, so the bookmark reads as attached to it.
    public static let tuckPt: Double = 14
    /// The least room kept between the bookmark's outer end and the stage's edge, measured through the lean.
    public static let marginPt: Double = 10
    /// The notched ribbon tail at the outer end, and how deep its notch cuts in.
    public static let tailPt: Double = 16
    public static let notchPt: Double = 13
    /// Between the label and the end under the card; the label's other side keeps 3 points beside the tail.
    public static let paddingPt: Double = 28
    /// A held throw's reason pill, in the tab strip's place.
    public static let reasonPillPt: Double = 48
    /// The bookmark is fully shown once the card has travelled this share of the way to the decide line.
    public static let fadeInShare: Double = 0.25

    /// How far a bookmark `width` points long shows past the card's trailing edge: as far as the stage leaves room
    /// for, never more than leaves `tuckPt` under the card, and never so far that either outer corner of its tail
    /// passes `marginPt` from the stage's edge once the card is moved `offset` and leaned `leanDeg` about its unmoved foot.
    /// `direction` is the card's travel on screen, +1 right and -1 left; the stage runs from 0 to `stageWidth` and the
    /// card at rest from `cardMinX`, `cardWidth` wide and `cardHeight` tall.
    public static func slide(width: Double, direction: Double, offset: Double, leanDeg: Double,
                             cardMinX: Double, cardWidth: Double, cardHeight: Double, stageWidth: Double) -> Double {
        guard width > tuckPt, direction != 0 else { return 0 }
        let angle = leanDeg * .pi / 180
        let cosine = cos(angle), sine = sin(angle)
        guard cosine > 0 else { return 0 }
        // The deck moves the card with `offset` before it leans, and SwiftUI turns that about the foot of the card's
        // unmoved frame, so a point `dx` along the card from its moved foot's centre and `rise` above its foot lands
        // at restFootX + (offset + dx)·cos + rise·sin on screen (a positive angle turns clockwise).
        let restFootX = cardMinX + cardWidth / 2
        let rises = [cardHeight - topPt, cardHeight - topPt - heightPt]
        let room: Double
        if direction > 0 {
            let lowest = rises.map { $0 * sine }.min() ?? 0
            room = (restFootX + (offset - cardWidth / 2) * cosine + lowest - marginPt) / cosine
        } else {
            let highest = rises.map { $0 * sine }.max() ?? 0
            room = (stageWidth - marginPt - restFootX - (offset + cardWidth / 2) * cosine - highest) / cosine
        }
        return max(0, min(width - tuckPt, room))
    }
}

/// Which logical side a horizontal throw heads toward, mirrored in right-to-left layouts so `towardMain` always
/// matches the side where the card's main (default) button sits.
public enum PhoneSwipeSide: Equatable, Sendable {
    case towardMain
    case towardOther

    public static func from(horizontalDelta dx: Double, rightToLeft: Bool) -> PhoneSwipeSide? {
        guard dx != 0 else { return nil }
        let mainIsRight = !rightToLeft
        return (dx > 0) == mainIsRight ? .towardMain : .towardOther
    }

    /// Physical horizontal direction (+1 right, -1 left) for this logical side.
    public func physicalDirection(rightToLeft: Bool) -> Double {
        let mainIsRight = !rightToLeft
        switch self {
        case .towardMain: return mainIsRight ? 1 : -1
        case .towardOther: return mainIsRight ? -1 : 1
        }
    }

    /// Stamp tilt angle in degrees: tilted into the throw direction, mirrored in right-to-left layouts.
    public func stampRotationDegrees(rightToLeft: Bool) -> Double {
        physicalDirection(rightToLeft: rightToLeft) > 0 ? -leanDeg : leanDeg
    }

    private var leanDeg: Double { PhoneSwipeDecideMotion.leanDeg }
}

/// Which way a tapped footer button flies a card off the deck when Swipe to decide is on:
/// main choice toward the main side, non-danger no toward the other side, any other choice downward.
public enum PhoneSwipeTapDirection: Equatable, Sendable {
    case towardMain
    case towardOther
    case downward
}

/// Why a throw toward a side cannot act directly and resists instead.
public enum PhoneSwipeBlockReason: Equatable, Sendable {
    /// A danger choice, Secrets approval/save/bring, or no eligible button.
    case takesATap
    /// A choice that happens on the computer (`onMac`).
    case onComputer
    /// A default choice whose card still has an unanswered required question.
    case answerFirst
    /// The card cannot accept any press right now (offline, busy, past, unrevealed, or blocked by carried items).
    case unavailable
}

/// One row of the throw's popover menu, keeping its exact underlying footer action and whether it is marked danger.
public struct PhoneSwipeMenuRow: Equatable, Sendable {
    public let action: PhoneJSON
    public let id: String
    public let isDanger: Bool

    public init(action: PhoneJSON, isDanger: Bool) {
        self.action = action
        self.id = action["id"].text ?? ""
        self.isDanger = isDanger
    }
}

/// What a throw toward one side resolves to, derived from typed card facts only.
public enum PhoneSwipeOutcome: Equatable, Sendable {
    /// Press a specific footer action directly.
    case pressAction(PhoneJSON)
    /// Press a live note's Done / Got it button.
    case pressNote(label: String)
    /// Put a live note aside via the corner minus.
    case putAside
    /// Open the popover menu of the card's other footer buttons (already ordered: danger first, others in footer order, card's no last).
    case openMenu([PhoneSwipeMenuRow])
    /// Resist the throw (move 30% as far as the finger and return); never sends anything.
    case resist(PhoneSwipeBlockReason)
}

/// The live card state needed to resolve a throw on a card.
public struct PhoneSwipeCardState: Equatable, Sendable {
    public var canChange: Bool
    public var changing: Bool
    public var revealed: Bool
    public var showsBack: Bool
    public var requiredUnanswered: Bool
    public var carryHolds: Bool
    public var isSecretsApproval: Bool

    public init(
        canChange: Bool = true,
        changing: Bool = false,
        revealed: Bool = true,
        showsBack: Bool = false,
        requiredUnanswered: Bool = false,
        carryHolds: Bool = false,
        isSecretsApproval: Bool = false
    ) {
        self.canChange = canChange
        self.changing = changing
        self.revealed = revealed
        self.showsBack = showsBack
        self.requiredUnanswered = requiredUnanswered
        self.carryHolds = carryHolds
        self.isSecretsApproval = isSecretsApproval
    }
}

/// Pure typed-fact resolver for Swipe to decide: footer ordering, `onMac`, `danger`, the card's "no",
/// tap fly-off direction, and side-to-outcome mapping. Shared between `PhoneCardFoot`, `PhoneCards`, and unit/formal tests.
public enum PhoneSwipeDecision {
    public static let appDeclineID = "app-decline"
    public static let mergeNotNowID = "not-now"

    /// The Mac's footer order (`footerGroups.ts`): ghost actions first, then other non-defaults, then defaults last.
    public static func footerOrder(of card: PhoneCard) -> [PhoneJSON] {
        let quiet = card.actions.filter { $0["variant"].text == "ghost" }
        let choices = card.actions.filter { $0["variant"].text != "ghost" }
        return quiet + choices.filter { !$0["default"].flag } + choices.filter { $0["default"].flag }
    }

    /// Whether a footer action is handled only on the computer, matching `PhoneCardFoot.onMac`.
    public static func onMac(_ action: PhoneJSON, on card: PhoneCard) -> Bool {
        let effect = action["effect"]
        return (effect["kind"].text == "open" && !(effect["target"].text == "browser" && effect["savedSignIn"].flag))
            || (effect["kind"].text == "host" && effect["op"].text == "restore-account")
            || (effect["kind"].text == "host" && effect["op"].text == "secrets-decision"
                && !(PhoneSecretAsk.of(card) != nil && action["declines"].flag)
                && !PhoneSecretBring.isDecision(action, on: card))
    }

    /// Whether an action is marked danger by typed fields (`danger: true` or `variant: "danger"`).
    public static func isDanger(_ action: PhoneJSON) -> Bool {
        action["danger"].flag || action["variant"].text == "danger"
    }

    /// Whether an action is a Secrets approval, save secret, or bring into Secrets button.
    public static func isSecretAction(_ action: PhoneJSON, isSecretsApproval: Bool) -> Bool {
        isSecretsApproval || PhoneSecretAsk.isKeep(action) || PhoneSecretBring.isBring(action)
    }

    /// Whether the card is a merge card by typed action effect (`effect.kind == "merge"`).
    public static func isMergeCard(_ card: PhoneCard) -> Bool {
        card.actions.contains { $0["effect"]["kind"].text == "merge" }
    }

    /// Index in `others` of the card's "no" button: the first action marked `declines`, else `app-decline`,
    /// else a merge card's `not-now`.
    public static func noActionIndex(in others: [PhoneJSON], on card: PhoneCard) -> Int? {
        if let idx = others.firstIndex(where: { $0["declines"].flag }) { return idx }
        if let idx = others.firstIndex(where: { $0["id"].text == appDeclineID }) { return idx }
        if isMergeCard(card), let idx = others.firstIndex(where: { $0["id"].text == mergeNotNowID }) { return idx }
        return nil
    }

    /// A plan card's Critique (#426): its press starts a critique and leaves the card up for its choice, so it is
    /// never a card's answer, never flies the card off and no throw presses it (the Mac's `cardActions.ts`).
    public static func isCritique(_ action: PhoneJSON) -> Bool {
        action["critique"].flag
    }

    /// Which way a tapped footer button flies a card off the deck in Swipe to decide mode; nil when the card stays.
    public static func tapDirection(for action: PhoneJSON, on card: PhoneCard) -> PhoneSwipeTapDirection? {
        if isCritique(action) { return nil }
        if action["default"].flag { return .towardMain }
        let others = footerOrder(of: card).filter { !$0["default"].flag }
        if let noIdx = noActionIndex(in: others, on: card), others[noIdx] == action, !isDanger(action) {
            return .towardOther
        }
        return .downward
    }

    /// Orders the card's other footer buttons for the popover menu: danger rows first (in footer order),
    /// then other non-no rows (in footer order), then the card's no last (nearest the thumb).
    public static func menuRows(from others: [PhoneJSON], on card: PhoneCard) -> [PhoneSwipeMenuRow] {
        let noIdx = noActionIndex(in: others, on: card)
        var danger: [PhoneSwipeMenuRow] = []
        var middle: [PhoneSwipeMenuRow] = []
        var noRow: [PhoneSwipeMenuRow] = []
        for (idx, action) in others.enumerated() {
            let red = isDanger(action)
            let row = PhoneSwipeMenuRow(action: action, isDanger: red)
            if red {
                danger.append(row)
            } else if idx == noIdx {
                noRow.append(row)
            } else {
                middle.append(row)
            }
        }
        return danger + middle + noRow
    }

    /// Resolves a throw toward `side` on `card` in `state` using typed facts only.
    public static func resolve(_ card: PhoneCard, side: PhoneSwipeSide, state: PhoneSwipeCardState) -> PhoneSwipeOutcome {
        // The thread's foot shows the same choices as the face, so a card showing its thread takes a throw too.
        guard !card.isPast, card.panelEntryID == nil, state.canChange, !state.changing else {
            return .resist(.unavailable)
        }

        // Live note (no footer actions)
        if card.actions.isEmpty {
            switch side {
            case .towardMain:
                guard let label = card.value["noteDone"]["label"].text else { return .resist(.takesATap) }
                guard !state.carryHolds else { return .resist(.unavailable) }
                return .pressNote(label: label)
            case .towardOther:
                return .putAside
            }
        }

        guard state.revealed, !state.carryHolds else {
            return .resist(.unavailable)
        }

        // The thread's foot leaves out Save secret and Bring into Secrets (PhoneCardFoot.savesFromBack): no throw sends a
        // choice no button on the shown side offers.
        let hiddenOnBack: Set<String> = state.showsBack
            ? Set([PhoneSecretAsk.of(card)?.pass, PhoneSecretBring.of(card)?.pass].compactMap { $0 })
            : []
        // A throw only decides: Critique takes a tap, so neither side nor the menu ever offers it.
        let ordered = footerOrder(of: card).filter { !hiddenOnBack.contains($0["id"].text ?? "") && !isCritique($0) }

        switch side {
        case .towardMain:
            guard let main = ordered.first(where: { $0["default"].flag }) else {
                return .resist(.takesATap)
            }
            if isDanger(main) || isSecretAction(main, isSecretsApproval: state.isSecretsApproval) {
                return .resist(.takesATap)
            }
            if onMac(main, on: card) {
                return .resist(.onComputer)
            }
            if state.requiredUnanswered {
                return .resist(.answerFirst)
            }
            return .pressAction(main)

        case .towardOther:
            let others = ordered.filter { !$0["default"].flag }
            if others.isEmpty {
                return .resist(.takesATap)
            }
            if others.count == 1 {
                let only = others[0]
                let blockedForDirectThrow = isDanger(only)
                    || onMac(only, on: card)
                    || isSecretAction(only, isSecretsApproval: state.isSecretsApproval)
                if !blockedForDirectThrow {
                    return .pressAction(only)
                }
            }
            return .openMenu(menuRows(from: others, on: card))
        }
    }
}

/// Identifies a card's exact version so a held choice is dropped if the card changes or closes before it is sent.
public struct PhoneSwipeCardVersion: Equatable, Sendable {
    public let cardID: String
    public let offerID: String?
    public let lifecycleID: String?
    public let currentUpdateID: String?
    public let body: String
    public let actions: [PhoneJSON]

    public init(_ card: PhoneCard) {
        self.cardID = card.id
        self.offerID = card.offerID
        self.lifecycleID = card.lifecycleID
        self.currentUpdateID = card.currentUpdateID
        self.body = card.body
        self.actions = card.actions
    }

    public init(
        cardID: String,
        offerID: String? = nil,
        lifecycleID: String? = nil,
        currentUpdateID: String? = nil,
        body: String = "",
        actions: [PhoneJSON] = []
    ) {
        self.cardID = cardID
        self.offerID = offerID
        self.lifecycleID = lifecycleID
        self.currentUpdateID = currentUpdateID
        self.body = body
        self.actions = actions
    }
}

/// Pure state machine for the 4-second Undo hold on a thrown choice or menu pick.
/// Enforces INF-9611's Rule 2: a held choice is sent at most once, and never after Undo,
/// after its card changed or closed, or after the phone lost its computer.
public struct PhoneSwipeHold<Payload: Equatable & Sendable>: Equatable, Sendable {
    public struct Entry: Equatable, Sendable {
        public let token: UInt64
        public let version: PhoneSwipeCardVersion
        public let label: String
        public let payload: Payload

        public init(token: UInt64, version: PhoneSwipeCardVersion, label: String, payload: Payload) {
            self.token = token
            self.version = version
            self.label = label
            self.payload = payload
        }
    }

    public enum Effect: Equatable, Sendable {
        case none
        case send(Entry)
        case undone(Entry)
        case dropped(Entry)
    }

    public private(set) var current: Entry?
    /// INF-11143: the cards whose choice went to be sent and that the stack still holds, hidden from the deck until the
    /// stack drops them or their send settles, so a sent card never shows again among the cards underneath and is never
    /// the card that comes up.
    public private(set) var leaving: Set<String> = []
    private var nextToken: UInt64 = 1

    public init() {}

    /// The cards the deck leaves out: the one held for Undo and the ones leaving.
    public var hidden: Set<String> {
        var cards = leaving
        if let held = current { cards.insert(held.version.cardID) }
        return cards
    }

    /// Starts holding a new thrown choice; if an earlier choice was still held, returns `.send(previous)` to flush it at once.
    public mutating func hold(version: PhoneSwipeCardVersion, label: String, payload: Payload) -> (token: UInt64, effect: Effect) {
        let previous = current
        let token = nextToken
        nextToken &+= 1
        current = Entry(token: token, version: version, label: label, payload: payload)
        guard let previous else { return (token, .none) }
        return (token, sending(previous))
    }

    /// Cancels the held choice and returns it to the stack; nothing is sent.
    public mutating func undo() -> Effect {
        guard let held = current else { return .none }
        current = nil
        return .undone(held)
    }

    /// Fires when the 4-second hold timer finishes; sends only if `token` still matches the currently held entry.
    public mutating func timerFired(token: UInt64) -> Effect {
        guard let held = current, held.token == token else { return .none }
        current = nil
        return sending(held)
    }

    /// Flushes the held choice immediately (on the next throw, a button tap, opening the menu, leaving the front, or turning the switch off).
    public mutating func flush() -> Effect {
        guard let held = current else { return .none }
        current = nil
        return sending(held)
    }

    /// A tapped button's card leaving the deck as its press goes.
    public mutating func leave(_ cardID: String) { leaving.insert(cardID) }

    /// A send that finished, was refused or never went: the stack, not the deck, now says whether its card shows.
    public mutating func settled(_ cardID: String) { leaving.remove(cardID) }

    /// Reconciles the held choice against the current live stack; drops it unsent if the card closed or changed.
    public mutating func stackChanged(_ versions: [PhoneSwipeCardVersion]) -> Effect {
        leaving.formIntersection(versions.map(\.cardID))
        guard let held = current else { return .none }
        guard let live = versions.first(where: { $0.cardID == held.version.cardID }), live == held.version else {
            current = nil
            return .dropped(held)
        }
        return .none
    }

    /// Drops the held choice unsent if the phone can no longer send changes to its computer.
    public mutating func reachChanged(canChange: Bool) -> Effect {
        guard !canChange, let held = current else { return .none }
        current = nil
        return .dropped(held)
    }

    private mutating func sending(_ entry: Entry) -> Effect {
        leaving.insert(entry.version.cardID)
        return .send(entry)
    }
}
