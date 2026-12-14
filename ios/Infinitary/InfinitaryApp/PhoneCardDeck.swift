import InfinitaryKit
import SwiftUI
import UIKit

/// What a thrown choice, menu pick, or footer tap sends: the exact request, arguments, and carried draft.
struct PhoneSwipePreparedSend: Equatable, Sendable {
    let cardID: String
    let label: String
    let intent: PhoneIntent.Kind
    let channel: PhoneCardRequest
    let args: [PhoneJSON]
    let words: String
    let photos: [PhonePhoto]
    let notes: [PhoneJSON]
    let clearsDraft: Bool

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.cardID == rhs.cardID && lhs.label == rhs.label && lhs.channel == rhs.channel && lhs.args == rhs.args
    }
}

/// What a throw, menu pick, or footer tap asks the card pane to build into one shared send payload.
enum PhoneSwipeThrowTarget {
    case action(PhoneJSON, label: String)
    case noteDone(label: String)
    case putAside(label: String)
}

/// Slot in Home's deck: carries the same `id:offer:isPast` identity as `PhoneCardRowSlot` so a card revision
/// rebuilds its pane with a fresh body host (INF-2565).
struct PhoneCardDeckSlot: Identifiable {
    let card: PhoneCard
    let depth: Int
    var id: String { "\(depth == 0 ? "" : "edge:")\(card.id):\(card.offerID ?? card.body):\(card.isPast)" }
}

/// Bridges the shown `PhoneCardPane` with `PhoneCards`'s deck controller so the deck reads live form state,
/// steps to unanswered required questions, captures the exact send payload a tap would produce, and plays
/// deck fly-off on direct taps.
@MainActor final class PhoneDeckBridge {
    var cardID: String?
    var readState: (() -> PhoneSwipeCardState)?
    var stepToUnanswered: (() -> Void)?
    var prepareSend: ((PhoneSwipeThrowTarget) async -> PhoneSwipePreparedSend?)?
    var runDirectAction: ((PhoneJSON) -> Void)?
    var flushBeforeTap: (() -> Void)?
    var tapFlyOff: ((PhoneSwipeTapDirection) async -> Void)?
}

/// Observable state for Swipe to decide on Home: drag position, tap fly-off, stamp, haptic tick, popover menu, and 4s Undo hold.
@MainActor @Observable final class PhoneCardDeckState {
    var offset: CGFloat = 0
    var offsetY: CGFloat = 0
    var tapOpacity: Double = 1
    var lean: Double = 0
    var progress: Double = 0
    var dim: Double = 0
    var stampWords: String = ""
    var stampSide: PhoneSwipeSide?
    var stampOpacity: Double = 0
    var armed = false
    var resisted = false
    /// True from a deciding let-go (or tap fly-off) until the card enters hold or returns, preventing a second drag on the flying card.
    var inFlight = false
    /// Increments each time the drag crosses the decide line, driving one `.selection` haptic tick.
    var tickCount = 0

    /// Popover menu state for left throws on cards with 2+ other buttons or a red-only other button.
    var menuOpen = false
    var menuRows: [PhoneSwipeMenuRow] = []
    var menuReady = false
    var menuCardVersion: PhoneSwipeCardVersion?
    var menuWakeTask: Task<Void, Never>?

    /// 4-second Undo hold state machine (`PhoneSwipeHold`).
    var hold = PhoneSwipeHold<PhoneSwipePreparedSend>()
    var holdStartedAt: Date?
    var holdTask: Task<Void, Never>?

    /// The card id currently hidden from the deck while waiting in the 4-second Undo hold.
    var heldCardID: String? { hold.current?.version.cardID }
    var heldEntry: PhoneSwipeHold<PhoneSwipePreparedSend>.Entry? { hold.current }
    var menuCardID: String? { menuCardVersion?.cardID }
    /// True while the top card is dragged, flying out, or parked for its menu so the depth-1 card rises as a real pane.
    var showsNextCard: Bool { progress > 0 || offset != 0 || offsetY != 0 || inFlight || menuOpen }

    func resetDrag() {
        offset = 0
        offsetY = 0
        tapOpacity = 1
        lean = 0
        progress = 0
        dim = 0
        stampWords = ""
        stampSide = nil
        stampOpacity = 0
        armed = false
        resisted = false
        inFlight = false
    }

    func closeMenuState() {
        menuWakeTask?.cancel()
        menuWakeTask = nil
        menuOpen = false
        menuReady = false
        menuRows = []
        menuCardVersion = nil
    }

