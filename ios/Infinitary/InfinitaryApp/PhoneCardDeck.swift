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
/// rebuilds its pane with a fresh body host (INF-2565). INF-11143: the depth is not part of it, so the card drawn
/// underneath as a real pane is the same view once it comes up.
struct PhoneCardDeckSlot: Identifiable {
    let card: PhoneCard
    let depth: Int
    var id: String { "\(card.id):\(card.offerID ?? card.body):\(card.isPast)" }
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
    /// Flies the shown card off before a tapped button's press goes; false when Undo, a chevron, the count's menu, the
    /// switch or a close took the deck meanwhile, and the press must not go.
    var tapFlyOff: ((String, PhoneSwipeTapDirection) async -> Bool)?
    /// The tapped button's press finished, was refused or never went: the deck stops leaving its card out.
    var tapSettled: ((String) -> Void)?
}

/// INF-11143: one flight's frame-driven move, which finishes once the card gets where it flies, or when the flight is
/// cancelled, so whatever waits on it never waits on a move another one replaced.
@MainActor final class PhoneDeckLanding {
    private(set) var done = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func finish() {
        guard !done else { return }
        done = true
        for waiter in waiters { waiter.resume() }
        waiters = []
    }

    func wait() async {
        if done { return }
        await withCheckedContinuation { waiters.append($0) }
    }
}

