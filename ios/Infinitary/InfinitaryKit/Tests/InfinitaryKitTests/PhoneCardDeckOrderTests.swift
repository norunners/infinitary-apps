import Foundation
import Testing
@testable import InfinitaryKit

/// INF-11143, the captain: "when i start dragging a card, the next card reveals, but after i actually release the first
/// card, it's not the previously revealed card that shows up underneath" and "i click on the diagram, instead of opening
/// the diagram it would jump to another card". The plan's answer: the card that comes up after a throw is the card drawn
/// underneath, in stack order, and nothing moves the deck while a throw holds it.
struct PhoneCardDeckOrderTests {
    private static func version(_ id: String) -> PhoneSwipeCardVersion {
        PhoneSwipeCardVersion(cardID: id, offerID: "offer-\(id)", body: "<p>\(id)</p>")
    }

    /// Formal verification, bounded check: after a throw the card that comes up is the card the deck drew underneath while
    /// the finger held it, never a card held for Undo or leaving, and it stays shown when the earlier choice's send leaves
    /// the stack, when the 4-second hold ends and when the thrown card leaves. Every stack of 1 to 7 cards, every shown card,
    /// and an earlier throw still held on any other card or none, run through the deck order and the hold the app calls,
    /// in the app's order: drag, let go, commit (which sends the earlier choice), its send landing, the hold ending.
    @Test func theCardThatComesUpIsTheCardDrawnUnderneath() {
        var states = 0
        for count in 1...7 {
            let ids = (1...count).map { "card-\($0)" }
            for shown in ids {
                for earlier in [nil] + ids.filter({ $0 != shown }) {
                    states += 1
                    let name = "\(ids) shown \(shown) earlier \(earlier ?? "none")"
                    var hold = PhoneSwipeHold<String>()
                    if let earlier { _ = hold.hold(version: Self.version(earlier), label: "Send", payload: earlier) }

                    // While the finger drags, the deck draws the card underneath.
                    let drawn = PhoneCardDeckOrder.underneath(shown, in: ids, hidden: hold.hidden).first

                    // The throw lands: the thrown choice is held and the earlier one goes to be sent.
                    let thrown = hold.hold(version: Self.version(shown), label: "Send", payload: shown)
                    let cameUp = PhoneCardDeckOrder.comesUp(after: shown, drawn: drawn, previous: ids, ids: ids, hidden: hold.hidden)
                    #expect(cameUp == drawn, "\(name): drew \(drawn ?? "nothing"), came up \(cameUp ?? "nothing")")
                    if let cameUp {
                        #expect(!hold.hidden.contains(cameUp), "\(name): \(cameUp) is held or leaving")
                        #expect(cameUp != earlier && cameUp != shown, "\(name): \(cameUp) is a thrown card")
                    }

                    // The earlier choice's send leaves the stack.
                    var stack = ids
                    if case .send(let sent) = thrown.effect {
                        #expect(sent.payload == earlier, "\(name): sent \(sent.payload)")
                        stack.removeAll { $0 == sent.version.cardID }
                        _ = hold.stackChanged(stack.map(Self.version))
                    }
                    var selected = PhoneCardDeckOrder.keeps(cameUp, previous: ids, ids: stack, hidden: hold.hidden)
                    #expect(selected == cameUp, "\(name): the earlier send moved the deck to \(selected ?? "nothing")")

                    // The 4-second hold ends and the thrown choice is sent; then the stack drops it.
                    let ended = hold.timerFired(token: thrown.token)
                    #expect(ended == .send(PhoneSwipeHold.Entry(token: thrown.token, version: Self.version(shown), label: "Send",
                                                                 payload: shown)), "\(name): the hold sent \(ended)")
                    let before = stack
                    selected = PhoneCardDeckOrder.keeps(selected, previous: before, ids: stack, hidden: hold.hidden)
                    #expect(selected == cameUp, "\(name): the hold's end moved the deck to \(selected ?? "nothing")")
                    #expect(PhoneCardDeckOrder.underneath(selected ?? "", in: stack, hidden: hold.hidden).allSatisfy { $0 != shown },
                            "\(name): the sent card shows again underneath")
                    stack.removeAll { $0 == shown }
                    _ = hold.stackChanged(stack.map(Self.version))
                    selected = PhoneCardDeckOrder.keeps(selected, previous: before, ids: stack, hidden: hold.hidden)
                    #expect(selected == cameUp, "\(name): the thrown card leaving moved the deck to \(selected ?? "nothing")")
                    #expect(hold.hidden.isEmpty, "\(name): \(hold.hidden) stay hidden after the stack dropped them")
                }
            }
        }
        // Each count n gives n shown cards times n choices of earlier card (n - 1 others or none).
        #expect(states == (1...7).map { $0 * $0 }.reduce(0, +))
    }

    /// The deck draws the cards after the shown one in stack order, going round, so the last card's next is the first.
    @Test func theLastCardDrawsTheFirstUnderIt() {
        let ids = ["card-1", "card-2", "card-3", "card-4"]
        #expect(PhoneCardDeckOrder.underneath("card-4", in: ids) == ["card-1", "card-2"])
        #expect(PhoneCardDeckOrder.underneath("card-2", in: ids, hidden: ["card-3"]) == ["card-4", "card-1"])
        #expect(PhoneCardDeckOrder.underneath("card-9", in: ids).isEmpty)
    }

    /// A card closed on the computer while shown: the next card after it in the stack as it stood comes up, going round,
    /// and a drawn card that left meanwhile gives way to that next card.
    @Test func aCardClosedElsewhereBringsUpTheNextInStackOrder() {
        let previous = ["card-1", "card-2", "card-3", "card-4"]
        #expect(PhoneCardDeckOrder.keeps("card-4", previous: previous, ids: ["card-1", "card-2", "card-3"], hidden: []) == "card-1")
        #expect(PhoneCardDeckOrder.keeps("card-2", previous: previous, ids: ["card-1", "card-3", "card-4"], hidden: ["card-3"]) == "card-4")
        #expect(PhoneCardDeckOrder.comesUp(after: "card-2", drawn: "card-3", previous: previous, ids: ["card-1", "card-4"],
                                           hidden: []) == "card-4")
        #expect(PhoneCardDeckOrder.keeps("card-1", previous: ["card-1"], ids: [], hidden: []) == nil)
    }

    /// A refused or settled send hands its card back to the stack: the deck no longer leaves it out.
    @Test func aSettledSendShowsItsCardAgain() {
        var hold = PhoneSwipeHold<String>()
        _ = hold.hold(version: Self.version("card-1"), label: "Send", payload: "card-1")
        _ = hold.flush()
        #expect(hold.hidden == ["card-1"])
        hold.settled("card-1")
        #expect(hold.hidden.isEmpty)
        hold.leave("card-2")
        #expect(hold.hidden == ["card-2"])
    }

    /// Formal verification, bounded check: a throw or tapped fly-off whose flight was cancelled (by Undo, a chevron, the
    /// count's menu, the switch or a close) never holds or sends its choice when it lands, and each thrown choice is sent
    /// at most once. Every sequence of six events, driven through the flights and the hold as the app drives them.
    @Test func aStaleFlightNeverHoldsOrSends() {
        enum Event: CaseIterable { case throwCard, landCurrent, landStale, cancel, timer, flush, undo, cardClosed }
        struct World {
            var flights = PhoneSwipeFlights()
            var hold = PhoneSwipeHold<String>()
            var flying: [UInt64: String] = [:]
            var stale: [UInt64: String] = [:]
            var cancelled: Set<String> = []
            var sent: [String: Int] = [:]
            var thrown = 0
        }
        var sequences = 0

        func record(_ effect: PhoneSwipeHold<String>.Effect, in world: inout World) {
            guard case .send(let entry) = effect else { return }
            world.sent[entry.payload, default: 0] += 1
            #expect(world.sent[entry.payload] == 1, "\(entry.payload) sent \(world.sent[entry.payload] ?? 0) times")
            #expect(!world.cancelled.contains(entry.payload), "\(entry.payload) was cancelled in flight and still sent")
        }

        func explore(_ world: World, depth: Int) {
            guard depth < 6 else { sequences += 1; return }
            for event in Event.allCases {
                var next = world
                switch event {
                case .throwCard:
                    // A second throw waits for the flying card: the deck takes no drag while one flies.
                    if !next.flights.flying {
                        next.thrown += 1
                        next.flying[next.flights.begin()] = "choice-\(next.thrown)"
                    }
                case .landCurrent:
                    if let token = next.flights.current, let choice = next.flying[token], next.flights.land(token) {
                        next.flying[token] = nil
                        record(next.hold.hold(version: Self.version(choice), label: "Send", payload: choice).effect, in: &next)
                    }
                case .landStale:
                    for (token, choice) in next.stale {
                        let landed = next.flights.land(token)
                        #expect(!landed, "\(choice)'s cancelled flight landed")
                    }
                case .cancel:
                    if let token = next.flights.current, let choice = next.flying[token] {
                        next.flights.cancel()
                        next.flying[token] = nil
                        next.stale[token] = choice
                        next.cancelled.insert(choice)
                    }
                case .timer:
                    if let token = next.hold.current?.token { record(next.hold.timerFired(token: token), in: &next) }
                case .flush:
                    record(next.hold.flush(), in: &next)
                case .undo:
                    _ = next.hold.undo()
                case .cardClosed:
                    _ = next.hold.stackChanged([])
                }
                explore(next, depth: depth + 1)
            }
        }

        explore(World(), depth: 0)
        #expect(sequences == 262_144)
    }

    /// Plan item 10: a throw that resists on a card that cannot take a press says why, in the order the throw checks.
    @Test func aResistOnAnUnavailableCardSaysWhy() throws {
        func makeCard(_ actions: [PhoneJSON]) throws -> PhoneCard {
            try PhoneCard(.object(["id": .string("card-1"), "title": .string("Harbour notice"), "author": .string("crewmate"),
                                   "body": .string("<p>The notice is ready.</p>"), "actions": .array(actions)]))
        }
        let card = try makeCard([.object(["id": .string("send"), "label": .string("Send"), "default": .bool(true)])])
        let note = try makeCard([])
        let cannot = PhoneSwipeCardState(canChange: false, changing: true, revealed: false)
        #expect(PhoneSwipeWait.of(card, cannot, inReach: false) == .outOfReach)
        // A phone in reach that may only read cannot change by waiting, so it says nothing, as before.
        #expect(PhoneSwipeWait.of(card, cannot, inReach: true) == nil)
        #expect(PhoneSwipeWait.of(card, PhoneSwipeCardState(changing: true, revealed: false), inReach: true) == .sending)
        #expect(PhoneSwipeWait.of(card, PhoneSwipeCardState(revealed: false), inReach: true) == .loading)
        #expect(PhoneSwipeWait.of(note, PhoneSwipeCardState(revealed: false, carryHolds: true), inReach: true) == nil)
        #expect(PhoneSwipeWait.of(card, PhoneSwipeCardState(carryHolds: true), inReach: true) == nil)
    }
}