    func cancelHoldTimer() {
        holdTask?.cancel()
        holdTask = nil
        holdStartedAt = nil
    }
}

/// Positions a card behind the shown card in the deck (`peekPt = 8`, `peekScale = 0.97`), rising as the top card moves.
/// Kept non-interactive and hidden from accessibility so only the shown card's controls are reachable.
struct PhoneCardDeckBehind: ViewModifier {
    let deck: PhoneCardDeckState
    let depth: Int

    func body(content: Content) -> some View {
        let advance = deck.resisted ? 0 : deck.progress
        let effective = max(0, Double(depth) - advance)
        let scale = 1 - (1 - PhoneSwipeDecideMotion.peekScale) * effective
        let lift = -PhoneSwipeDecideMotion.peekPt * effective
        content
            .scaleEffect(scale, anchor: .top)
            .offset(y: lift)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// A peeking card behind the shown card in the deck (`peekPt = 8`, `peekScale = 0.97`).
/// Drawn as a plain raised surface while the deck is still, with the next card's body loading behind it (INF-3460).
struct PhoneCardDeckEdge: View {
    let row: PhoneCardRow
    let deck: PhoneCardDeckState
    let depth: Int

    var body: some View {
        Color.clear
            .frame(maxWidth: .infinity, minHeight: 0, maxHeight: max(row.height, 1))
            .phoneCardSurface()
            .modifier(PhoneCardDeckBehind(deck: deck, depth: depth))
    }
}

/// Applies the deck's throw offset, tap fly-off, bottom-anchored lean, Reduce Motion darkening, and stamp overlay.
/// Stamp placement uses logical `.topLeading`/`.topTrailing` so SwiftUI mirrors it cleanly in right-to-left layouts.
struct PhoneCardDeckShown: ViewModifier {
    let deck: PhoneCardDeckState
    let reduceMotion: Bool
    let rightToLeft: Bool

    func body(content: Content) -> some View {
        let base = content
            .overlay {
                if reduceMotion && deck.dim > 0 {
                    RoundedRectangle(cornerRadius: PhoneTheme.cardRadius, style: .continuous)
                        .fill(PhoneTheme.background)
                        .opacity(deck.dim)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .overlay(alignment: stampAlignment) {
                if !reduceMotion && deck.stampOpacity > 0 && !deck.stampWords.isEmpty {
                    PhoneCardSwipeStamp(
                        words: deck.stampWords,
                        side: deck.stampSide ?? .towardMain,
                        armed: deck.armed,
                        resisted: deck.resisted,
                        rightToLeft: rightToLeft
                    )
                    .opacity(deck.stampOpacity)
                    .padding(.top, 96)
                    .padding(.horizontal, 16)
                    .allowsHitTesting(false)
                }
            }
            .opacity(deck.tapOpacity)
            .offset(x: reduceMotion ? 0 : deck.offset, y: reduceMotion ? 0 : deck.offsetY)

        if #available(iOS 26, *) {
            base
                .scrollEdgeEffectHidden(!reduceMotion && deck.lean != 0, for: .top)
                .rotationEffect(.degrees(reduceMotion ? 0 : deck.lean), anchor: .bottom)
        } else {
            base
                .rotationEffect(.degrees(reduceMotion ? 0 : deck.lean), anchor: .bottom)
        }
    }

    /// Logical alignment: `.topLeading` sits on the trailing side of a `towardMain` throw in both LTR and RTL.
    private var stampAlignment: Alignment {
        (deck.stampSide ?? .towardMain) == .towardMain ? .topLeading : .topTrailing
    }
}

/// The angled stamp drawn on the card during a throw: outline growing with travel, filled at the decide line,
/// or dashed when resisted.
struct PhoneCardSwipeStamp: View {
    let words: String
    let side: PhoneSwipeSide
    let armed: Bool
    let resisted: Bool
    let rightToLeft: Bool

    var body: some View {
        let isMain = side == .towardMain
        let angle = side.stampRotationDegrees(rightToLeft: rightToLeft)
        let fill: Color = resisted
            ? PhoneTheme.surface
            : armed ? (isMain ? PhoneTheme.accent : PhoneTheme.text) : PhoneTheme.surface
        let ink: Color = resisted
            ? PhoneTheme.secondary
            : armed ? (isMain ? PhoneTheme.onAccent : PhoneTheme.background) : (isMain ? PhoneTheme.accent : PhoneTheme.text)
        let border: Color = resisted
            ? PhoneTheme.muted
            : isMain ? PhoneTheme.accent : (armed ? PhoneTheme.text : PhoneTheme.secondary)
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)

        Text(words)
            .font(resisted ? PhoneFont.subheadline.weight(.semibold) : PhoneFont.headline.weight(.semibold))
            .foregroundStyle(ink)
            .lineLimit(1)
            .padding(.horizontal, 12)
            .padding(.vertical, 4)
            .background(fill, in: shape)
            .overlay {
                if resisted {
                    shape.strokeBorder(border, style: StrokeStyle(lineWidth: 2, dash: [6, 4]))
                } else {
                    shape.strokeBorder(border, lineWidth: 2)
                }
            }
            .rotationEffect(.degrees(angle))
            .accessibilityIdentifier("swipe-stamp")
    }
}

/// Under Reduce Motion, the card stays still and darkens while this pill chip at the logical side carries the stamp.
struct PhoneCardSwipeChip: View {
    let deck: PhoneCardDeckState

    var body: some View {
        if deck.stampOpacity > 0 && !deck.stampWords.isEmpty, let side = deck.stampSide {
            let isMain = side == .towardMain
            let fill: Color = deck.resisted
                ? PhoneTheme.panel
                : deck.armed ? (isMain ? PhoneTheme.accent : PhoneTheme.text) : PhoneTheme.panel
            let ink: Color = deck.resisted
                ? PhoneTheme.secondary
                : deck.armed ? (isMain ? PhoneTheme.onAccent : PhoneTheme.background) : PhoneTheme.text
            let border: Color = deck.resisted
                ? PhoneTheme.muted
                : isMain ? PhoneTheme.accent : (deck.armed ? PhoneTheme.text : PhoneTheme.secondary)

            Text(deck.stampWords)
                .font(PhoneFont.callout.weight(.medium))
                .foregroundStyle(ink)
                .lineLimit(1)
                .padding(.horizontal, 12)
                .frame(height: 32)
                .background(fill, in: Capsule())
                .overlay {
                    if deck.resisted {
                        Capsule().strokeBorder(border, style: StrokeStyle(lineWidth: 1.5, dash: [5, 3]))
                    } else {
                        Capsule().strokeBorder(border, lineWidth: 1.5)
                    }
                }
                .padding(.horizontal, 16)
                // Logical alignment: `.trailing` sits toward the main button in both LTR and RTL.
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: isMain ? .trailing : .leading)
                .opacity(deck.stampOpacity)
                .allowsHitTesting(false)
                .accessibilityIdentifier("swipe-chip")
        }
    }
}

/// Popover anchored to the pager's centre listing the card's other footer buttons (`PhonePanelStatusMark`'s popover pattern).
/// Danger rows sit highest, set apart; others follow in footer order; the card's no sits lowest, nearest the thumb.
/// Rows ignore taps for 300 ms after opening (`menuReady`). Arrow keys move focus; no row starts focused.
struct PhoneSwipeMenuPopover: View {
    let card: PhoneCard
    let rows: [PhoneSwipeMenuRow]
    let ready: Bool
    let pick: (PhoneSwipeMenuRow) -> Void
    let close: () -> Void
    @State private var focusedIndex: Int?

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { idx, row in
                let prevDanger = idx > 0 && rows[idx - 1].isDanger
                if idx > 0 {
                    if prevDanger && !row.isDanger {
                        Rectangle().fill(PhoneTheme.background).frame(height: 5)
                    } else {
                        Rectangle().fill(PhoneTheme.line).frame(height: 1)
                    }
                }
                Button {
                    guard ready else { return }
                    pick(row)
                } label: {
                    Text(card.label(of: row.action) ?? PhoneMessages.phoneCardsChooseFallback())
                        .font(PhoneFont.callout)
                        .foregroundStyle(row.isDanger ? PhoneTheme.danger : PhoneTheme.text)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .padding(.horizontal, PhoneTheme.space4)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PhoneRowStyle())
                .allowsHitTesting(ready)
                .overlay {
                    if focusedIndex == idx {
                        RoundedRectangle(cornerRadius: PhoneTheme.controlRadius, style: .continuous)
                            .strokeBorder(PhoneTheme.accent, lineWidth: 1.5)
                            .padding(2)
                    }
                }
                .accessibilityIdentifier("swipe-menu-row-\(row.id)")
            }
        }
        .frame(minWidth: 200)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(PhoneMessages.phoneCardsSwipeOtherChoices())
        .accessibilityIdentifier("swipe-menu")
        .background {
            PhoneBrowsingKeys(active: true, returnOpens: true, keys: [.up, .down, .open, .stop]) { key in
                switch key {
                case .up:
                    guard !rows.isEmpty else { return }
                    if let current = focusedIndex { focusedIndex = max(0, current - 1) }
                    else { focusedIndex = rows.count - 1 }
                case .down:
                    guard !rows.isEmpty else { return }
                    if let current = focusedIndex { focusedIndex = min(rows.count - 1, current + 1) }
                    else { focusedIndex = 0 }
                case .open:
                    if ready, let current = focusedIndex, rows.indices.contains(current) {
                        pick(rows[current])
                    }
                case .stop:
                    close()
                case .next, .left, .right:
                    break
                }
            }
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
        }
    }
}