/// Observable state for Swipe to decide on Home: drag position, tap fly-off, the choice's label (`stamp*`), haptic tick, popover menu, and 4s Undo hold.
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
    /// INF-11143: the throw, tapped fly-off or returning card in flight, by token; a second drag waits for it.
    var flights = PhoneSwipeFlights()
    var landing: PhoneDeckLanding?
    var inFlight: Bool { flights.flying }
    /// From the touch that starts a drag until the deck rests again: the card underneath stays a built pane, and the cards
    /// underneath stay the ones drawn at the touch (`under`), whatever arrives meanwhile.
    var grabbed = false
    var under: [String] = []
    /// The way the held card flew, so Undo, or its return when it changed, flies it back from that side.
    var heldSide: CGFloat = 1
    /// A held card dropped while a finger or a flight held the deck, brought back once the deck rests.
    var returning: String?
    /// The card flying back in from a side: a tapped button on it ends the fly-in rather than waiting on it.
    var flyingIn = false
    /// A marked arrival that came while the deck was held, shown once it rests.
    var pendingShow: String?
    /// Why a held choice was not sent, in the count's place for the length of a hold.
    var notSent: String?
    var notSentTask: Task<Void, Never>?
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

    /// The thrown choice waiting in the 4-second Undo hold, whose card the deck leaves out.
    var heldEntry: PhoneSwipeHold<PhoneSwipePreparedSend>.Entry? { hold.current }
    var menuCardID: String? { menuCardVersion?.cardID }
    /// True while a finger, a flight or the parked menu holds the deck: the depth-1 card is a real pane, and nothing
    /// changes the shown card or the cards underneath.
    var holdsDeck: Bool { grabbed || inFlight || menuOpen }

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

    /// Ends the flight in progress without landing it, so its commit does nothing.
    func endFlight() {
        flyingIn = false
        flights.cancel()
        landing?.finish()
        landing = nil
    }

    func showNotSent(_ words: String) {
        notSent = words
        notSentTask?.cancel()
        notSentTask = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .milliseconds(Int(PhoneSwipeDecideMotion.undoHoldSeconds * 1000)))
            guard !Task.isCancelled else { return }
            self?.notSent = nil
        }
    }

    func clearNotSent() {
        notSentTask?.cancel()
        notSentTask = nil
        notSent = nil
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

/// A built card in the deck, shown on top or as the card underneath. INF-11143: one modifier with no branch for both, so
/// the card drawn underneath keeps its view, its body and anything open from it when it comes up. On top it takes the
/// deck's throw offset, tap fly-off, bottom-anchored lean, Reduce Motion darkening, and the bookmark behind the card. The
/// bookmark sits in the card's background, so it moves and leans with the card, draws under its face, and draws above
/// the next card, which sits lower in the deck's stack. Underneath, it is kept to the shown card's height until the shown
/// card leaves, so a taller next card never shows its foot under it, and takes no touches.
struct PhoneCardDeckPlace: ViewModifier {
    let deck: PhoneCardDeckState
    let row: PhoneCardRow
    let depth: Int
    let reduceMotion: Bool
    let rightToLeft: Bool
    @State private var cardSize: CGSize = .zero

    func body(content: Content) -> some View {
        let shown = depth == 0
        let moves = shown && !reduceMotion
        let advance = deck.resisted ? 0 : deck.progress
        let effective = max(0, Double(depth) - advance)
        let base = content
            .mask(alignment: .top) {
                if shown || deck.inFlight {
                    // Wide of the card on every side, so nothing the card draws past its edges, such as its shadow, is
                    // cut: only the mask changes, never the card's own view.
                    Rectangle().padding(-1000)
                } else {
                    RoundedRectangle(cornerRadius: PhoneTheme.cardRadius, style: .continuous).frame(height: max(row.height, 1))
                }
            }
            .onGeometryChange(for: CGSize.self) { $0.size } action: { cardSize = $0 }
            .background {
                if moves && !deck.resisted && deck.stampOpacity > 0 && !deck.stampWords.isEmpty {
                    PhoneCardSwipeBookmark(
                        words: deck.stampWords,
                        isMain: (deck.stampSide ?? .towardMain) == .towardMain,
                        armed: deck.armed,
                        // SwiftUI mirrors `offset` and `rotationEffect` in a right-to-left layout, so on screen the
                        // card travels and leans the other way from the deck's numbers there.
                        travel: rightToLeft ? -deck.offset : deck.offset,
                        lean: rightToLeft ? -deck.lean : deck.lean,
                        cardSize: cardSize
                    )
                    .opacity(deck.stampOpacity)
                    .allowsHitTesting(false)
                }
            }
            .overlay {
                if shown && reduceMotion && deck.dim > 0 {
                    RoundedRectangle(cornerRadius: PhoneTheme.cardRadius, style: .continuous)
                        .fill(PhoneTheme.background)
                        .opacity(deck.dim)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .opacity(shown ? deck.tapOpacity : 1)
            .offset(x: moves ? deck.offset : 0, y: moves ? deck.offsetY : 0)
            .scaleEffect(1 - (1 - PhoneSwipeDecideMotion.peekScale) * effective, anchor: .top)
            .offset(y: -PhoneSwipeDecideMotion.peekPt * effective)
            .allowsHitTesting(shown)
            .accessibilityHidden(!shown)

        if #available(iOS 26, *) {
            base
                .scrollEdgeEffectHidden(moves && deck.lean != 0, for: .top)
                .rotationEffect(.degrees(moves ? deck.lean : 0), anchor: .bottom)
        } else {
            base
                .rotationEffect(.degrees(moves ? deck.lean : 0), anchor: .bottom)
        }
    }
}

/// INF-10660's bookmark: the choice's label on a tab behind the card's trailing edge, the edge the card moves away
/// from, sliding out as the card travels so the label stays on screen. One shape, its notched ribbon tail included,
/// takes one fill and one border (the captain: "make it all solid"): outlined while dragging, filled at the decide line.
struct PhoneCardSwipeBookmark: View {
    let words: String
    let isMain: Bool
    let armed: Bool
    /// The card's offset and lean as drawn on screen, so the bookmark's side and room follow what the eye sees.
    let travel: CGFloat
    let lean: Double
    let cardSize: CGSize
    @State private var width: CGFloat = 0
    @Environment(\.layoutDirection) private var layoutDirection

    var body: some View {
        let direction: Double = travel > 0 ? 1 : -1
        // The tail points away from the card, out of its trailing edge.
        let tailLeft = direction > 0
        let gutter = PhoneTheme.space4
        let slide = CGFloat(PhoneSwipeBookmark.slide(
            width: Double(width), direction: direction, offset: Double(travel), leanDeg: lean,
            cardMinX: Double(gutter), cardWidth: Double(cardSize.width), cardHeight: Double(cardSize.height),
            stageWidth: Double(cardSize.width + 2 * gutter)))
        let fill: Color = armed ? (isMain ? PhoneTheme.accent : PhoneTheme.text) : PhoneTheme.surface
        let tint: Color = armed || !isMain ? .clear : PhoneTheme.accentDim
        let ink: Color = armed ? (isMain ? PhoneTheme.onAccent : PhoneTheme.background) : (isMain ? PhoneTheme.accent : PhoneTheme.text)
        let border: Color = isMain ? PhoneTheme.accent : (armed ? PhoneTheme.text : PhoneTheme.secondary)
        let shape = PhoneSwipeBookmarkShape(tailLeft: tailLeft)
        let inner = PhoneSwipeBookmark.tailPt + 3

        Text(words)
            .font(PhoneFont.bookmark)
            .foregroundStyle(ink)
            .lineLimit(1)
            .fixedSize()
            .environment(\.layoutDirection, layoutDirection)
            .padding(.leading, tailLeft ? inner : PhoneSwipeBookmark.paddingPt)
            .padding(.trailing, tailLeft ? PhoneSwipeBookmark.paddingPt : inner)
            .frame(height: PhoneSwipeBookmark.heightPt)
            .background {
                shape.fill(fill)
                shape.fill(tint)
                shape.strokeBorder(border, lineWidth: 2)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .shadow(color: .black.opacity(0.18), radius: 3, y: 2)
            .offset(x: tailLeft ? -slide : cardSize.width - width + slide, y: PhoneSwipeBookmark.topPt)
            .frame(width: cardSize.width, height: cardSize.height, alignment: .topLeading)
            // Placed by screen sides, since the card's travel and lean are measured on screen; the words keep the
            // phone's own direction above.
            .environment(\.layoutDirection, .leftToRight)
            .accessibilityIdentifier("swipe-stamp")
    }
}

/// The bookmark's outline: a band whose outer end is a notched ribbon tail, cut `notchPt` deep.
struct PhoneSwipeBookmarkShape: InsettableShape {
    let tailLeft: Bool
    var inset: CGFloat = 0

    func path(in rect: CGRect) -> Path {
        let r = rect.insetBy(dx: inset, dy: inset)
        let notch = CGFloat(PhoneSwipeBookmark.notchPt) - inset
        var path = Path()
        if tailLeft {
            path.move(to: CGPoint(x: r.minX, y: r.minY))
            path.addLine(to: CGPoint(x: r.maxX, y: r.minY))
            path.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
            path.addLine(to: CGPoint(x: r.minX, y: r.maxY))
            path.addLine(to: CGPoint(x: r.minX + notch, y: r.midY))
        } else {
            path.move(to: CGPoint(x: r.maxX, y: r.minY))
            path.addLine(to: CGPoint(x: r.minX, y: r.minY))
            path.addLine(to: CGPoint(x: r.minX, y: r.maxY))
            path.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
            path.addLine(to: CGPoint(x: r.maxX - notch, y: r.midY))
        }
        path.closeSubpath()
        return path
    }

    func inset(by amount: CGFloat) -> Self {
        var shape = self
        shape.inset += amount
        return shape
    }
}

/// A held throw moves the card only 30% as far, which leaves the bookmark no room, so its reason shows in this dashed
/// pill in the tab strip's place, with an arrow the way the finger pulls.
struct PhoneCardSwipeReasonPill: View {
    let reason: PhoneSwipeReasonShown
    let context: PhoneMessageContext

    var body: some View {
        HStack(spacing: PhoneTheme.space2) {
            if !reason.right { Image(systemName: "arrow.left") }
            Text(reason.words).lineLimit(1).fixedSize()
            if reason.right { Image(systemName: "arrow.right") }
        }
        .font(PhoneFont.headline)
        .foregroundStyle(PhoneTheme.secondary)
        .padding(.horizontal, 20)
        .frame(height: PhoneSwipeBookmark.reasonPillPt)
        .background(PhoneTheme.surface, in: Capsule())
        .overlay { Capsule().strokeBorder(PhoneTheme.muted, style: StrokeStyle(lineWidth: 2, dash: [6, 4])) }
        .fixedSize()
        .opacity(context.swipeReasonOpacity)
        .scaleEffect(0.9 + 0.1 * context.swipeReasonOpacity)
        .allowsHitTesting(false)
        .accessibilityIdentifier("swipe-stamp")
    }
}

/// What the reason pill shows while a held throw resists: its words and the way the finger pulls on screen.
struct PhoneSwipeReasonShown: Equatable {
    let words: String
    let right: Bool
}

/// The tab strip fades as the reason pill fades in over it. The fade is read here, not in the workspace's toolbar
/// builder, so a held throw's per-frame fade redraws only the strip, never the whole workspace.
struct PhoneSwipeReasonFades: ViewModifier {
    let context: PhoneMessageContext

    func body(content: Content) -> some View {
        content.opacity(1 - context.swipeReasonOpacity)
    }
}

/// Under Reduce Motion, the card stays still and darkens while this pill chip at the logical side carries the label.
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

extension PhoneSwipeWait {
    var words: String {
        switch self {
        case .outOfReach: PhoneMessages.phoneCardsSwipeOutOfReach()
        case .sending: PhoneMessages.phoneCardsSwipeSending()
        case .loading: PhoneMessages.phoneCardsSwipeStillLoading()
        }
    }
}

// MARK: - Deck interaction, throw, tap fly-off, menu, and 4-second Undo hold on PhoneCards

extension PhoneCards {
    var swipeToDecide: Bool { appearance?.swipeToDecide == true }
    /// A held throw's reason while it shows, for the tab strip's place; Reduce Motion's chip carries it instead.
    var swipeReasonShown: PhoneSwipeReasonShown? {
        guard !reduceMotion, deck.resisted, deck.stampOpacity > 0, !deck.stampWords.isEmpty, let side = deck.stampSide else { return nil }
        return PhoneSwipeReasonShown(words: deck.stampWords, right: side.physicalDirection(rightToLeft: isRightToLeft) > 0)
    }
    /// How far the reason pill has faded in, which changes every frame of a held throw and so travels apart from its words.
    var swipeReasonOpacity: Double { swipeReasonShown == nil ? 0 : deck.stampOpacity }
    var isRightToLeft: Bool { layoutDirection == .rightToLeft }

    /// Cards currently on the stage. When Swipe to decide is on, a card waiting in the 4-second Undo hold leaves the deck
    /// at once and returns if Undo is pressed or the hold is dropped; INF-11143: a card whose choice went to be sent stays
    /// out until the stack drops it or its send settles.
    var visibleStack: [PhoneCard] {
        let hidden = deck.hold.hidden
        guard !hidden.isEmpty else { return stack }
        return stack.filter { !hidden.contains($0.id) }
    }

    /// Up to two cards behind the shown card in the deck order (`PhoneCardDeckOrder`), the nearest last, followed by the
    /// shown card on top, each keyed by `id:offer:isPast`. While a finger or a flight holds the deck, the cards underneath
    /// stay the ones drawn when the finger touched it, so a card arriving meanwhile never changes the card about to come up.
    var deckSlots: [PhoneCardDeckSlot] {
        if let past { return [PhoneCardDeckSlot(card: past, depth: 0)] }
        guard let shown = card else { return [] }
        let ids = stack.map(\.id)
        let hidden = deck.hold.hidden
        var under = PhoneCardDeckOrder.underneath(shown.id, in: ids, hidden: hidden)
        if deck.holdsDeck {
            let kept = deck.under.filter { $0 != shown.id && !hidden.contains($0) && ids.contains($0) }
            under = Array((kept + under.filter { !kept.contains($0) }).prefix(2))
        }
        let cards = under.compactMap { id in stack.first { $0.id == id } }
        return cards.enumerated().reversed().map { PhoneCardDeckSlot(card: $0.element, depth: $0.offset + 1) }
            + [PhoneCardDeckSlot(card: shown, depth: 0)]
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

    /// Drag began in Swipe to decide mode: the deck is held from here until it rests, with the cards underneath drawn now.
    func deckSwipeBegan() {
        guard !deck.inFlight else { return }
        driver.stop()
        moves += 1
        if deck.menuOpen { dismissDeckMenu(glideBack: false) }
        swipedFrom = card?.id
        deck.resetDrag()
        deck.clearNotSent()
        deck.grabbed = true
        if let card { deck.under = PhoneCardDeckOrder.underneath(card.id, in: stack.map(\.id), hidden: deck.hold.hidden) }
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
            // INF-11143: a card that cannot take a press right now says why: still loading, sending or out of reach.
            let words = reason.stampWords ?? (reason == .unavailable ? PhoneSwipeWait.of(card, state, inReach: session.contact == "in-reach")?.words : nil)
            deck.resisted = true
            deck.armed = false
            deck.offset = clampedOffset
            deck.lean = PhoneSwipeDecideMotion.leanDeg * Double(max(-1.4, min(1.4, clampedOffset / line)))
            deck.progress = 0
            deck.dim = reduceMotion ? 0.45 * p : 0
            deck.stampSide = side
            deck.stampWords = words ?? ""
            deck.stampOpacity = words == nil ? 0 : min(1, p * 2)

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
            // The bookmark is whole a quarter of the way to the line; Reduce Motion's chip keeps its half.
            deck.stampOpacity = min(1, p / (reduceMotion ? 0.5 : PhoneSwipeBookmark.fadeInShare))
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
            commitDeckThrow(card: card, side: side, target: .action(action, label: label), label: label, speed: velocity)
        case .pressNote(let label):
            commitDeckThrow(card: card, side: side, target: .noteDone(label: label), label: label, speed: velocity)
        case .putAside:
            let label = card.value["corner"]["label"].text ?? PhoneMessages.cardLeaveAside()
            commitDeckThrow(card: card, side: side, target: .putAside(label: label), label: label, speed: velocity)
        case .resist:
            glideDeckBack(speed: velocity)
        }
    }

    /// How far a flying card travels: past the screen's edge on its side, however wide the card.
    private var flyDistance: CGFloat { max(row.width, 320) * 1.5 }

    /// INF-11143: moves the shown card from where it stands to `x` on the row's frame driver, starting in the next frame at
    /// `speed` (the finger's, in points a second) on the row's release spring, as its lean and the card underneath rise
    /// to `lean` and `progress`; `landing` finishes once it gets there, or when another move takes the driver.
    private func flyDeck(to x: CGFloat, lean: Double, progress: Double, speed: CGFloat?, landing: PhoneDeckLanding) {
        driver.stop()
        moves += 1
        let move = moves
        let glide = PhoneCardRowGlide(from: deck.offset, to: x, speed: speed ?? 0, lean: 0)
        let startLean = deck.lean
        let startProgress = deck.progress
        driver.run { time in
            guard move == moves else { landing.finish(); return false }
            let share = glide.share(at: time)
            // The spring nears its end only slowly, and the last points are off the screen or under a third of a point.
            let done = glide.done(at: time) || share > 0.995
            var still = Transaction()
            still.disablesAnimations = true
            withTransaction(still) {
                deck.offset = done ? x : glide.place(at: time)
                deck.lean = done ? lean : startLean + (lean - startLean) * share
                deck.progress = done ? progress : startProgress + (progress - startProgress) * share
            }
            if done { landing.finish() }
            return !done
        }
    }

    /// Starts a flight: its token, and its landing for whatever waits on the move.
    private func beginDeckFlight() -> (token: UInt64, landing: PhoneDeckLanding) {
        deck.landing?.finish()
        let landing = PhoneDeckLanding()
        deck.landing = landing
        return (deck.flights.begin(), landing)
    }

    /// Flies the shown card off the deck before a tapped footer button removes it from the stack:
    /// main choice toward the main side, no toward the other side, any other choice downward. INF-11143: false when Undo,
    /// a chevron, the count's menu, the switch or a close took the deck meanwhile, and the press must not go; otherwise
    /// the card drawn underneath comes up and the tapped card stays out until its press settles. A card flying back in
    /// lands at once and flies off; a tapped card that is no longer the shown one, as when another card came up while
    /// its button read the card, sends its press without flying the shown card.
    func playTapFlyOff(_ tapped: String, _ direction: PhoneSwipeTapDirection) async -> Bool {
        guard swipeToDecide, past == nil else { return true }
        if deck.flyingIn {
            driver.stop()
            moves += 1
            deck.endFlight()
            deck.resetDrag()
        }
        // A throw or another fly-off already takes this card off the deck.
        guard !deck.inFlight else { return false }
        guard let card, card.id == tapped else { return true }
        deck.closeMenuState()
        let (token, landing) = beginDeckFlight()
        let previous = stack.map(\.id)
        // Drawn now, as a touch draws it, so a card arriving in flight changes neither the card underneath nor the landing.
        deck.under = PhoneCardDeckOrder.underneath(card.id, in: previous, hidden: deck.hold.hidden)
        let drawn = deck.under.first
        if reduceMotion {
            withAnimation(PhoneCardRowMotion.fade) { deck.tapOpacity = 0 } completion: { landing.finish() }
        } else {
            switch direction {
            case .towardMain, .towardOther:
                let side: PhoneSwipeSide = direction == .towardMain ? .towardMain : .towardOther
                let dir = CGFloat(side.physicalDirection(rightToLeft: isRightToLeft))
                flyDeck(to: dir * flyDistance, lean: Double(dir) * PhoneSwipeDecideMotion.leanDeg * 1.8, progress: 1,
                        speed: nil, landing: landing)
            case .downward:
                withAnimation(.easeOut(duration: PhoneSwipeDecideMotion.flySeconds)) {
                    deck.offsetY = 36
                    deck.tapOpacity = 0
                    deck.progress = 1
                } completion: { landing.finish() }
            }
        }
        await landing.wait()
        guard deck.flights.land(token) else { return false }
        deck.landing = nil
        deck.hold.leave(card.id)
        selected = PhoneCardDeckOrder.comesUp(after: card.id, drawn: drawn, previous: previous, ids: stack.map(\.id),
                                              hidden: deck.hold.hidden)
        deck.resetDrag()
        deckRested()
        return true
    }

    /// A tapped button's press settled: the stack, not the deck, now says whether its card shows.
    func tapSettled(_ cardID: String) {
        deck.hold.settled(cardID)
        keepDeckBodies()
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

    /// Glides the deck card back to rest with no overshoot (or fades its dim/chip under Reduce Motion), ending any flight,
    /// and lets the deck rest once it is back.
    func glideDeckBack(speed: CGFloat?) {
        deck.endFlight()
        driver.stop()
        moves += 1
        let move = moves
        if reduceMotion {
            withAnimation(PhoneCardRowMotion.fade) { deck.resetDrag() } completion: { if move == moves { deckRested() } }
            return
        }
        let startProgress = deck.progress
        let startOpacity = deck.stampOpacity
        let glide = PhoneCardRowGlide(from: deck.offset, to: 0, speed: speed ?? 0, lean: deck.lean)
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
            if done { deckRested() }
            return !done
        }
    }

    /// The deck is still again: the cards underneath follow the deck order once more, a held card dropped meanwhile flies
    /// back, a marked arrival that waited shows, and the bodies kept are the deck's own next cards'.
    func deckRested() {
        deck.grabbed = false
        deck.under = []
        if let id = deck.returning {
            deck.returning = nil
            if stack.contains(where: { $0.id == id }) && !deck.hold.hidden.contains(id) {
                flyIn(id)
                return
            }
        }
        // A card asked for while the deck was held, a marked arrival or a pick, flies in over the card that just came up,
        // which stays drawn under it until it lands, so the landing never swaps it out.
        if let id = deck.pendingShow {
            deck.pendingShow = nil
            if id != card?.id && visibleStack.contains(where: { $0.id == id }) {
                flyIn(id)
                return
            }
        }
        keepDeckBodies()
    }

    /// INF-11143: Undo, a chevron, the count's menu, turning the switch off or the shown card closing takes the deck from a
    /// throw or tapped fly-off in flight, whose landing then does nothing, and from a parked menu; the deck rests at once.
    func releaseDeck() {
        deck.endFlight()
        deck.closeMenuState()
        driver.stop()
        moves += 1
        deck.returning = nil
        deck.pendingShow = nil
        deck.resetDrag()
        deckRested()
    }

    /// Brings `id` back on top of the deck, flying in from the side it was thrown to.
    private func flyIn(_ id: String) {
        guard stack.contains(where: { $0.id == id }) else { keepDeckBodies(); return }
        let shown = card?.id
        selected = id
        past = nil
        if reduceMotion {
            deck.resetDrag()
            keepDeckBodies()
            return
        }
        // The card shown until now stays drawn under the incoming one until it lands, as a touch draws it, so no other
        // card shows beneath it.
        if let shown, shown != id { deck.under = [shown] }
        let (token, landing) = beginDeckFlight()
        deck.flyingIn = true
        var still = Transaction()
        still.disablesAnimations = true
        withTransaction(still) {
            deck.resetDrag()
            deck.offset = deck.heldSide * flyDistance
            deck.lean = Double(deck.heldSide) * PhoneSwipeDecideMotion.leanDeg * 1.8
            deck.progress = 1
        }
        flyDeck(to: 0, lean: 0, progress: 0, speed: nil, landing: landing)
        Task { @MainActor in
            await landing.wait()
            guard deck.flights.land(token) else { return }
            deck.flyingIn = false
            deck.landing = nil
            deck.resetDrag()
            deckRested()
        }
    }

    /// A held choice that will not be sent: the pager says why for the length of a hold, and a card still on the stack
    /// comes back on top, flying in, once no finger or flight holds the deck.
    private func bringBack(_ id: String, words: String?) {
        if let words { deck.showNotSent(words) }
        guard stack.contains(where: { $0.id == id }) else { return }
        if deck.holdsDeck { deck.returning = id } else { flyIn(id) }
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

    /// Closes the popover menu and glides the parked card back to rest, or, with `glideBack` false, puts it back at once.
    func dismissDeckMenu(glideBack: Bool = true) {
        let wasOpen = deck.menuOpen || deck.menuCardVersion != nil
        deck.closeMenuState()
        guard wasOpen else { return }
        if glideBack {
            glideDeckBack(speed: nil)
        } else {
            deck.resetDrag()
            deckRested()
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
        commitDeckThrow(card: live, side: .towardOther, target: .action(rowItem.action, label: label), label: label, speed: nil)
    }

    /// Flies the card off the deck from the first frame at the finger's speed while its answers are read, then holds the
    /// choice for 4 seconds with Undo and shows the card that was drawn underneath (INF-11143). A reading that fails
    /// glides the card back, its pane saying why; a flight that Undo, a chevron, the count's menu, the switch or a close
    /// took over does nothing when it lands.
    func commitDeckThrow(card: PhoneCard, side: PhoneSwipeSide, target: PhoneSwipeThrowTarget, label: String, speed: CGFloat?) {
        guard !deck.inFlight, deckBridge.cardID == card.id, let prepare = deckBridge.prepareSend else {
            if !deck.inFlight { glideDeckBack(speed: nil) }
            return
        }
        let (token, landing) = beginDeckFlight()
        let version = PhoneSwipeCardVersion(card)
        let previous = stack.map(\.id)
        // The card drawn underneath while the finger held the deck, or for a menu pick the deck's next card now.
        let drawn = deck.under.first ?? PhoneCardDeckOrder.underneath(card.id, in: previous, hidden: deck.hold.hidden).first
        let dir = CGFloat(side.physicalDirection(rightToLeft: isRightToLeft))
        deck.stampSide = side
        deck.stampWords = label
        deck.resisted = false
        deck.armed = true
        deck.stampOpacity = 1
        if reduceMotion {
            withAnimation(PhoneCardRowMotion.fade) { deck.dim = 1; deck.stampOpacity = 0 } completion: { landing.finish() }
        } else {
            flyDeck(to: dir * flyDistance, lean: Double(dir) * PhoneSwipeDecideMotion.leanDeg * 1.8, progress: 1,
                    speed: speed, landing: landing)
        }

        Task { @MainActor in
            let prepared = await prepare(target)
            guard deck.flights.isCurrent(token) else { return }
            guard let prepared else {
                glideDeckBack(speed: nil)
                return
            }
            await landing.wait()
            guard deck.flights.isCurrent(token) else { return }
            // The card did not change or close, and the computer is still in reach, while it flew.
            guard session.canChange,
                  let live = stack.first(where: { $0.id == card.id }),
                  PhoneSwipeCardVersion(live) == version else {
                if stack.contains(where: { $0.id == card.id }) {
                    glideDeckBack(speed: nil)
                } else {
                    deck.endFlight()
                    deck.resetDrag()
                    deckRested()
                }
                return
            }
            guard deck.flights.land(token) else { return }
            deck.landing = nil
            let held = deck.hold.hold(version: version, label: label, payload: prepared)
            deck.heldSide = dir
            selected = PhoneCardDeckOrder.comesUp(after: card.id, drawn: drawn, previous: previous, ids: stack.map(\.id),
                                                  hidden: deck.hold.hidden)
            past = nil
            deck.resetDrag()
            deck.cancelHoldTimer()
            deck.holdStartedAt = Date()
            if case .send(let earlier) = held.effect {
                sendVerified(earlier)
            }
            deckRested()

            let holding = held.token
            deck.holdTask = Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(Int(PhoneSwipeDecideMotion.undoHoldSeconds * 1000)))
                guard !Task.isCancelled else { return }
                let effect = deck.hold.timerFired(token: holding)
                deck.holdStartedAt = nil
                deck.holdTask = nil
                if case .send(let entry) = effect {
                    sendVerified(entry)
                }
            }
        }
    }

    /// Cancels the currently held thrown choice and flies its card back onto the top of the deck; a throw in flight is
    /// taken over and does nothing when it lands.
    func undoHeld() {
        deck.cancelHoldTimer()
        let effect = deck.hold.undo()
        guard case .undone(let entry) = effect else { return }
        releaseDeck()
        deck.clearNotSent()
        flyIn(entry.version.cardID)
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
            let open = stack.contains(where: { $0.id == entry.version.cardID })
            bringBack(entry.version.cardID,
                      words: open ? PhoneMessages.phoneCardsSwipeNotSentChanged() : PhoneMessages.phoneCardsSwipeNotSentClosed())
        }
    }

    /// Why a held choice did not go when the phone cannot change: out of reach, or nothing for a phone in reach that may
    /// only read, as before.
    private var notSentForReach: String? {
        session.contact == "in-reach" ? nil : PhoneMessages.phoneCardsSwipeNotSentOutOfReach()
    }

    /// A card asked for by "N new", a notification's or notice's tap or a Tasks row: while a finger, a flight or the
    /// parked menu holds the deck it waits and flies in once the deck rests, so the landing never overrides it.
    /// False when it shows at once.
    func deckWaits(toShow id: String) -> Bool {
        guard swipeToDecide, past == nil, deck.holdsDeck else { return false }
        deck.pendingShow = id
        return true
    }

    /// Reconciles menu and hold state when reachability / `canChange` changes.
    func reconcileDeckReach() {
        if !session.canChange && deck.menuOpen {
            dismissDeckMenu(glideBack: true)
        }
        let effect = deck.hold.reachChanged(canChange: session.canChange)
        if case .dropped(let entry) = effect {
            deck.cancelHoldTimer()
            bringBack(entry.version.cardID, words: notSentForReach)
        }
    }

    /// Verifies right before dispatch that the computer is still in reach and the held card has not changed or closed,
    /// then sends through `session.change`; a choice that cannot go is not sent, and the pager says why.
    private func sendVerified(_ entry: PhoneSwipeHold<PhoneSwipePreparedSend>.Entry) {
        let id = entry.version.cardID
        let live = stack.first(where: { $0.id == id })
        guard session.canChange, let live, PhoneSwipeCardVersion(live) == entry.version else {
            deck.hold.settled(id)
            let words = !session.canChange ? notSentForReach
                : live == nil ? PhoneMessages.phoneCardsSwipeNotSentClosed() : PhoneMessages.phoneCardsSwipeNotSentChanged()
            bringBack(id, words: words)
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
            // The session now holds the card back while its change is out, or brings it back on a refusal.
            deck.hold.settled(cardID)
            keepDeckBodies()
        }
    }
}
