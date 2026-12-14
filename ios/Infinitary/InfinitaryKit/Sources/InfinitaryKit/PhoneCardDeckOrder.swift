import Foundation

/// INF-11143: Swipe to decide's one deck order. The cards drawn under the shown card are the ones after it in stack order,
/// going round, less the hidden ones (a choice held for Undo, a card whose send has not yet left the stack); the card that
/// comes up when the shown card leaves the deck, by a throw, a menu pick, a tapped button, putting it aside or closing on
/// the computer, is the card drawn under it. Unread cards wait for "N new", as the count and chevrons go (the captain's
/// answer to the plan's next-card question). The row, with Swipe to decide off, keeps the Mac's rule
/// (`PhoneCardDeparture`).
public enum PhoneCardDeckOrder {
    /// The cards after `shown` in `ids`, going round, that are not hidden, nearest first, at most `depth` of them.
    /// A shown card missing from `ids` draws nothing under it.
    public static func underneath(_ shown: String, in ids: [String], hidden: Set<String> = [], depth: Int = 2) -> [String] {
        Array(round(after: shown, in: ids).filter { !hidden.contains($0) }.prefix(depth))
    }

    /// The card that comes up when `left` leaves the deck. `drawn` is the card drawn under it while a finger or a throw
    /// held the deck, which comes up while it is still on the deck; otherwise the next card after `left` in `previous`,
    /// the stack as it stood with `left` shown, that is still in `ids` and not hidden; nil when no card is left to show.
    public static func comesUp(after left: String?, drawn: String? = nil, previous: [String], ids: [String],
                               hidden: Set<String>) -> String? {
        let showable = ids.filter { !hidden.contains($0) }
        if let drawn, showable.contains(drawn) { return drawn }
        if let left, let next = round(after: left, in: previous).first(where: showable.contains) { return next }
        return showable.first
    }

    /// The shown card after the stack changed: `selected` while it is still on the deck, which nothing re-picks, else the
    /// card that comes up after it, `drawn` first.
    public static func keeps(_ selected: String?, drawn: String? = nil, previous: [String], ids: [String],
                             hidden: Set<String>) -> String? {
        if let selected, ids.contains(selected), !hidden.contains(selected) { return selected }
        return comesUp(after: selected, drawn: drawn, previous: previous, ids: ids, hidden: hidden)
    }

    /// The cards after `id` in `ids`, going round, without `id` itself.
    private static func round(after id: String, in ids: [String]) -> [String] {
        guard let at = ids.firstIndex(of: id) else { return [] }
        return Array(ids[(at + 1)...] + ids[..<at])
    }
}

/// INF-11143: the deck's throws and tapped fly-offs in flight. Each flight carries a token; Undo, a chevron, the count's
/// menu, turning the switch off and the shown card closing cancel it, and a flight that lands with a token that is no
/// longer current does nothing: it never holds or sends its choice.
public struct PhoneSwipeFlights: Equatable, Sendable {
    public private(set) var current: UInt64?
    private var next: UInt64 = 1

    public init() {}

    public var flying: Bool { current != nil }

    /// Starts a flight, replacing any other, and returns its token.
    public mutating func begin() -> UInt64 {
        let token = next
        next &+= 1
        current = token
        return token
    }

    public mutating func cancel() { current = nil }

    /// Whether `token` is still the flight in progress.
    public func isCurrent(_ token: UInt64) -> Bool { current == token }

    /// Ends the flight `token`; false for a flight that was cancelled or replaced, which must do nothing more.
    public mutating func land(_ token: UInt64) -> Bool {
        guard current == token else { return false }
        current = nil
        return true
    }
}

/// INF-11143: why a throw resists on a card that cannot take a press right now, for the reason pill's words.
public enum PhoneSwipeWait: Equatable, Sendable {
    /// The phone cannot send changes to its computer.
    case outOfReach
    /// The card is sending a press already.
    case sending
    /// The card's body has not finished loading, so its answers cannot be read.
    case loading

    /// Why a throw on `card` in `state` resists as `PhoneSwipeBlockReason.unavailable`, in the order
    /// `PhoneSwipeDecision.resolve` checks: nil when it waits on none of these, such as a past card, a panel's card, one
    /// held by photos still being added, or a phone in reach that may only read, which cannot change by waiting. A live
    /// note takes a throw before its body loads, so loading never holds one.
    public static func of(_ card: PhoneCard, _ state: PhoneSwipeCardState, inReach: Bool) -> PhoneSwipeWait? {
        guard !card.isPast, card.panelEntryID == nil else { return nil }
        if !state.canChange { return inReach ? nil : .outOfReach }
        if state.changing { return .sending }
        if !card.actions.isEmpty && !state.revealed { return .loading }
        return nil
    }
}