/// Undo capsule taking the count's place in the pager during the 4-second hold:
/// revert icon (`arrow.uturn.backward`), `Undo · <choice>`, and a draining ring.
struct PhoneSwipeUndoCapsule: View {
    let label: String
    let startedAt: Date
    let duration: Double
    let reduceMotion: Bool
    let undo: () -> Void

    var body: some View {
        Button(action: undo) {
            HStack(spacing: 6) {
                Image(systemName: "arrow.uturn.backward")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(PhoneTheme.text)
                Text(PhoneMessages.phoneCardsSwipeUndoChoice(choice: label))
                    .font(PhoneFont.caption.weight(.medium))
                    .foregroundStyle(PhoneTheme.text)
                    .lineLimit(1)
                    .truncationMode(.tail)
                ring
            }
            .padding(.leading, 10)
            .padding(.trailing, 8)
            .frame(height: 30)
            .frame(maxWidth: 220)
            .background(PhoneTheme.surface, in: Capsule())
            .overlay { Capsule().strokeBorder(PhoneTheme.lineStrong, lineWidth: 1) }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(PhoneMessages.phoneCardsSwipeUndoChoice(choice: label))
        .accessibilityIdentifier("swipe-undo")
    }

    @ViewBuilder private var ring: some View {
        if reduceMotion {
            Circle()
                .stroke(PhoneTheme.accent, lineWidth: 2)
                .frame(width: 16, height: 16)
        } else {
            TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { context in
                let elapsed = max(0, context.date.timeIntervalSince(startedAt))
                let remaining = max(0, min(1, 1 - elapsed / max(duration, 0.01)))
                ZStack {
                    Circle().stroke(PhoneTheme.lineStrong, lineWidth: 2)
                    Circle()
                        .trim(from: 0, to: remaining)
                        .stroke(PhoneTheme.accent, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                }
                .frame(width: 16, height: 16)
            }
        }
    }
}

extension PhoneSwipeBlockReason {
    var stampWords: String? {
        switch self {
        case .takesATap: PhoneMessages.phoneCardsSwipeTakesATap()
        case .onComputer: PhoneMessages.phoneCardsSwipeOnComputer()
        case .answerFirst: PhoneMessages.phoneCardsSwipeAnswerFirst()
        case .unavailable: nil
        }
    }
}

// MARK: - Deck interaction, throw, tap fly-off, menu, and 4-second Undo hold on PhoneCards

extension PhoneCards {
    var swipeToDecide: Bool { appearance?.swipeToDecide == true }
    var isRightToLeft: Bool { layoutDirection == .rightToLeft }

    /// Cards currently on the stage: when Swipe to decide is on, a card waiting in the 4-second Undo hold
    /// leaves the deck immediately and returns if Undo is pressed or the hold is dropped.
    var visibleStack: [PhoneCard] {
        guard let heldID = deck.heldCardID else { return stack }
        return stack.filter { $0.id != heldID }
    }

    /// Up to two peeking cards behind the shown card in deck order (wrapping around `visibleStack`),
    /// followed by the shown card on top, each keyed by `id:offer:isPast`.
    var deckSlots: [PhoneCardDeckSlot] {
        if let past { return [PhoneCardDeckSlot(card: past, depth: 0)] }
        guard !visibleStack.isEmpty else { return [] }
        let at = visibleIndex
        var result: [PhoneCardDeckSlot] = []
        let maxDepth = min(visibleStack.count - 1, 2)
        if maxDepth >= 1 {
            for depth in stride(from: maxDepth, through: 1, by: -1) {
                let place = PhoneCardRing.index(at + depth, count: visibleStack.count)
                result.append(PhoneCardDeckSlot(card: visibleStack[place], depth: depth))
            }
        }
        result.append(PhoneCardDeckSlot(card: visibleStack[at], depth: 0))
        return result
    }

    var visibleIndex: Int {
        visibleStack.firstIndex { $0.id == (selected ?? visibleStack.first?.id) } ?? 0
    }

    /// The live `PhoneSwipeCardState` for the currently shown card, defaulting conservatively when unbridged.
    func currentDeckCardState() -> PhoneSwipeCardState {
        if let card, deckBridge.cardID == card.id, let read = deckBridge.readState {
            return read()
        }
        return PhoneSwipeCardState(canChange: session.canChange, changing: false, revealed: false)
    }

    /// Drag began in Swipe to decide mode.
    func deckSwipeBegan() {
        guard !deck.inFlight else { return }
        driver.stop()
        moves += 1
        if deck.menuOpen { dismissDeckMenu(glideBack: false) }
        swipedFrom = card?.id
        deck.resetDrag()
    }

    /// Drag moved by `dx` in Swipe to decide mode.
    func deckSwiped(_ dx: CGFloat) {
        guard !deck.inFlight, let card, swipedFrom == card.id, row.width > 0 else { return }
        let start = CGFloat(PhoneSwipeDecideMotion.startPt)
        let moved: CGFloat = dx > 0 ? max(0, dx - start) : min(0, dx + start)
        guard moved != 0, let side = PhoneSwipeSide.from(horizontalDelta: Double(moved), rightToLeft: isRightToLeft) else {
            deck.resetDrag()
            return
        }
        let state = currentDeckCardState()
        let outcome = PhoneSwipeDecision.resolve(card, side: side, state: state)
        let line = CGFloat(PhoneSwipeDecideMotion.decideDistance(cardWidth: Double(row.width)))
        guard line > 0 else { return }

        switch outcome {
        case .resist(let reason):
            let clampedOffset = moved * CGFloat(PhoneSwipeDecideMotion.heldMovesPercent)
            let p = min(1, Double(abs(moved) / line))
            deck.resisted = true
            deck.armed = false
            deck.offset = clampedOffset
            deck.lean = PhoneSwipeDecideMotion.leanDeg * Double(max(-1.4, min(1.4, clampedOffset / line)))
            deck.progress = 0
            deck.dim = reduceMotion ? 0.45 * p : 0
            deck.stampSide = side
            deck.stampWords = reason.stampWords ?? ""
            deck.stampOpacity = reason.stampWords == nil ? 0 : min(1, p * 2)

        case .pressAction, .pressNote, .putAside, .openMenu:
            let p = min(1, Double(abs(moved) / line))
            let nowArmed = abs(moved) >= line
            if nowArmed != deck.armed {
                deck.armed = nowArmed
                deck.tickCount += 1
            }
            deck.resisted = false
            deck.offset = moved
            deck.lean = PhoneSwipeDecideMotion.leanDeg * Double(max(-1.4, min(1.4, moved / line)))
            deck.progress = p
            deck.dim = reduceMotion ? 0.45 * p : 0
            deck.stampSide = side
            deck.stampWords = deckStampWords(for: outcome, on: card)
            deck.stampOpacity = min(1, p * 2)
        }
    }

    /// Drag ended at `dx` with horizontal `velocity` (nil if cancelled) in Swipe to decide mode.
    func deckReleased(_ dx: CGFloat, _ velocity: CGFloat?) {
        defer { swipedFrom = nil }
        guard !deck.inFlight, let card, swipedFrom == card.id, row.width > 0 else {
            if !deck.inFlight { glideDeckBack(speed: nil) }
            return
        }
        let start = CGFloat(PhoneSwipeDecideMotion.startPt)
        let moved: CGFloat = dx > 0 ? max(0, dx - start) : min(0, dx + start)
        guard moved != 0, let side = PhoneSwipeSide.from(horizontalDelta: Double(moved), rightToLeft: isRightToLeft) else {
            glideDeckBack(speed: velocity)
            return
        }
        let state = currentDeckCardState()
        let outcome = PhoneSwipeDecision.resolve(card, side: side, state: state)

        if case .resist(let reason) = outcome {
            glideDeckBack(speed: velocity)
            if reason == .answerFirst {
                deckBridge.stepToUnanswered?()
            }
            return
        }

        let decides = PhoneSwipeDecideMotion.decides(
            offset: Double(moved),
            velocity: velocity.map(Double.init),
            cardWidth: Double(row.width)
        )
        guard decides, velocity != nil else {
            glideDeckBack(speed: velocity)
            return
        }

        switch outcome {
        case .openMenu(let rows):
            openDeckMenu(for: card, rows: rows)
        case .pressAction(let action):
            let label = card.label(of: action) ?? PhoneMessages.phoneCardsChooseFallback()
            commitDeckThrow(card: card, side: side, target: .action(action, label: label), label: label)
        case .pressNote(let label):
            commitDeckThrow(card: card, side: side, target: .noteDone(label: label), label: label)
        case .putAside:
            let label = card.value["corner"]["label"].text ?? PhoneMessages.cardLeaveAside()
            commitDeckThrow(card: card, side: side, target: .putAside(label: label), label: label)
        case .resist:
            glideDeckBack(speed: velocity)
        }
    }

    /// Flies the shown card off the deck before a tapped footer button removes it from the stack:
    /// main choice toward the main side, no toward the other side, any other choice downward.
    func playTapFlyOff(_ direction: PhoneSwipeTapDirection) async {
        guard swipeToDecide, !deck.inFlight else { return }
        deck.inFlight = true
        let duration = reduceMotion ? PhoneSwipeDecideMotion.fadeSeconds : PhoneSwipeDecideMotion.flySeconds
        if reduceMotion {
            withAnimation(PhoneCardRowMotion.fade) { deck.tapOpacity = 0 }
        } else {
            switch direction {
            case .towardMain, .towardOther:
                let side: PhoneSwipeSide = direction == .towardMain ? .towardMain : .towardOther
                let dir = CGFloat(side.physicalDirection(rightToLeft: isRightToLeft))
                withAnimation(.easeOut(duration: duration)) {
                    deck.offset = dir * max(row.width, 320) * 1.5
                    deck.lean = Double(dir) * PhoneSwipeDecideMotion.leanDeg * 1.8
                    deck.progress = 1
                }
            case .downward:
                withAnimation(.easeOut(duration: duration)) {
                    deck.offsetY = 36
                    deck.tapOpacity = 0
                    deck.progress = 1
                }
            }
        }
        try? await Task.sleep(for: .milliseconds(Int(duration * 1000)))
        deck.resetDrag()
    }

    private func deckStampWords(for outcome: PhoneSwipeOutcome, on card: PhoneCard) -> String {
        switch outcome {
        case .pressAction(let action): card.label(of: action) ?? PhoneMessages.phoneCardsChooseFallback()
        case .pressNote(let label): label
        case .putAside: card.value["corner"]["label"].text ?? PhoneMessages.cardLeaveAside()
        case .openMenu: PhoneMessages.phoneCardsSwipeChoose()
        case .resist(let reason): reason.stampWords ?? ""
        }
    }

    /// Glides the deck card back to rest with no overshoot (or fades its dim/chip under Reduce Motion).
    func glideDeckBack(speed: CGFloat?) {
        let move = moves
        deck.inFlight = false
        if reduceMotion {
            withAnimation(PhoneCardRowMotion.fade) { deck.resetDrag() }
            return
        }
        let startOffset = deck.offset
        let startLean = deck.lean
        let startProgress = deck.progress
        let startOpacity = deck.stampOpacity
        let glide = PhoneCardRowGlide(from: startOffset, to: 0, speed: speed ?? 0, lean: startLean)
        driver.run { time in
            guard move == moves else { return false }
            let done = glide.done(at: time)
            let share = done ? 1.0 : glide.share(at: time)
            var still = Transaction()
            still.disablesAnimations = true
            withTransaction(still) {
                if done {
                    deck.resetDrag()
                } else {
                    deck.offset = glide.place(at: time)
                    deck.lean = glide.leaning(at: time)
                    deck.progress = startProgress * (1 - share)
                    deck.stampOpacity = startOpacity * (1 - share)
                }
            }
            return !done
        }
    }

    /// Parks the card leaned at the decide distance on the other side and opens the popover menu above the pager.
    func openDeckMenu(for card: PhoneCard, rows: [PhoneSwipeMenuRow]) {
        flushHeld()
        let line = CGFloat(PhoneSwipeDecideMotion.decideDistance(cardWidth: Double(row.width)))
        let dir = CGFloat(PhoneSwipeSide.towardOther.physicalDirection(rightToLeft: isRightToLeft))
        deck.stampSide = .towardOther
        deck.stampWords = PhoneMessages.phoneCardsSwipeChoose()
        deck.resisted = false
        deck.armed = true
        deck.stampOpacity = 1
        if reduceMotion {
            deck.dim = 0.45
            deck.offset = 0
            deck.lean = 0
        } else {
            withAnimation(.easeOut(duration: 0.2)) {
                deck.offset = dir * line
                deck.lean = Double(dir) * PhoneSwipeDecideMotion.leanDeg
                deck.progress = 1
            }
        }
        deck.menuCardVersion = PhoneSwipeCardVersion(card)
        deck.menuRows = rows
        deck.menuReady = false
        deck.menuOpen = true
        deck.menuWakeTask?.cancel()
        deck.menuWakeTask = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(Int(PhoneSwipeDecideMotion.menuWakeSeconds * 1000)))
            if !Task.isCancelled && deck.menuOpen { deck.menuReady = true }
        }
    }

    /// Closes the popover menu and optionally glides the parked card back to rest.
    func dismissDeckMenu(glideBack: Bool = true) {
        let wasOpen = deck.menuOpen || deck.menuCardVersion != nil
        deck.closeMenuState()
        if glideBack && wasOpen {
            glideDeckBack(speed: nil)
        }
    }

    /// Handles a tap on a row inside the popover menu.
    func pickDeckMenuRow(_ rowItem: PhoneSwipeMenuRow, on card: PhoneCard) {
        let openedVersion = deck.menuCardVersion
        deck.closeMenuState()
        guard let openedVersion,
              let live = stack.first(where: { $0.id == card.id }),
              PhoneSwipeCardVersion(live) == openedVersion else {
            glideDeckBack(speed: nil)
            return
        }
        let state = currentDeckCardState()
        // Choices handled on the computer or through Secrets custody run their exact button path immediately.
        if PhoneSwipeDecision.onMac(rowItem.action, on: live)
            || PhoneSwipeDecision.isSecretAction(rowItem.action, isSecretsApproval: state.isSecretsApproval) {
            glideDeckBack(speed: nil)
            deckBridge.runDirectAction?(rowItem.action)
            return
        }
        let label = live.label(of: rowItem.action) ?? PhoneMessages.phoneCardsChooseFallback()
        commitDeckThrow(card: live, side: .towardOther, target: .action(rowItem.action, label: label), label: label)
    }

    /// Captures the card's exact send payload, flies the card off the deck, and enters the 4-second Undo hold.
    /// Marks `deck.inFlight = true` immediately so a second flick cannot grab the card while it flies out.
    func commitDeckThrow(card: PhoneCard, side: PhoneSwipeSide, target: PhoneSwipeThrowTarget, label: String) {
        guard !deck.inFlight, deckBridge.cardID == card.id, let prepare = deckBridge.prepareSend else {
            if !deck.inFlight { glideDeckBack(speed: nil) }
            return
        }
        deck.inFlight = true
        let version = PhoneSwipeCardVersion(card)
        let dir = CGFloat(side.physicalDirection(rightToLeft: isRightToLeft))
        let flyX = dir * max(row.width, 320) * 1.5
        let flyLean = Double(dir) * PhoneSwipeDecideMotion.leanDeg * 1.8

        Task { @MainActor in
            guard let prepared = await prepare(target) else {
                glideDeckBack(speed: nil)
                return
            }
            // Verify the card did not change or close while snapshotting its reading.
            guard let live = stack.first(where: { $0.id == card.id }), PhoneSwipeCardVersion(live) == version else {
                glideDeckBack(speed: nil)
                return
            }
            deck.stampSide = side
            deck.stampWords = label
            deck.resisted = false
            deck.armed = true
            deck.stampOpacity = 1

            let duration = reduceMotion ? PhoneSwipeDecideMotion.fadeSeconds : PhoneSwipeDecideMotion.flySeconds
            if reduceMotion {
                withAnimation(PhoneCardRowMotion.fade) { deck.dim = 1; deck.stampOpacity = 0 }
            } else {
                withAnimation(.easeOut(duration: duration)) {
                    deck.offset = flyX
                    deck.lean = flyLean
                    deck.progress = 1
                }
            }
            try? await Task.sleep(for: .milliseconds(Int(duration * 1000)))

            // Re-verify card and reach before entering hold.
            guard session.canChange,
                  let stillLive = stack.first(where: { $0.id == card.id }),
                  PhoneSwipeCardVersion(stillLive) == version else {
                deck.resetDrag()
                return
            }

            let previous = deck.hold.hold(version: version, label: label, payload: prepared)
            if case .send(let prevEntry) = previous.effect {
                sendVerified(prevEntry)
            }
            deck.resetDrag()
            deck.cancelHoldTimer()
            deck.holdStartedAt = Date()

            // Advance selection to the next card in the visible deck.
            let remainingIDs = visibleStack.map(\.id)
            let unread = Set(visibleStack.filter { !hasSeen($0) }.map(\.id))
            selected = PhoneCardDeparture.comesUp(after: card.id, previous: stack.map(\.id), ids: remainingIDs, unread: unread.contains)

            let token = previous.token
            deck.holdTask = Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(Int(PhoneSwipeDecideMotion.undoHoldSeconds * 1000)))
                guard !Task.isCancelled else { return }
                let effect = deck.hold.timerFired(token: token)
                deck.holdStartedAt = nil
                deck.holdTask = nil
                if case .send(let entry) = effect {
                    sendVerified(entry)
                }
            }
        }
    }

    /// Cancels the currently held thrown choice and returns its card to the top of the deck.
    func undoHeld() {
        deck.cancelHoldTimer()
        let effect = deck.hold.undo()
        if case .undone(let entry) = effect {
            selected = entry.version.cardID
            past = nil
            deck.resetDrag()
        }
    }

    /// Immediately sends any held choice (e.g. on next throw, button tap, app leaving front, or switch turned off).
    func flushHeld() {
        deck.cancelHoldTimer()
        let effect = deck.hold.flush()
        if case .send(let entry) = effect {
            sendVerified(entry)
        }
    }

    /// Reconciles menu and hold state when any card in the stack changes (id, offer, update, lifecycle, body, or actions).
    func reconcileDeckStack() {
        if let menuVersion = deck.menuCardVersion {
            let stillSame = stack.first(where: { $0.id == menuVersion.cardID }).map(PhoneSwipeCardVersion.init) == menuVersion
            if !stillSame { dismissDeckMenu(glideBack: true) }
        }
        let effect = deck.hold.stackChanged(stack.map(PhoneSwipeCardVersion.init))
        if case .dropped(let entry) = effect {
            deck.cancelHoldTimer()
            if stack.contains(where: { $0.id == entry.version.cardID }) {
                selected = entry.version.cardID
            }
        }
    }

    /// Reconciles menu and hold state when reachability / `canChange` changes.
    func reconcileDeckReach() {
        if !session.canChange && deck.menuOpen {
            dismissDeckMenu(glideBack: true)
        }
        let effect = deck.hold.reachChanged(canChange: session.canChange)
        if case .dropped(let entry) = effect {
            deck.cancelHoldTimer()
            if stack.contains(where: { $0.id == entry.version.cardID }) {
                selected = entry.version.cardID
            }
        }
    }

    /// Verifies right before dispatch that the computer is still in reach and the held card has not changed or closed,
    /// then sends through `session.change`.
    private func sendVerified(_ entry: PhoneSwipeHold<PhoneSwipePreparedSend>.Entry) {
        guard session.canChange,
              let live = stack.first(where: { $0.id == entry.version.cardID }),
              PhoneSwipeCardVersion(live) == entry.version else {
            if stack.contains(where: { $0.id == entry.version.cardID }) {
                selected = entry.version.cardID
            }
            return
        }
        executePreparedSend(entry.payload)
    }

    /// Dispatches the prepared send through `session.change`, matching `PhoneCardActions.swift`.
    private func executePreparedSend(_ prepared: PhoneSwipePreparedSend) {
        let cardID = prepared.cardID
        if prepared.clearsDraft {
            if session.cardDrafts.words[cardID]?.trimmingCharacters(in: .whitespacesAndNewlines) == prepared.words {
                session.cardDrafts.type(cardID, words: "")
            }
            if !prepared.photos.isEmpty { fieldPhotos[cardID] = [] }
            if !prepared.notes.isEmpty { session.cardDrafts.note(cardID, notes: []) }
        }
        let restore: (@MainActor () -> Void)? = prepared.clearsDraft ? { @MainActor in
            if !prepared.words.isEmpty && (session.cardDrafts.words[cardID]?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true) {
                session.cardDrafts.type(cardID, words: prepared.words)
            }
            if !prepared.photos.isEmpty && (fieldPhotos[cardID]?.isEmpty ?? true) {
                fieldPhotos[cardID] = prepared.photos
            }
            if !prepared.notes.isEmpty && (session.cardDrafts.notes[cardID]?.isEmpty ?? true) {
                session.cardDrafts.note(cardID, notes: prepared.notes)
            }
        } : nil

        Task { @MainActor in
            do {
                if prepared.channel != .reply { CharacterCues.pressed(cardID) }
                try await session.change(prepared.intent, prepared.channel, prepared.args, restore: restore)
                sent += 1
            } catch {
                // session.change restores the card and records the refusal notice via PhoneIntentLedger.
            }
        }
    }
}
