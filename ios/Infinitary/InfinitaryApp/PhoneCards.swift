import InfinitaryKit
import SwiftUI

struct PhoneCards<Content: View>: View {
    let session: ReadOnlySession
    let sharedFoot: Bool
    @ViewBuilder let layout: (AnyView, AnyView) -> Content
    @Environment(PhoneMessageContext.self) private var messageContext
    /// INF-3830 piece 3: the computer's panels, whose own cards wait on Home after the computer's.
    @Environment(PhonePanelsModel.self) private var panels: PhonePanelsModel?
    @Environment(PhoneAppearance.self) var appearance: PhoneAppearance?
    @Environment(\.layoutDirection) var layoutDirection
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.verticalSizeClass) private var verticalSize
    @State var selected: String?
    @State var past: PhoneCard?
    @State private var previousIDs: [String] = []
    /// The cards the project focus held off the row at its last change: one it brings back returns to its place and is
    /// no arrival, so a held `holdsPlace` card never jumps forward on All projects (INF-2820 piece 3, the Mac's
    /// `reconcileStack`).
    @State private var heldIDs: Set<String> = []
    @State var sent = 0
    /// The crew scene's last scroll reading, kept here because the scene is drawn fresh each time the last card leaves.
    @State private var scenePan = PanReading()
    /// INF-2565, the captain: "i don't think we should auto flip". A revision gives the card a new offer, so its pane is
    /// built again to draw the new body; the side it shows and the thread it has read live here, per card, and outlast that.
    @State var sides: [String: PhoneCardSide] = [:]
    /// INF-5608 piece 2: each card's field photos, kept here past its pane, so a refused press brings them back to it.
    @State var fieldPhotos: [String: [PhonePhoto]] = [:]
    /// INF-3110: where the row of cards stands while a finger or a page turn moves it.
    @State var row = PhoneCardRow()
    /// INF-9611: deck drag, bookmark, popover menu, and 4-second Undo hold when Swipe to decide is on.
    @State var deck = PhoneCardDeckState()
    @State var deckBridge = PhoneDeckBridge()
    /// The row is still moving to the card the count already names; that card is read once it settles.
    @State private var moving = false
    /// The card a swipe started on; a swipe whose card left the stack meanwhile lets go without paging.
    @State var swipedFrom: String?
    /// The cards built beside the shown one while the row moves; once it stops they are plain edges again.
    @State private var built: Set<String> = []
    /// Counts the row's moves, so a move that another one cut short does not end the newer one.
    @State var moves = 0
    /// INF-3460: the card the row is built around while a page turn glides on to the card the count already names. The
    /// lift only starts the glide; the row is built again around the new card once the glide ends, or a finger touches it.
    @State private var base: String?
    /// INF-4541: the way the glide from `base` heads, so a turn round the ring counts one card, not the whole row.
    @State private var baseHeading = 1
    /// INF-3460: moves the row frame by frame through a release, a chevron's slide or a page key's.
    @State var driver = PhoneCardRowDriver()
    /// INF-3460: the bodies of the shown card and the cards beside it, kept loaded while the row is still.
    @State private var bodies = PhoneCardBodies()
    /// INF-4541: with two cards the row's other card sits on one side only, the side the last move came from or the one a
    /// swipe heads to: 1 after the shown card, -1 before it. Nil leaves it on its side in the stack.
    @State private var ringSide: Int?
    /// The card updates "N new" left or showed that were still new, which later presses pass over (`showNew`).
    @State private var newShown: [String] = []
    /// The card updates that drew while shown at rest, whether or not their sighting reached the computer.
    @State private var newRead: Set<String> = []
    /// The card updates "N new" came back to after showing every new card once, which it does not come back to again.
    @State private var newReturned: Set<String> = []
    @Environment(\.accessibilityReduceMotion) var reduceMotion
    /// Home's row: the computer's cards, then the cards the panels put up on this phone, as the Mac's stack holds both.
    var stack: [PhoneCard] { session.stack + (panels?.stackCards ?? []) }
    func hasSeen(_ card: PhoneCard) -> Bool {
        if let entry = card.panelEntryID { return panels?.cards.unread.contains(entry) != true }
        return session.hasSeen(card)
    }
    var card: PhoneCard? { past ?? visibleStack.first(where: { $0.id == selected }) ?? visibleStack.first }

    private var hasPager: Bool {
        (!visibleStack.isEmpty || deck.heldEntry != nil) && !messageContext.composerAside && !(messageContext.keyboardUp && phoneOnItsSide(verticalSize))
    }

    private var stage: some View {
        VStack(spacing: PhoneTheme.space3) {
            if card != nil {
                if swipeToDecide && past == nil {
                    cardDeck
                } else {
                    cardRow
                }
            } else if session.showsStageGreeting {
                PhoneStageGreeting(session: session, pan: scenePan)
            } else {
                // INF-1060 keeps the empty stage free of placeholder words; INF-1066 adds its native crew.
                PhoneCrewScene(session: session, pan: scenePan)
                    .frame(maxWidth: .infinity, maxHeight: .infinity).padding(.vertical, PhoneTheme.space5)
            }
            // INF-589 item 11: with no card to page, the pager hides. INF-1517: cards put aside wait in Tasks, as on the Mac.
            // INF-2095: the count and its menu take the stack in the same update, so it never draws a count its menu lacks.
            // INF-2568: on a phone on its side the keyboard leaves about two lines of room, which the field typed in needs.
            // INF-3468: on any device, while a text box in the card holds the keyboard, the pager steps aside for the card.
            if hasPager && !sharedFoot { pager }
        }
        // INF-3110, the captain's "widen the card only": the card takes the stage's whole width less its gutters on any width,
        // so a card beside it shows the same 8-point edge on an iPad as on an iPhone; the message box keeps the column.
        .padding(.horizontal, PhoneTheme.space4).frame(maxWidth: .infinity)
    }

    var body: some View {
        layout(AnyView(stage), AnyView(Group { if hasPager { pager } }))
        // INF-3462: no fill of its own, so the crew scene Home draws under the stage shows past the stage's edges.
        // INF-589 item 12: a soft tap once the computer accepts an answer or a reply; never on a page turn.
        .sensoryFeedback(.phone, trigger: sent)
        // INF-9611: one light selection tick each time a throw crosses the decide line.
        .sensoryFeedback(.selection, trigger: deck.tickCount)
        .onAppear {
            deckBridge.flushBeforeTap = { flushHeld() }
            deckBridge.tapFlyOff = { await playTapFlyOff($0, $1) }
            deckBridge.tapSettled = { tapSettled($0) }
        }
        .onChange(of: stack.map(PhoneSwipeCardVersion.init)) { _, _ in reconcileDeckStack() }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { flushHeld(); dismissDeckMenu(glideBack: false) }
        }
        .onChange(of: swipeToDecide) { _, on in
            if !on { flushHeld(); releaseDeck() }
        }
        .onChange(of: session.canChange) { _, _ in reconcileDeckReach() }
        .onChange(of: swipeReasonShown) { _, shown in messageContext.swipeReason = shown }
        .onChange(of: swipeReasonOpacity) { _, opacity in messageContext.swipeReasonOpacity = opacity }
        .onDisappear { messageContext.swipeReason = nil; messageContext.swipeReasonOpacity = 0 }
        .onChange(of: deck.menuOpen) { old, open in
            if old && !open && deck.menuCardID != nil { dismissDeckMenu(glideBack: true) }
        }
        .onChange(of: card.map { $0.isPast ? PhoneMessageContext.Card.past($0.id) : .current($0.id) }, initial: true) { _, shown in
            // A panel's card is this phone's own: the computer hears no card it does not hold.
            messageContext.card = card?.panelEntryID == nil ? shown : nil
            messageContext.cardShown = card != nil
            if card == nil { messageContext.replyTucked = false }
            panels?.shownCard = card?.panelEntryID
        }
        .onChange(of: card?.value["width"].text, initial: true) { _, width in messageContext.cardWidth = width }
        .onChange(of: stack.map(\.id), initial: true) { _, ids in
            if ids.isEmpty && CharacterCues.clearedByPress(previousIDs) { CharacterCues.fidgetOnNextSight() } // The last-card fidget.
            let decks = swipeToDecide && past == nil
            // INF-11143: the deck's next card for a shown card that closed on another computer: the card drawn under it
            // while a finger or a throw held the deck, read before the deck lets go of it.
            let drawn = decks && deck.holdsDeck ? deck.under.first : nil
            // A card closed on another computer mid-swipe: the swipe lets go and the stack's own rule picks the card. In the
            // deck the throw, tapped fly-off or menu on it ends too, and the deck rests (INF-11143).
            if swipedFrom != nil && !ids.contains(swipedFrom!) {
                swipedFrom = nil
                if decks { releaseDeck() }
                else { withAnimation(PhoneCardRowMotion.fade) { row.settle() } completion: { [moves] in stopped(moves) } }
            } else if decks, deck.holdsDeck, let shown = selected, !ids.contains(shown) {
                releaseDeck()
            }
            // A card a glide moves from or to closed on another computer: the glide stops where the stack's rule picks.
            if let from = base, !ids.contains(from) || !ids.contains(selected ?? from) {
                driver.stop(); base = nil; moves += 1
                withAnimation(PhoneCardRowMotion.fade) { row.settle() } completion: { [moves] in stopped(moves) }
            }
            // A marked arrival comes forward, unless a text box in the shown card holds the keyboard: then it waits as
            // new, as on the Mac (docs/card-authoring.md, "Declared continuity").
            let typing = messageContext.keyboardUp && (messageContext.replyFocused || messageContext.panelCardTyping)
            if !typing, let marked = stack.first(where: { !previousIDs.contains($0.id) && !heldIDs.contains($0.id) && $0.value["holdsPlace"].flag }) {
                // INF-11143: while a finger or a throw holds the deck it waits, and shows once the deck rests.
                if decks && deck.holdsDeck { deck.pendingShow = marked.id } else { selected = marked.id; past = nil }
            } else if decks {
                // INF-11143: the deck's one order: the shown card stays while it is on the deck, else the card drawn under
                // it comes up; unread cards wait for "N new" (the captain's answer to the plan's next-card question).
                selected = PhoneCardDeckOrder.keeps(selected, drawn: drawn, previous: previousIDs, ids: ids,
                                                    hidden: deck.hold.hidden)
            } else if selected == nil || !ids.contains(selected!) {
                // FI3-711 and INF-3155: an unread card first, else the card after the one that left, as on the Mac.
                let unread = Set(stack.filter { !hasSeen($0) }.map(\.id))
                selected = PhoneCardDeparture.comesUp(after: selected, previous: previousIDs, ids: ids, unread: unread.contains)
            }
            showRestored(ids)
            previousIDs = ids
            heldIDs = Set(session.openStack.map(\.id)).subtracting(ids)
            if !moving && swipedFrom == nil { bodies.keep(only: ids.isEmpty ? [] : keptCards); bodies.setAside(except: card) }
            sides = sides.filter { ids.contains($0.key) || $0.key == past?.id }; fieldPhotos = fieldPhotos.filter { ids.contains($0.key) || !$0.value.isEmpty }
            if let past, ids.contains(past.id) { self.past = nil }
            reconcileDeckStack()
        }
        // A card that arrives while the focus holds it stirs nothing here, and is kept among the held ones.
        .onChange(of: session.openStack.map(\.id)) { _, open in heldIDs = Set(open).subtracting(stack.map(\.id)) }
        .onChange(of: messageContext.restoring) { _, id in
            // A Tasks row, a record's Cards row or a Conversation tile points at its card, which a project focus then lets
            // through.
            if let id { session.pointAt(id) }
            showRestored(stack.map(\.id))
        }
        // INF-3830 piece 3: a card a panel brought forward from the captain's tap, or a header button's card.
        .onChange(of: messageContext.showOnHome, initial: true) { _, id in
            guard let id else { return }
            session.pointAt(id)
            guard stack.contains(where: { $0.id == id }) else { return }
            messageContext.showOnHome = nil
            if !deckWaits(toShow: id) { selected = id; past = nil }
        }
        // INF-3460: a card shown from the count's menu, or by the stack's own rule, leaves the row still: the card that
        // showed before sits beside it again, its body set aside with the rest.
        .onChange(of: selected) { _, _ in
            if !moving && swipedFrom == nil && !stack.isEmpty { bodies.keep(only: keptCards); bodies.setAside(except: card) }
        }
        // INF-5531 piece 2: each kept body's live reads follow its card, so one its author ended stops updating at once,
        // shown or loaded beside the shown one.
        .onChange(of: stack.map { CardWebHost.liveReads($0, part: .body) }) { _, _ in bodies.declare(stack) }
        // INF-3460: a revision draws a new body, so the row lets the old one go once it is still.
        .onChange(of: stack.map(PhoneCardBodies.key)) { _, _ in
            if !moving && swipedFrom == nil && !stack.isEmpty { bodies.keep(only: keptCards) }
            reconcileDeckStack()
        }
        .onChange(of: session.showCardID, initial: true) { _, id in
            guard let id else { return }
            // A notification's or the notice's tap and the first mate showing a card point at it.
            session.pointAt(id)
            if stack.contains(where: { $0.id == id }) { if !deckWaits(toShow: id) { selected = id; past = nil } }
            else { past = session.pastCards.first { $0.id == id } }
            session.showCardID = nil
        }
    }
    /// INF-3110, the captain's row: the shown card with the cards beside it in the stack, whose edges show at its sides.
    /// They are plain edges while the row is still, their bodies loading behind them (INF-3460), and real cards while it
    /// moves. A past card stands alone.
    /// INF-4541: the row is a ring, so at either end the far card's edge shows.
    private var rowCards: [PhoneCardRowSlot] {
        if let past { return [PhoneCardRowSlot(card: past, slot: 0)] }
        let at = rowIndex
        return PhoneCardRing.slots(around: at, count: stack.count, side: ringSide).map { slot, place in
            let card = stack[place]
            return PhoneCardRowSlot(card: card, slot: slot, built: slot == 0 || built.contains(card.id))
        }
    }

    /// The cards whose bodies stay loaded: the row's neighbours, or with Swipe to decide on the deck's own next cards
    /// (INF-11143), which are the cards a throw brings up, with the card held for Undo, which Undo brings back, and the
    /// card before the shown one, which the back chevron brings up.
    private var keptCards: [PhoneCard] {
        guard swipeToDecide && past == nil else { return rowCards.map(\.card) }
        var cards = deckSlots.map(\.card)
        let held = deck.heldEntry.flatMap { entry in stack.first { $0.id == entry.version.cardID } }
        let before = visibleStack.count > 1
            ? visibleStack[PhoneCardRing.index(visibleIndex - 1, count: visibleStack.count)] : nil
        for card in [held, before].compactMap({ $0 }) where !cards.contains(where: { $0.id == card.id }) { cards.append(card) }
        return cards
    }

    /// INF-11143: the deck's next cards keep their bodies loaded, and the rest are let go, once the deck rests.
    func keepDeckBodies() {
        guard !moving, !deck.holdsDeck, !stack.isEmpty else { return }
        bodies.keep(only: keptCards)
        bodies.setAside(except: card)
    }

    /// The cards beside the shown one are built as the row starts to move, so the one it brings in is the real card.
    private func buildBeside() {
        built = Set(PhoneCardRing.slots(around: index, count: stack.count, side: ringSide).map { stack[$0.place].id })
    }

    @ViewBuilder
    private func cardPane(for card: PhoneCard, shown: Bool, visible: Bool, replyLeaves: Bool, deckBridge: PhoneDeckBridge? = nil) -> some View {
        if let entry = card.panelEntryID, let panels {
            PhonePanelCardPane(entryID: entry, model: panels, shown: shown, visible: visible, row: row)
        } else {
            PhoneCardPane(card: card, session: session, bodies: card.isPast ? nil : bodies,
                // INF-5445 piece 2: each card's picks, the words in its field and its queued notes are the card's draft,
                // which the session shares with every other screen (docs/ios.md, "Unsent picks on the phone").
                fill: card.isPast ? card.value["answers"] : session.cardDrafts.fill(card.id),
                reply: Binding(get: { session.cardDrafts.words[card.id] ?? "" }, set: { session.cardDrafts.type(card.id, words: $0) }),
                notes: Binding(get: { session.cardDrafts.notes[card.id] ?? [] }, set: { session.cardDrafts.note(card.id, notes: $0) }),
                photos: Binding(get: { fieldPhotos[card.id] ?? [] }, set: { fieldPhotos[card.id] = $0 }),
                onSeen: { session.markSeen(card) },
                onRead: { newRead.insert(Self.newKey(card)) },
                onHide: { past = nil },
                onSent: { sent += 1 },
                shown: shown, visible: visible,
                replyLeaves: replyLeaves,
                row: row,
                onTask: { messageContext.openTask = $0 }, onDraft: { messageContext.draft = $0 },
                side: Binding(get: { sides[card.id] ?? PhoneCardSide() }, set: { sides[card.id] = $0 }),
                deckBridge: deckBridge)
        }
    }

    /// INF-9611: deck view when Swipe to decide is on: up to two peeking cards behind the shown card,
    /// bottom-anchored lean, bookmark, Reduce Motion darkening + side chip, and throw gesture.
    private var cardDeck: some View {
        let peekCount = min(max(visibleStack.count - 1, 0), 2)
        return ZStack(alignment: .top) {
            ForEach(deckSlots) { place in
                let c = place.card
                let leaves = !c.value["holdsPlace"].flag && visibleStack.count > 1
                // INF-11143: the card underneath is a built pane from the touch that starts a drag until the deck rests,
                // in the same branch as the shown card, so the pane drawn underneath is the view that comes up.
                if place.depth == 0 || (place.depth == 1 && deck.holdsDeck) {
                    let shown = place.depth == 0
                    cardPane(for: c, shown: shown, visible: shown && !moving && messageContext.cardsVisible,
                             replyLeaves: leaves, deckBridge: shown ? deckBridge : nil)
                        .modifier(PhoneCardDeckPlace(deck: deck, row: row, depth: place.depth, reduceMotion: reduceMotion,
                                                     rightToLeft: isRightToLeft))
                        .zIndex(shown ? 4 : 2)
                } else {
                    PhoneCardDeckEdge(row: row, deck: deck, depth: place.depth)
                        .background(alignment: .top) { if place.depth == 1 { loading(c) } }
                        .zIndex(Double(3 - place.depth))
                }
            }
        }
        .padding(.top, CGFloat(peekCount) * PhoneSwipeDecideMotion.peekPt)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .overlay { if reduceMotion { PhoneCardSwipeChip(deck: deck) } }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { row.width = $0 }
        .gesture(PhoneCardSwipe(allowed: { swipeAllowed }, touched: {
            if messageContext.cardFirst { messageContext.replyTucked = true }
        }, began: {
            deckSwipeBegan()
        }, moved: { deckSwiped($0) }, ended: { deckReleased($0, $1) }))
    }

    private var cardRow: some View {
        ZStack(alignment: .top) {
            ForEach(rowCards) { place in
                let card = place.card
                let shown = place.slot == 0
                if card.panelEntryID != nil && panels != nil {
                    cardPane(for: card, shown: shown, visible: shown && !moving && messageContext.cardsVisible,
                             replyLeaves: !card.value["holdsPlace"].flag && stack.count > 1)
                        .modifier(PhoneCardRowPlace(row: row, slot: place.slot))
                } else if !place.built {
                    PhoneCardRowEdge(row: row)
                        .background(alignment: .top) { loading(card) }
                        .modifier(PhoneCardRowPlace(row: row, slot: place.slot))
                } else {
                    cardPane(for: card, shown: shown, visible: shown && !moving && messageContext.cardsVisible,
                             replyLeaves: !card.value["holdsPlace"].flag && stack.count > 1)
                        .modifier(PhoneCardRowPlace(row: row, slot: place.slot))
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .overlay { PhoneCardRowHint(row: row) }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { row.width = $0 }
        // The neighbours' edges show in the room between the card and the screen's edge, never past it.
        .clipShape(PhoneCardRowClip(room: PhoneTheme.space4))
        .overlay(alignment: .topLeading) {
            if let probe = PhoneCardRowProbe.shared {
                PhoneCardRowProbeReading(probe: probe, beside: bodies.drawn(rowCards.filter { $0.slot != 0 }.map(\.card)), row: row)
            }
        }
        // A finger that touches the row while it glides takes it where the count already points.
        .gesture(PhoneCardSwipe(allowed: { swipeAllowed }, touched: {
            if messageContext.cardFirst { messageContext.replyTucked = true }
        }, began: {
            rebase(); began(); swipedFrom = card?.id; buildBeside(); row.settle(); row.grabbed = card?.id
            PhoneCardRowProbe.shared?.began(drawn: drawnBodies)
        }, moved: { swiped($0) }, ended: { released($0, $1) }))
    }

    /// INF-3460: the body of a card beside the shown one, loading behind its edge with its fact strip.
    @ViewBuilder private func loading(_ card: PhoneCard) -> some View {
        if !card.isPast && card.panelEntryID == nil {
            let page = bodies.body(card) { PhoneCardPane.bodyHost(card, session, session.cardDrafts.fill(card.id)) }
            PhoneCardRowLoading(page: page, strip: page.facts.flatMap { bodies.strip(card, facts: $0, session: session) }, row: row)
        }
    }

    private var rowIndex: Int {
        base.flatMap { id in stack.firstIndex { $0.id == id } } ?? index
    }

    private func began() { driver.stop(); moves += 1 }

    private var drawnBodies: Set<String> {
        let cards = rowCards.map(\.card)
        return Set(zip(cards, bodies.drawn(cards)).filter(\.1).map(\.0.id))
    }

    /// INF-3460: the row is built again around the card the count names, every card staying where it stands on the screen.
    private func rebase() {
        guard let from = base else { return }
        let steps = PhoneCardRing.steps(from: stack.firstIndex { $0.id == from } ?? index, to: index, count: stack.count,
                                        heading: baseHeading)
        var still = Transaction()
        still.disablesAnimations = true
        withTransaction(still) {
            base = nil
            // With two cards the one the glide left sits on the side it came from.
            if stack.count == 2 && steps != 0 { ringSide = -baseHeading }
            row.offset += CGFloat(steps) * (row.width + PhoneCardRowMotion.gap)
        }
    }

    /// INF-3460: the row glides to `aim` on the release spring from where it stands, at the finger's speed, frame by frame.
    private func glide(to aim: CGFloat, speed: CGFloat?) {
        let move = moves
        let glide = PhoneCardRowGlide(from: row.offset, to: aim, speed: speed ?? 0, lean: row.lean)
        driver.run { time in
            guard move == moves else { return false }
            let done = glide.done(at: time)
            var still = Transaction()
            still.disablesAnimations = true
            withTransaction(still) { row.offset = done ? aim : glide.place(at: time); row.lean = done ? 0 : glide.leaning(at: time) }
            if done { stopped(move) }
            return !done
        }
    }

    /// Typing a reply keeps the card where it is until the keyboard closes (the captain's pick); a past card stays put.
    private var swipeAllowed: Bool { past == nil && !stack.isEmpty && !messageContext.keyboardUp && !deck.inFlight }

    /// How far the row has moved with the finger: the first points decide the swipe and move nothing, and with no card
    /// that way the row gives a third of the finger's travel.
    private func travel(_ dx: CGFloat) -> CGFloat {
        let moved = dx > 0 ? max(0, dx - PhoneCardRowMotion.decide) : min(0, dx + PhoneCardRowMotion.decide)
        return (moved < 0 ? canPageNext : canPagePrevious) ? moved : moved * PhoneCardRowMotion.endGives
    }

    private func swiped(_ dx: CGFloat) {
        guard swipedFrom == card?.id, row.width > 0 else { return }
        let moved = travel(dx)
        // With two cards the other one moves to the side the finger brings it in from.
        if stack.count == 2, moved != 0 { ringSide = moved < 0 ? 1 : -1 }
        let progress = min(1, abs(moved) / (row.width * PhoneCardRowMotion.slideOn))
        if reduceMotion {
            row.dim = PhoneCardRowMotion.dim * progress
            row.heading = moved < 0 ? 1 : -1
            row.hint = (moved < 0 ? canPageNext : canPagePrevious) ? progress : progress * PhoneCardRowMotion.hintAtEnd
        } else {
            row.offset = moved
            row.lean = PhoneCardRowMotion.lean * Double(max(-PhoneCardRowMotion.leanReach,
                min(PhoneCardRowMotion.leanReach, moved / (row.width * PhoneCardRowMotion.slideOn))))
        }
    }

    /// A drag past the slide-on point, or a flick, slides to the next card and changes the count at once; anything less
    /// glides back. A swipe whose card left the stack meanwhile only glides back.
    private func released(_ dx: CGFloat, _ speed: CGFloat?) {
        defer { swipedFrom = nil }
        let moved = travel(dx)
        let toward = moved < 0 ? 1 : -1
        let room = toward > 0 ? canPageNext : canPagePrevious
        let far = abs(moved) >= row.width * PhoneCardRowMotion.slideOn
        let flick = speed.map { abs($0) >= PhoneCardRowMotion.flick && ($0 < 0) == (moved < 0) && moved != 0 } ?? false
        if swipedFrom == card?.id, speed != nil, room, row.width > 0, far || flick {
            turn(toward, speed: speed)
        } else if reduceMotion {
            withAnimation(PhoneCardRowMotion.fade) { row.dim = 0; row.hint = 0 } completion: { [moves] in stopped(moves) }
        } else {
            glide(to: 0, speed: speed)
        }
    }

    /// The row came to rest: it is built again around the shown card, which is read, and the cards beside it are plain
    /// edges again, their bodies kept loaded behind them, unless a finger moves it.
    private func stopped(_ move: Int) {
        guard move == moves else { return }
        driver.stop()
        rebase()
        moving = false
        row.grabbed = nil
        if swipedFrom == nil {
            built = []
            bodies.keep(only: rowCards.map(\.card))
            bodies.setAside(except: card)
            if let card { PhoneCardRowProbe.shared?.rested(on: card.id) }
        }
    }
    /// Changes the card the count names now, and moves the row there from where it stands: the rest of a swipe's slide at
    /// the finger's speed, a chevron's whole slide, or under Reduce Motion a fade into the new row.
    private func turn(_ delta: Int, speed: CGFloat? = nil) {
        // INF-4541: the turn goes round past either end, as the Mac's arrows do.
        guard past == nil, stack.count > 1 else { return }
        let next = PhoneCardRing.index(index + delta, count: stack.count)
        let heading = delta > 0 ? 1 : -1
        var still = Transaction()
        still.disablesAnimations = true
        // A turn while the row still glides takes it on from where it stands.
        rebase()
        began()
        if swipedFrom == nil { PhoneCardRowProbe.shared?.began(drawn: drawnBodies) }
        moving = true
        if stack.count == 2 { ringSide = heading }
        buildBeside()
        if reduceMotion {
            // The card it left sits on the side it came from.
            withTransaction(still) { selected = stack[next].id; if stack.count == 2 { ringSide = -heading }; row.settle(); row.fade = 0 }
            afterDrawn { withAnimation(PhoneCardRowMotion.fade) { row.fade = 1 } completion: { [moves] in stopped(moves) } }
            return
        }
        // INF-3460: the count moves on now and the row keeps every card where it is, so the glide starts in the very next
        // frame; the row is built again around the new card once it rests.
        withTransaction(still) { base = card?.id; baseHeading = heading; selected = stack[next].id }
        glide(to: -CGFloat(delta) * (row.width + PhoneCardRowMotion.gap), speed: speed)
    }

    /// Under Reduce Motion, runs the fade once the new row is drawn, so it never fades a row still being built. A move that
    /// started since then owns the row.
    private func afterDrawn(_ glide: @escaping @MainActor () -> Void) {
        let move = moves
        DispatchQueue.main.async { if move == moves { glide() } }
    }

    private var pager: some View {
        HStack(spacing: PhoneTheme.space2) {
            // INF-4541: each chevron carries the new-card dot while a new card lies that way before the stack's end.
            Button { page(-1) } label: {
                Label(PhoneMessages.uiCardStackPrevious(), systemImage: "chevron.left").labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                    .overlay(alignment: .topTrailing) {
                        if visibleStack.prefix(visibleIndex).contains(where: { !hasSeen($0) }) {
                            Circle().fill(PhoneTheme.accent).frame(width: 6, height: 6).accessibilityHidden(true)
                        }
                    }
            }
                .disabled(!canPagePrevious).accessibilityIdentifier("previous-card")
            Group {
                if let held = deck.heldEntry {
                    PhoneSwipeUndoCapsule(label: held.label, startedAt: deck.holdStartedAt ?? Date(),
                                          duration: PhoneSwipeDecideMotion.undoHoldSeconds,
                                          reduceMotion: reduceMotion, undo: undoHeld)
                } else if let words = deck.notSent {
                    // INF-11143: a held choice that was not sent says why, in the count's place, for the length of a hold.
                    Text(words).font(PhoneFont.mono).foregroundStyle(PhoneTheme.muted).lineLimit(1).minimumScaleFactor(0.8)
                        .frame(minHeight: 44).accessibilityIdentifier("swipe-not-sent")
                } else {
                    PhoneCardPagerButton(items: visibleStack.map { .init(id: $0.id, title: $0.title) }, label: pagerLabel) { id in
                        if swipeToDecide { releaseDeck() }
                        selected = id; past = nil
                    }
                }
            }
            .popover(isPresented: $deck.menuOpen, attachmentAnchor: .rect(.bounds), arrowEdge: .bottom) {
                if let menuCard = stack.first(where: { $0.id == deck.menuCardID }) {
                    PhoneSwipeMenuPopover(card: menuCard, rows: deck.menuRows, ready: deck.menuReady,
                                          pick: { pickDeckMenuRow($0, on: menuCard) },
                                          close: { dismissDeckMenu(glideBack: true) })
                        .presentationCompactAdaptation(.popover)
                }
            }
            Button { page(1) } label: {
                Label(PhoneMessages.uiCardStackNext(), systemImage: "chevron.right").labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                    .overlay(alignment: .topTrailing) {
                        if visibleStack.dropFirst(visibleIndex + 1).contains(where: { !hasSeen($0) }) {
                            Circle().fill(PhoneTheme.accent).frame(width: 6, height: 6).accessibilityHidden(true)
                        }
                    }
            }
                .disabled(!canPageNext).accessibilityIdentifier("next-card")
            // INF-1524, the captain's pick: on Home a new card is counted here rather than in a pill over the stage.
            // INF-4541: in the desktop's badge look, a press showing the first new card in the stack's order.
            if !unshown.isEmpty {
                Button { showNew() } label: {
                    let words = PhoneMessages.uiCardStackNew(count: fresh.count)
                    Text(words).textCase(.uppercase).font(PhoneFont.micro).fontWeight(.medium).tracking(PhoneFont.labelTracking)
                        .foregroundStyle(PhoneTheme.accent)
                        .padding(.horizontal, PhoneTheme.space2).padding(.vertical, 3)
                        .background(PhoneTheme.accentDim, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .frame(minHeight: 44).contentShape(Rectangle())
                        .accessibilityLabel(words)
                }.accessibilityIdentifier("card-new")
            }
        }
        .background {
            PhonePagerKeys(previous: canPagePrevious ? { page(-1) } : nil, next: canPageNext ? { page(1) } : nil,
                           fresh: unshown.isEmpty ? nil : { showNew() },
                           undo: deck.heldEntry != nil ? { undoHeld() } : nil)
                .frame(width: 0, height: 0)
        }
    }
    private var pagerLabel: String { past != nil ? PhoneMessages.phoneCardsPagerPast() : PhoneMessages.phoneCardsPagerPosition(position: String(visibleIndex + 1), total: String(visibleStack.count)) }
    private var fresh: [PhoneCard] {
        visibleStack.filter { $0.id != card?.id && !hasSeen($0) }
    }
    /// The new cards "N new" has not yet left or shown; the press shows only these. Once it has shown them all, the ones
    /// it passed before they drew at rest, each once more.
    private var unshown: [PhoneCard] {
        let first = fresh.filter { !newShown.contains(Self.newKey($0)) }
        guard first.isEmpty else { return first }
        return fresh.filter { !newRead.contains(Self.newKey($0)) && !newReturned.contains(Self.newKey($0)) }
    }
    /// A card's place in `newShown` is its update, so an update that comes later is new to "N new" again.
    private static func newKey(_ card: PhoneCard) -> String { card.id + "\u{1F}" + (card.currentUpdateID ?? card.offerID ?? "") }
    private var index: Int { stack.firstIndex { $0.id == (selected ?? stack.first?.id) } ?? 0 }
    /// INF-4541: the chevrons go round past either end, so only a lone card stops them.
    private var canPagePrevious: Bool { past == nil && visibleStack.count > 1 }
    private var canPageNext: Bool { past == nil && visibleStack.count > 1 }
    /// "N new": the first new card in the stack's order besides the shown one, so each later press shows the next. It
    /// passes over the cards earlier presses left or showed (`newShown`), whether or not those sightings reached the
    /// computer, and once each new card has been shown it goes away rather than going round again (INF-7399): a card
    /// whose sighting the computer did not take stayed new, so going round showed the same cards without end. A card it
    /// passed before its body drew at rest was never read, so it comes back to that card once (the captain's pick).
    private func showNew() {
        guard let next = unshown.first else { return }
        let still = Set(stack.filter { !hasSeen($0) }.map(Self.newKey))
        var passed = newShown.filter { still.contains($0) }
        if passed.contains(Self.newKey(next)) { newReturned.insert(Self.newKey(next)) }
        for key in [card.map(Self.newKey), Self.newKey(next)].compactMap({ $0 }) where !passed.contains(key) { passed.append(key) }
        newShown = passed
        newRead.formIntersection(still); newReturned.formIntersection(still)
        if !deckWaits(toShow: next.id) { selected = next.id; past = nil }
    }
    /// A card a Tasks row brought back shows once its return reaches the stack, whichever arrives first.
    private func showRestored(_ ids: [String]) {
        guard let id = messageContext.restoring, ids.contains(id) else { return }
        messageContext.restoring = nil
        if !deckWaits(toShow: id) { selected = id; past = nil }
    }
    /// The chevrons and Shift-Command-[ and ] slide the row one card, as a swipe does (the captain's pick).
    private func page(_ delta: Int) {
        if swipeToDecide {
            guard past == nil, visibleStack.count > 1 else { return }
            let next = PhoneCardRing.index(visibleIndex + delta, count: visibleStack.count)
            withAnimation(PhoneCardRowMotion.fade) {
                releaseDeck()
                selected = visibleStack[next].id
            }
            return
        }
        turn(delta)
    }
}

/// The count, in the stage's mono words and the app's text color, as SwiftUI's menu drew it, opening the menu of the
/// stack's cards on a tap. INF-2095 and INF-4536: the count is a UIKit button whose menu is set only when the stack's
/// cards change. SwiftUI's own menu kept the open UIKit menu in step with the views around it: an update of those views,
/// such as the one a just-arrived card's notice clearing brought, could rebuild the open menu with its content not run
/// again, and a rebuild inside a quick tap lost the pick and left the menu open. A change to the stack itself still
/// reaches the open menu.
private struct PhoneCardPagerButton: UIViewRepresentable {
    struct Item: Equatable { let id: String; let title: String }
    let items: [Item]
    let label: String
    /// The cards view's pick, which reads nothing the menu draws.
    let pick: (String) -> Void

    func makeUIView(context: Context) -> Button { Button() }

    func updateUIView(_ button: Button, context: Context) {
        button.pick = pick
        button.show(items, label: label)
    }

    /// At least 44 points each way, the size of a control a finger can press.
    func sizeThatFits(_ proposal: ProposedViewSize, uiView button: Button, context: Context) -> CGSize? {
        let fit = button.intrinsicContentSize
        return CGSize(width: max(44, fit.width), height: max(44, fit.height))
    }

    final class Button: UIButton {
        var pick: (String) -> Void = { _ in }
        private var items: [Item]?

        init() {
            super.init(frame: .zero)
            var look = UIButton.Configuration.plain()
            look.contentInsets = .zero
            look.baseForegroundColor = UIColor(PhoneTheme.text)
            look.titleLineBreakMode = .byClipping
            look.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { words in
                var words = words
                // PhoneFont.mono's face and size, scaled with Dynamic Type as its caption role is.
                let mono = UIFont(name: "JetBrainsMono-Regular", size: 12) ?? .monospacedSystemFont(ofSize: 12, weight: .regular)
                words.font = UIFontMetrics(forTextStyle: .caption1).scaledFont(for: mono)
                return words
            }
            configuration = look
            showsMenuAsPrimaryAction = true
            isPointerInteractionEnabled = true
            accessibilityIdentifier = "card-pager"
            registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (button: Button, _: UITraitCollection) in
                button.setNeedsUpdateConfiguration()
                button.invalidateIntrinsicContentSize()
            }
        }

        @available(*, unavailable) required init?(coder: NSCoder) { nil }

        func show(_ items: [Item], label: String) {
            if configuration?.title != label {
                configuration?.title = label
                invalidateIntrinsicContentSize()
            }
            guard items != self.items else { return }
            self.items = items
            PhoneMenuTapProbe.shared?.menuBuilt()
            menu = UIMenu(children: items.map { item in
                UIAction(title: item.title) { [weak self] _ in
                    PhoneMenuTapProbe.shared?.picked()
                    self?.pick(item.id)
                }
            })
        }
    }
}

/// INF-1753: Shift-Command-[ and Shift-Command-] page the stage, as `cards.previous` and `cards.next` do on the Mac,
/// and like them never repeat while held. A page turn builds the next card's web view, which on a busy iPad held the
/// main thread past UIKit's key repeat delay, so a SwiftUI shortcut turned a second page before the key-up arrived.
/// The chords are UIKit key commands that never repeat (iOS 26 and later), kept on the window's root view controller
/// beside SwiftUI's own shortcuts while the pager is in the window.
struct PhonePagerKeys: UIViewRepresentable {
    let previous: (() -> Void)?
    let next: (() -> Void)?
    /// INF-4541: Option-Shift-Command-] shows the next new card, as the Mac's `cards.next-new` does.
    var fresh: (() -> Void)? = nil
    /// INF-9611: Command-Z presses Undo while a thrown choice is held.
    var undo: (() -> Void)? = nil

    func makeUIView(context: Context) -> Anchor { Anchor() }
    func updateUIView(_ anchor: Anchor, context: Context) {
        anchor.previousPage = previous
        anchor.nextPage = next
        anchor.freshPage = fresh
        anchor.setUndo(undo)
    }

    final class Anchor: UIView {
        fileprivate static weak var shown: Anchor?
        var previousPage: (() -> Void)?
        var nextPage: (() -> Void)?
        var freshPage: (() -> Void)?
        private var undoAction: (() -> Void)?
        private weak var owner: UIViewController?
        private var undoRegistered = false
        /// The new-card chord's `propertyList`, beside -1 and 1 for the chevrons.
        static let freshDelta = 2
        static let undoDelta = 3
        private let commands = [
            ("[", PhoneMessages.uiCardStackPrevious(), -1, UIKeyModifierFlags([.command, .shift])),
            ("]", PhoneMessages.uiCardStackNext(), 1, UIKeyModifierFlags([.command, .shift])),
            ("]", PhoneMessages.uiCardStackShowNew(), freshDelta, UIKeyModifierFlags([.command, .shift, .alternate])),
        ].map { input, title, delta, flags in
            let command = UIKeyCommand(title: title, action: #selector(UIApplication.infinitaryPageCard(_:)), input: input,
                                       modifierFlags: flags, propertyList: delta)
            if #available(iOS 26, *) { command.repeatBehavior = .nonRepeatable }
            return command
        }
        private let undoCommand: UIKeyCommand = {
            let command = UIKeyCommand(title: PhoneMessages.phoneCardsSwipeUndo(), action: #selector(UIApplication.infinitaryPageCard(_:)),
                                       input: "z", modifierFlags: [.command], propertyList: undoDelta)
            if #available(iOS 26, *) { command.repeatBehavior = .nonRepeatable }
            return command
        }()
        func setUndo(_ action: (() -> Void)?) {
            undoAction = action
            let want = action != nil
            guard want != undoRegistered, let owner else { return }
            if want { owner.addKeyCommand(undoCommand) } else { owner.removeKeyCommand(undoCommand) }
            undoRegistered = want
        }
        override func didMoveToWindow() {
            super.didMoveToWindow()
            if let owner {
                commands.forEach(owner.removeKeyCommand)
                if undoRegistered { owner.removeKeyCommand(undoCommand); undoRegistered = false }
            }
            owner = window?.rootViewController
            if let owner {
                commands.forEach(owner.addKeyCommand)
                if undoAction != nil { owner.addKeyCommand(undoCommand); undoRegistered = true }
            }
            if window != nil { Self.shown = self } else if Self.shown === self { Self.shown = nil }
        }
        fileprivate func press(_ command: UIKeyCommand) {
            // A sheet keeps the pager's chords from the stage behind it.
            guard owner?.presentedViewController == nil, let delta = command.propertyList as? Int else { return }
            if delta == Self.undoDelta { undoAction?(); return }
            (delta == Self.freshDelta ? freshPage : delta < 0 ? previousPage : nextPage)?()
        }
    }
}

extension UIApplication {
    /// The pager's chords sit on the root view controller, so their action travels up the responder chain from wherever
    /// focus is; the application ends every such chain.
    @objc fileprivate func infinitaryPageCard(_ command: UIKeyCommand) { PhonePagerKeys.Anchor.shown?.press(command) }
}

/// What a card's pane keeps across a revision that builds it again (INF-2565): the side it shows, how much of its thread
/// the captain has read, and the offer the face last showed, so the back marks a revision that came while it showed.
/// A Keep that could not finish raises its card again with new passes, which builds the pane again, so the words saying
/// why are kept here too, until the card's next action.
struct PhoneCardSide: Equatable {
    var turned = false
    var readCount: Int?
    var faceOffer: String?
    var refused: String?
}

struct PhoneCardPane: View {
    let card: PhoneCard
    let session: ReadOnlySession
    /// INF-3460: the row's kept bodies; none for a past card, which stands alone.
    let bodies: PhoneCardBodies?
    @Binding var reply: String
    /// INF-3296's phone piece: the notes waiting for this card's reply.
    @Binding var notes: [PhoneJSON]
    @Binding var photos: [PhonePhoto]
    let onSeen: () -> Void
    /// The card drew while shown at rest, in reach or not, which is what "N new" counts as read (`newRead`).
    let onRead: () -> Void
    let onHide: () -> Void
    let onSent: () -> Void
    /// INF-3110: the card the row shows; a card beside it is drawn ahead and takes no touches, keys or focus.
    let shown: Bool
    /// The card is shown, settled and on screen: a card drawn behind another tab or sliding past is not yet read.
    let visible: Bool
    let replyLeaves: Bool
    let row: PhoneCardRow
    let onTask: (String) -> Void
    let onDraft: (String) -> Void
    @State var surfaceHeight: CGFloat = 0
    /// INF-4239 piece 4: what is typed into an ask's masked fields, by field; emptied once kept or the card goes.
    @State var secretValues: [String: String] = [:]
    @FocusState var secretFocus: String?
    /// A bring card's ticks, by its Bring button's pass, and the row under the keyboard's ring (`PhoneCardBring.swift`).
    @State var bringTicked: [String: Set<String>] = [:]
    @State var bringRing: String?
    @State var contentHeight: CGFloat = 0
    /// The body runs on below the choices, so a hairline separates them, as on the Mac.
    @State var runsOn = false
    /// The height the stage offers the card, and its head's and choices' own heights.
    @State var paneHeight: CGFloat = 0
    @State var barHeight: CGFloat = 0
    /// The face's foot as the face draws it; while the back shows or turns, the foot's face-only parts are blanks.
    @State var footHeight: CGFloat = 0
    @State var footMeasured: CGFloat = 0
    @State var host: CardWebHost
    /// INF-1524: a settle card's fact strip, drawn read-only beside its choices once the body has split it off.
    @State var factsHost: CardWebHost?
    @State var problem: String?
    /// INF-1919, the captain's pick: the thread lives on the card's back, and the card turns over to show it.
    /// INF-2565: the side, the read count and the face's offer are the stage's, so a revision never turns the card.
    @Binding var side: PhoneCardSide
    /// INF-9611: bridges this pane with the deck controller when Swipe to decide is on.
    var deckBridge: PhoneDeckBridge? = nil
    var turned: Bool {
        get { side.turned }
        nonmutating set { side.turned = newValue }
    }
    /// Where the turn stands: the back is drawn only while it shows or turns, and the face's own field and choices give
    /// way while the back shows, so one control of each kind is on the card for a tap or for accessibility to find.
    @State var flipped = false
    @State var backMounted = false
    /// The side whose field takes the focus once a turn draws it.
    @State var pendingFocus: CardSide?
    /// How many of the thread's messages the captain has seen on the back; nil until the thread is first read.
    var readCount: Int? {
        get { side.readCount }
        nonmutating set { side.readCount = newValue }
    }
    @State var backHeadHeight: CGFloat = 0
    @State var threadHeight: CGFloat = 0
    @State var backFootHeight: CGFloat = 0
    @State var backHeight: CGFloat = 0
    /// The "You asked" line is open; held here because a taller head moves into or out of the scroller.
    @State var askedOpen = false
    @State var retry = 0
    /// INF-1524: the choice pressed and still on its way, which shows its pending mark.
    @State var pending: String?
    @State var photoSelection: [NSItemProvider] = []
    @State var libraryOpen = false
    @State var cameraOpen = false
    /// INF-3296's phone piece: Point at is on, so a tap on a part of the body picks it.
    @State var pointAt = false
    /// The part or words being noted, which the note editor under it shows (INF-3746, the captain's direction B).
    @State var pick: PhoneNotePick?
    /// The note editor's comment holds the focus, which counts as the card's own text box (INF-3468).
    @FocusState var noteFocus: Bool
    /// The note editor's height, and where it sits in the pane while it takes the pinned foot of a card on an iPhone on
    /// its side.
    @State var noteEditorHeight: CGFloat = 0
    @State var noteFootFrame: CGRect?
    /// Counts the moments the card's scroller brings the open note editor back into view: it opening or growing, its
    /// comment taking the focus, and the keyboard shortening the scroller.
    @State var noteGrew = 0
    /// A queued note whose Edit could not show its part, and why.
    @State var noteFailures: [String: String] = [:]
    /// Where a note revealed from the thread sits in the body, which the card's scroller brings into view.
    @State var revealedNote: (top: CGFloat, height: CGFloat, seq: Int)?
    @Environment(\.scenePhase) var phase
    @Environment(PhoneMessageContext.self) var messageContext
    @Environment(PhoneSecrets.self) var secrets: PhoneSecrets?
    @Environment(\.openURL) var openURL
    @Environment(\.accessibilityReduceMotion) var reduceMotion
    @Environment(\.verticalSizeClass) var verticalSize
    /// The field has the focus on this side; a turn carries it to the field on the other.
    @FocusState var replyFocus: CardSide?
    /// INF-2568: where the face's field sits in the pane, read in the pane's own space before the lift moves it.
    @State var faceReplyFrame: CGRect?
    /// Counts the moments the face's scroller follows its focused field's caret: the field taking the focus or growing,
    /// and the keyboard shortening the scroller.
    @State var replyGrew = 0
    /// INF-3468: where the face's field sits in the card's scrolled content, its height, and the room the scroller shows,
    /// which say where the field comes to rest while it types in a card whose whole frame scrolls.
    @State var replyInContent: CGRect?
    @State var replyHeight: CGFloat = 0
    @State var scrollRoom: CGFloat = 0
    @State var scrollFrame: CGFloat = 0
    /// A scroll that began on the card while the keyboard was up is still moving: dragged, settling, or following the caret.
    @State var bouncesUntilRest = false
    /// Whether this pane is the shown card at rest, as its body's drawing reads it (`markSeen`).
    @State var atRest = PhoneCardAtRest()

    enum CardSide { case face, back }

    init(card: PhoneCard, session: ReadOnlySession, bodies: PhoneCardBodies?, fill: PhoneJSON, reply: Binding<String>, notes: Binding<[PhoneJSON]>,
         photos: Binding<[PhonePhoto]>, onSeen: @escaping () -> Void, onRead: @escaping () -> Void, onHide: @escaping () -> Void, onSent: @escaping () -> Void, shown: Bool, visible: Bool, replyLeaves: Bool,
         row: PhoneCardRow, onTask: @escaping (String) -> Void, onDraft: @escaping (String) -> Void,
         side: Binding<PhoneCardSide>, deckBridge: PhoneDeckBridge? = nil) {
        self.card = card; self.session = session; _reply = reply; _notes = notes; _photos = photos
        self.onSeen = onSeen; self.onRead = onRead; self.onHide = onHide; self.onSent = onSent
        self.shown = shown; self.visible = visible; self.replyLeaves = replyLeaves
        self.row = row; self.onTask = onTask; self.onDraft = onDraft
        self.bodies = bodies
        self.deckBridge = deckBridge
        // INF-3460: a card the row kept loaded beside the shown one arrives with its body already drawn.
        _host = State(initialValue: bodies?.body(card) { Self.bodyHost(card, session, fill) } ?? Self.bodyHost(card, session, fill))
        _side = side
        // A pane built again while its back shows starts on the back, with no turn.
        let showsBack = side.wrappedValue.turned && Self.hasBack(card, Self.messages(card, session))
        _flipped = State(initialValue: showsBack); _backMounted = State(initialValue: showsBack)
    }
    static func bodyHost(_ card: PhoneCard, _ session: ReadOnlySession, _ fill: PhoneJSON,
                                 heightLag: TimeInterval = 0) -> CardWebHost {
        // The body links the key of every task the phone holds, the card's own task's included, as the Mac's does,
        // so a card never links some keys and leaves others as text.
        let keys = (session.board?.tasks ?? []).map(\.key)
        let host = CardWebHost(card: card, session: session, fill: fill, keys: keys, heightLag: heightLag)
        // INF-5445 piece 2: every body, the ones loaded beside the shown card included, reads its answers into the card's
        // draft and takes another screen's picks while it is open.
        if !card.isPast {
            host.onReading = { session.cardDrafts.read(card.id, answers: $0["answers"]) }
            host.detachDraft = session.cardDrafts.attach(card.id) { [weak host] in host?.fill($0) ?? false }
        }
        return host
    }
    /// A card has a back once its thread has a message. A live ask to keep a secret has one from the start: its face
    /// holds no plain field beside the masked ones, so Chat turns it to the back's field, as Chat opens the Mac's thread.
    static func hasBack(_ card: PhoneCard, _ messages: [PhoneJSON]) -> Bool {
        !messages.isEmpty || (card.takesReplies && !card.isPast && PhoneSecretAsk.of(card) != nil)
    }
    static func messages(_ card: PhoneCard, _ session: ReadOnlySession) -> [PhoneJSON] {
        if card.isPast { return card.value["messages"].list }
        let thread = session.threads[card.id]?["messages"].list ?? []
        // INF-3071: a card its author ended carries the computer's app line, as on the Mac, among the
        // messages by when it ended, so a line written after it, naming the work a reply started, reads under it.
        guard let line = card.value["ended"]["line"].text else { return thread }
        let at = card.value["ended"]["at"]
        let split = thread.firstIndex { ($0["at"].numeric ?? 0) > (at.numeric ?? .infinity) } ?? thread.count
        return Array(thread[..<split]) + [.object(["who": .string("host"), "text": .string(line), "at": at])]
            + Array(thread[split...])
    }
    var messages: [PhoneJSON] { Self.messages(card, session) }
    /// What the face draws; a revision that changes it gives the card a new offer.
    var offer: String { card.offerID ?? card.body }
    /// INF-2565, the captain: "at most we should show an indicator near the "< card" button to show there's an update".
    var updatedBehind: Bool { showsBack && side.faceOffer != nil && side.faceOffer != offer }
    var reachable: Bool { session.contact == "in-reach" }
    var replyWords: String { reply.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// INF-5448's plan, the captain's Approve and build ("Dim in place and take no press until you stop typing"): the reply
    /// types while its field has the keyboard and holds words or a photo. The choices and a note's Done or Got it then draw
    /// quiet in place, and a tap on one only puts the keyboard down, so a tap meant for send never decides the card.
    var replyTyping: Bool {
        replyFocus != nil && messageContext.keyboardUp && (!replyWords.isEmpty || !photos.isEmpty)
    }
    /// A choice's tap while the reply types: the keyboard goes down, the choices light, and nothing is sent or chosen.
    func endsTypingInstead() -> Bool {
        guard replyTyping else { return false }
        replyFocus = nil; dismissPhoneKeyboard()
        return true
    }
    var canSendReply: Bool { !host.changing && session.canChange && host.drawn && replyFits }
    /// The words, photos or notes alone, which the send checks again once its change has begun and the card counts as changing.
    var replyFits: Bool {
        reply.utf16.count <= PhoneLimits.reply && (!replyWords.isEmpty || !photos.isEmpty || !notes.isEmpty)
    }
    var takesReply: Bool { card.takesReplies && !card.isPast }
    /// INF-5608 piece 2: whether the card's buttons carry the field's photos and notes, or wait; a past card sends none.
    var carry: PhoneChoiceCarry {
        card.isPast ? .nothing : .reading(photos: photos.count, notes: notes.count, homeTakes: session.homeTakesChoiceAttachments)
    }
    /// INF-3296's phone piece: the card's reply takes notes on its body, by the home's own say.
    var takesNotes: Bool { takesReply && session.cardNotes && host.failure == nil }
    /// The task the card is about, which leads its head as its door to the task's record.
    /// A first mate card is its own (INF-2714) and leads with no task's key.
    var task: PhoneCardTask? { PhoneCardTask.taskID(card).flatMap(session.cardTask) }
    var working: Bool { card.working(firstmateBusy: session.firstmateBusy, taskActivity: task?.activity) }
    var asking: Bool { !card.isPast && (host.reading["of"].numeric ?? 0) > 0 }
    /// A closing choice waits until every required question has an answer (the captain's Q2 A on the Mac).
    var unanswered: Bool { asking && (host.reading["answered"].numeric ?? 0) < (host.reading["of"].numeric ?? 0) }

    /// INF-2553, the captain's pick: an iPhone on its side has no room for the notice pill, so the words about a change
    /// taken back on this card stay on its own line until its next change, as a refused change's did before.
    var line: String? { problem ?? side.refused ?? (phoneOnItsSide(verticalSize) ? session.takenBack[card.id] : nil) }

    var hasFoot: Bool {
        !card.actions.isEmpty || line != nil || takesReply || factsHost != nil || !messages.isEmpty
    }
    var hasBack: Bool { Self.hasBack(card, messages) }
    var showsBack: Bool { turned && hasBack }
    /// The author's messages that came while the card showed its face.
    var unread: Int {
        guard !showsBack, let readCount else { return 0 }
        return messages.dropFirst(readCount).filter { $0["who"].text != "captain" }.count
    }
    /// The captain's share (INF-6269): the choices stay at the card's foot only while the top bar and they take at most a
    /// quarter of the room the stage offers, so the body keeps three quarters; otherwise they come after the body. Half,
    /// INF-6136's share, pinned most long cards on an upright iPhone once the head shrank to its one-line bar. One share
    /// covers every device and orientation because it reads the stage's own room, never which device this is.
    static let pinShare: CGFloat = 0.25
    @State var pinsFrame = true
    /// The stage, bar and foot heights at which the frame changed its shape.
    @State var shapedAt: Set<[CGFloat]> = []

    /// Moving the choices can change what they measure, and while a rotation animates both places are drawn at once, so
    /// the frame changes its shape at most once for each stage, bar and foot height and never animates the move, or the
    /// two could trade places on every frame and never rest; a new real measurement, such as a taller foot, shapes it again.
    /// INF-1524: the reply field (and INF-6136 a secret ask's) sits in the pinned foot; moving the foot makes a new field,
    /// so the keyboard its focus raises, which shortens the stage, never reshapes the frame; the shape settles once it closes.
    func shapeFrame() {
        guard paneHeight > 0, replyFocus == nil, secretFocus == nil, pick == nil else { return }
        let pins = barHeight + footHeight <= paneHeight * Self.pinShare
        let measured = [paneHeight, barHeight, footHeight].map { $0.rounded() }
        guard pins != pinsFrame, !shapedAt.contains(measured) else { return }
        shapedAt.insert(measured)
        var moved = Transaction()
        moved.disablesAnimations = true
        withTransaction(moved) { pinsFrame = pins }
    }

    /// INF-6136: the bar stays on an upright phone or with the choices at the foot; else the whole card scrolls (docs/ios.md).
    var barStays: Bool { pinsFrame || !phoneOnItsSide(verticalSize) }

    /// The face's height from its parts: the bar when it stays, the scroller at its content's height up to the room the
    /// stage leaves it, and the foot when pinned. The plain edges beside the shown card take this, not `surfaceHeight`:
    /// once the choices move into the scroller, the face reports its height at the scroller's old content height, and
    /// SwiftUI drops its next report, at the height it then draws at, as a second update in the same frame; each part's
    /// own reading still arrives.
    var faceHeight: CGFloat {
        let bar = barStays ? barHeight : 0
        let foot = hasFoot && pinsFrame ? footHeight : 0
        let room = max(0, paneHeight - bar - foot)
        return bar + foot + (contentHeight > 0 ? min(contentHeight, room) : room)
    }

    /// The height the edges beside this card take while it is the shown card, the back's while it shows; nil beside it.
    var edgeHeight: CGFloat? { shown ? (showsBack ? backHeight : faceHeight) : nil }

    var measuredBar: some View {
        bar.fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { barHeight = $0 }
    }

    /// INF-6136: only the face's measure reaches the frame's shape; the blanks drawn while the back shows or turns never do.
    var measuredFoot: some View {
        foot.fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                footMeasured = height
                if !backMounted { footHeight = height }
            }
    }

    var body: some View {
        ZStack(alignment: .top) {
            front.modifier(PhoneCardTurn(angle: turnAngle, back: false))
            if backMounted && hasBack { back.modifier(PhoneCardTurn(angle: turnAngle, back: true)) }
        }
        // INF-3106 direction B: a pull down that starts anywhere on the card, its head included, puts the keyboard away.
        .simultaneousGesture(DragGesture(minimumDistance: 16).onEnded { value in
            if messageContext.keyboardUp && value.translation.height > 30
                && value.translation.height > abs(value.translation.width) { dismissPhoneKeyboard() }
        })
        // INF-3110: every card in the row leans about its own foot; INF-3460: the one the finger took leans furthest.
        .modifier(PhoneCardRowLean(row: row, card: card.id))
        .coordinateSpace(.named(Self.paneSpace))
        .offset(y: -lift)
        // INF-2568: the pane is the room the stage offers, never the card's own height, so a card taller than the room the
        // keyboard leaves stays inside it rather than pushing the pager and the message box down behind the keyboard.
        .frame(minHeight: 0, maxHeight: .infinity, alignment: .top)
        .clipShape(PhonePaneClip(clips: (showsBack ? backHeight : surfaceHeight) > paneHeight + 0.5))
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { paneHeight = $0 }
        .onChange(of: [paneHeight, barHeight, footHeight]) { shapeFrame() }
        .onChange(of: backMounted) { _, mounted in if !mounted { footHeight = footMeasured } }
        .onChange(of: replyFocus == nil) { _, unfocused in if unfocused { shapeFrame() } }
        .onChange(of: secretFocus == nil) { _, unfocused in if unfocused { shapeFrame() } }
        .onChange(of: pick == nil) { _, closed in if closed { shapeFrame() } }
        // Only the shown card speaks for the reply's focus; one that slides aside lets its field go.
        // INF-3427: a text box in the body that holds the keyboard counts as the card's own field here too.
        // INF-3746: the note editor's comment counts too, so the pager and the message box step aside for it.
        .onChange(of: shown && (replyFocus != nil || noteFocus || host.typing), initial: shown) { was, focused in
            if shown || was { messageContext.replyFocused = focused }
        }
        // Another screen's words wait while this card's field is typed in, so they never move the caret.
        .onChange(of: replyFocus != nil) { _, typing in if !card.isPast { session.cardDrafts.typing(card.id, typing) } }
        .onChange(of: shown) { _, shown in connectHost(); if !shown { replyFocus = nil; pointAt = false; pick = nil } }
        .onDisappear {
            atRest.visible = false
            if shown && (replyFocus != nil || noteFocus || host.typing) { messageContext.replyFocused = false }
            if replyFocus != nil && !card.isPast { session.cardDrafts.typing(card.id, false) }
        }
        // INF-3460: a body the row kept loaded beside the shown card has drawn already, so a card opened from the count's
        // menu shows drawn and its first drawing never comes to mark it read.
        .onAppear { connectHost(); readThread(); if let facts = host.facts { showFacts(facts) }; markSeen() }
        .onChange(of: host.facts) { _, facts in if let facts { showFacts(facts) } }
        .onChange(of: session.contact) { _, contact in if contact == "in-reach" { readThread(); markSeen() } }
        .onChange(of: phase) { _, phase in if phase == .active { markSeen() } }
        .onChange(of: visible) { _, visible in connectHost(); if visible { markSeen() } }
        // The card's sound stops when the card leaves the front: another card shows, it is answered, or it goes.
        .onChange(of: shown) { _, shown in if !shown { CardSound.shared.stop(card: card.id) } }
        .onChange(of: card.isPast) { _, past in if past { CardSound.shared.stop(card: card.id) } }
        .onDisappear { CardSound.shared.stop(card: card.id) }
        // A same-offer answer keeps the drawn body and local drafts, but reports its new released identity.
        .onChange(of: card.currentUpdateID) { _, _ in connectHost(); markSeen() }
        // INF-1919: a reply that lands while the face shows lights the latest line and never turns the card.
        .onChange(of: card.isPast || session.threads[card.id] != nil, initial: true) { _, read in
            if read && readCount == nil { readCount = messages.count }
        }
        .onChange(of: messages.count) { _, count in if showsBack { readCount = count } }
        .onChange(of: showsBack) { _, back in
            if back { readCount = messages.count; side.faceOffer = offer }
            turn(to: back)
        }
        // INF-3107: a picture or diagram opens full screen, where it can be read at its own size; a recording keeps its sheet.
        // INF-3887: a proof log opens in its reader, a sheet as a recording's is.
        .sheet(isPresented: Binding(get: { ["demo", "log"].contains(host.presentation?["type"].text ?? "") },
                                    set: { if !$0 { host.presentation = nil } })) {
            if let presentation = host.presentation {
                if presentation["type"].text == "log" { CardLogView(presentation: presentation, session: session) }
                else { CardMediaView(presentation: presentation, session: session) }
            }
        }
        .fullScreenCover(isPresented: Binding(get: { host.presentation.map { !["demo", "log"].contains($0["type"].text ?? "") } ?? false },
                                              set: { if !$0 { host.presentation = nil } })) {
            if let presentation = host.presentation { CardMediaView(presentation: presentation, session: session) }
        }
        // INF-3881: a part that opens live, such as the map, opens in a cover of its own, which hands its place back on Done.
        .fullScreenCover(isPresented: Binding(get: { host.expansion != nil }, set: { if !$0 { host.expansion = nil } })) {
            if let request = host.expansion { CardDiagramCover(host: host, request: request, session: session) }
        }
        .photoLibrary(isPresented: $libraryOpen,
                      maxSelectionCount: PhonePictureBudget.selectionLimit(held: photos.map(\.data.count), sets: session.homeTakesPictureSets)) {
            photoSelection = $0
        }
        .task(id: photoSelection) { await loadPhotos() }
        .fullScreenCover(isPresented: $cameraOpen) {
            PhoneCamera { image in
                do {
                    let photo = try PhonePhoto(bytes: image.jpegData(compressionQuality: 0.95) ?? Data())
                    let sets = session.homeTakesPictureSets
                    guard PhonePictureBudget.takes(photo.data.count, held: photos.map(\.data.count), sets: sets) else {
                        problem = phonePicturesBudgetWords(sets: sets, failed: PhoneMessages.phoneCardsPhotoNotAdded())
                        return
                    }
                    photos.append(photo)
                } catch { problem = error.localizedDescription }
            }.ignoresSafeArea()
        }
    }

    var turnAngle: Double { flipped ? 180 : 0 }

    static let paneSpace = "card-pane"
    /// INF-3468: the face's field with the margin under it, and the foot of the card's scrolled content.
    static let replyRest = "card-reply-rest"
    static let contentEnd = "card-content-end"
    static let noteReveal = "card-note-reveal"
    /// INF-3746: the part an open note points at, and the note editor with the margin under it.
    static let notePart = "card-note-part"
    static let noteRest = "card-note-rest"
    static let contentSpace = "card-content"
    /// INF-3468, the captain's pick: a typing reply comes to rest with the card's choices showing under it where the
    /// field, the choices and the card's foot fit in the room; otherwise with the margin under it.
    var typingOverflows: Bool {
        ((replyFocus == .face && !pinsFrame) || (messageContext.keyboardUp && messageContext.replyFocused))
            && contentHeight > scrollFrame + 0.5
            && scrollFrame > 0
    }

    var restsWithChoices: Bool {
        guard let field = replyInContent, scrollRoom > 0 else { return false }
        let end = contentHeight - (typingOverflows ? PhoneTyping.margin : 0)
        return end - field.minY <= scrollRoom && end - field.maxY >= PhoneTyping.margin
    }

    /// INF-2568: how far the face rises in its pane while its pinned reply types and the card stands taller than the room
    /// the keyboard leaves. It rises as far as shows the card's foot, the choices under the field, but never so far that
    /// the field's top leaves the pane, and always far enough that the field's foot, where the caret types, stays in it.
    /// The head the rise hides comes back as the keyboard closes.
    /// INF-3746: the note editor in the foot of a card on an iPhone on its side rises the same way while its comment types.
    var lift: CGFloat {
        let typing = replyFocus == .face ? faceReplyFrame : noteFocus && pick != nil && noteInFoot ? noteFootFrame : nil
        guard pinsFrame, paneHeight > 0, let field = typing else { return 0 }
        let overflow = surfaceHeight - paneHeight
        guard overflow > 0 else { return 0 }
        // INF-3468: where the choices do not show, the field keeps the margin above the card's foot.
        return min(max(min(overflow, field.minY), field.maxY + PhoneTyping.margin - paneHeight, 0), overflow)
    }

    func followCaret() { if replyFocus == .face { replyGrew += 1 } }

    /// INF-3746, the captain: "pay attention to keeping the focused text input in viewport not scrolled away".
    func followNote() { if pick != nil && shown { noteGrew += 1 } }

    /// The captain's direction B falls back to the card's foot on an iPhone on its side, where the keyboard leaves no
    /// room for a panel under the part.
    var noteInFoot: Bool { phoneOnItsSide(verticalSize) }

    /// The one note editor, under the part or in the foot, with the place the card's scroller keeps in view.
    var noteEditor: some View {
        PhoneNoteEditor(pick: $pick, focused: $noteFocus, compact: noteInFoot, onQueue: queueNote)
            .background(alignment: .top) {
                Color.clear.frame(height: noteEditorHeight + PhoneTyping.margin).allowsHitTesting(false).id(Self.noteRest)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in noteEditorHeight = height; followNote() }
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.paneSpace)) } action: { frame in
                if pinsFrame { noteFootFrame = frame }
            }
    }

    /// A card's scroller closes the keyboard as a person starts to scroll it, never as the scroller follows the caret.
    func scrolled(_ phase: ScrollPhase) {
        // INF-7482: the pane re-runs its whole body when this changes, 3 to 8 ms at every scroll start and stop, so it
        // is written only when the bounce it holds changes.
        let bounces = Self.bouncesUntilRest(after: phase, keyboardUp: messageContext.keyboardUp, bouncing: bouncesUntilRest)
        if bounces != bouncesUntilRest { bouncesUntilRest = bounces }
        // INF-2568, the captain: "scrolling a card should dismiss the keyboard if keyboard is up".
        if phase == .interacting && messageContext.keyboardUp { dismissPhoneKeyboard() }
    }

    /// INF-2737: a scroller only starts a drag when its content overflows or it bounces, so while the keyboard is up a
    /// card or thread that fits whole above it bounces too, and a flick on it starts the scroll that closes the keyboard.
    /// It bounces on until that scroll settles, after the keyboard has gone; with the keyboard down, one that fits holds still.
    var bounce: ScrollBounceBehavior { messageContext.keyboardUp || bouncesUntilRest ? .always : .basedOnSize }

    /// A scroll holds the bounce from a phase change while the keyboard is up until it comes to rest; one that starts
    /// with the keyboard down holds nothing, so its starts and stops leave the card as it was.
    static func bouncesUntilRest(after phase: ScrollPhase, keyboardUp: Bool, bouncing: Bool) -> Bool {
        phase != .idle && (keyboardUp || bouncing)
    }

    /// The latest line and Card turn the card over, carrying a typing captain's focus to the other side's field; a send
    /// turns it too, but drops the keyboard, as it did before, so the whole card shows above where the keyboard was.
    func turnOver(back: Bool) {
        if replyFocus != nil { pendingFocus = back ? .back : .face; replyFocus = pendingFocus }
        turned = back
    }

    /// Chat on a secret ask's face: the card turns to its back with the caret in the back's field.
    func chatOnBack() {
        pendingFocus = .back
        turned = true
    }

    /// The back is drawn at the face's angle first, then turns in; turned away, it leaves once the turn ends.
    func turn(to back: Bool) {
        if reduceMotion {
            flipped = back; backMounted = back
        } else if back {
            backMounted = true
            DispatchQueue.main.async { withAnimation(PhoneTheme.surfaceMove) { flipped = showsBack } }
        } else {
            withAnimation(PhoneTheme.surfaceMove) { flipped = false } completion: { if !showsBack { backMounted = false } }
        }
    }

    /// The card's face: everything a choice needs, with the thread's latest line at its foot.
    var front: some View {
        let shape = RoundedRectangle(cornerRadius: PhoneTheme.cardRadius, style: .continuous)
        // INF-944 items 1 and 2, the Mac's shape, with INF-6136's top bar: the one-line bar stays in the frame, and the
        // rest of the head and the body scroll under it in this one native scroller, the choices at the frame's foot when
        // they fit (shapeFrame). The body's web view never scrolls on its own.
        return VStack(alignment: .leading, spacing: 0) {
            if barStays { measuredBar }
            ScrollViewReader { scroller in
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        if !barStays { measuredBar }
                        headRest
                        content.padding([.horizontal], PhoneTheme.space4).padding(.bottom, PhoneTheme.space4)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if hasFoot && !pinsFrame { measuredFoot }
                        Color.clear.frame(height: 0).id(Self.contentEnd)
                        // INF-3468: the reply, or a text box at the body's foot, sits a little less than the margin above
                        // the end of the card's content, so while a card's box types in a card that runs past its scroller,
                        // the content runs the margin further and the box can rest with the margin under it. A card that
                        // shows whole keeps still, its head in view.
                        if typingOverflows { Color.clear.frame(height: PhoneTyping.margin).allowsHitTesting(false) }
                    }
                    .coordinateSpace(.named(Self.contentSpace))
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
                }
                .frame(maxHeight: contentHeight > 0 ? contentHeight : nil)
                .scrollBounceBehavior(bounce)
                // A body that fits and is pulled down past its top, as it bounces, still has nothing below the choices.
                .onScrollGeometryChange(for: Bool.self) { geometry in
                    max(geometry.contentOffset.y, 0) + geometry.containerSize.height < geometry.contentSize.height - 1
                } action: { _, below in runsOn = below }
                .accessibilityIdentifier("card-scroll")
                .scrollDismissesKeyboard(.interactively)
                .onScrollPhaseChange { _, phase in scrolled(phase) }
                // INF-2568: SwiftUI scrolls a field into view as it takes the focus, but only its top line, and not as it
                // grows or as the keyboard shortens the scroller, so a reply inside the scroller keeps its foot, where the
                // caret types, in view.
                // The room is what shows: the scroller runs under the top bar, which its insets leave out.
                .onScrollGeometryChange(for: [CGFloat].self) { geometry in
                    [geometry.containerSize.height, geometry.contentInsets.top]
                } action: { _, frame in
                    scrollFrame = frame[0]; scrollRoom = frame[0] - frame[1]; followCaret(); followNote()
                }
                .onChange(of: replyFocus) { followCaret() }
                .onChange(of: noteFocus) { followNote() }
                // INF-3746: an open note shows its part, then its editor, whose comment always wins the room: a scroll of
                // the least distance to each, so a part taller than the room keeps its last lines above the editor.
                .onChange(of: noteGrew) {
                    scroller.scrollTo(Self.notePart, anchor: nil)
                    scroller.scrollTo(Self.noteRest, anchor: nil)
                }
                .onChange(of: revealedNote?.seq) {
                    withAnimation(reduceMotion ? nil : PhoneTheme.surfaceMove) { scroller.scrollTo(Self.noteReveal, anchor: .center) }
                }
                .onChange(of: replyGrew) {
                    if !pinsFrame { scroller.scrollTo(restsWithChoices ? Self.contentEnd : Self.replyRest, anchor: .bottom) }
                }
            }
            if hasFoot && pinsFrame { measuredFoot }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .clipShape(shape)
        // INF-1524 piece 1: the Mac's raised surface, its edge and shadow outside the clipped content.
        .phoneCardSurface()
        // card-frame while its choices stay at its foot; else the scroller's name, which journeys read as choices that scroll.
        .accessibilityElement(children: .contain).accessibilityIdentifier(pinsFrame ? "card-frame" : "card-scroll")
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { surfaceHeight = $0 }
        // INF-3296's phone piece: the body lights what Point at, the queue and the open note say.
        .onChange(of: noteState) { host.annotates = takesNotes && shown; syncNotes() }
        // The edges beside the shown card stand at its height. A page turn only makes a built side card the shown one, its
        // height unchanged, so the card that becomes shown sets them too, not only a change of its height. SwiftUI runs this
        // action once a frame and drops a second change in the same frame, as when the choices move into the scroller and
        // the scroller's content height then arrives, so the edges take the height read once the frame's updates are done.
        .onChange(of: edgeHeight, initial: true) { DispatchQueue.main.async { if let height = edgeHeight { row.height = height } } }
    }
    var noteState: [PhoneJSON] { [.bool(pointAt), .array(notes), pick?.note ?? .null, .bool(takesNotes)] }

    /// INF-1919, the card's back: Card turns it over again, then the thread's count and the face's own minus, the
    /// card's title in one muted line, the messages as the face drew them before, and the same field and choices at its
    /// foot. It stands as tall as the face at least, and grows with its thread up to the stage's height.
    var back: some View {
        let shape = RoundedRectangle(cornerRadius: PhoneTheme.cardRadius, style: .continuous)
        let ideal = backHeadHeight + threadHeight + backFootHeight
        let height = min(paneHeight > 0 ? paneHeight : .infinity, max(surfaceHeight, ideal))
        return VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: PhoneTheme.space2) {
                    Button { turnOver(back: false) } label: {
                        Label {
                            Text(PhoneCardWords.threadCard)
                        } icon: {
                            // The latest line's own mark: a dot on the chevron, here for a revision behind the thread.
                            Image(systemName: "chevron.backward").overlay(alignment: .topTrailing) {
                                if updatedBehind {
                                    Circle().fill(PhoneTheme.accent).frame(width: 6, height: 6).offset(x: 3, y: -3)
                                        .accessibilityHidden(true)
                                }
                            }
                        }
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .foregroundStyle(PhoneTheme.secondary)
                    .accessibilityValue(updatedBehind ? PhoneCardWords.threadCardUpdated : "")
                    .keyboardShortcut(shown && showsBack ? KeyboardShortcut("\\", modifiers: .command) : nil)
                    .accessibilityIdentifier("thread-return")
                    Spacer(minLength: PhoneTheme.space2)
                    Text(PhoneCardWords.threadCount(messages.count).uppercased()).font(PhoneFont.micro)
                        .foregroundStyle(PhoneTheme.muted).accessibilityIdentifier("thread-count")
                    // The captain's ask: a card showing its thread still offers its minus, and its size control too.
                    PhoneCardSizeButton()
                    putAsideButton(.back)
                }
                Text(card.title).font(PhoneFont.caption).foregroundStyle(PhoneTheme.muted).lineLimit(1)
                    .padding(.bottom, PhoneTheme.space2).accessibilityIdentifier("thread-title")
            }
            .padding(.leading, PhoneTheme.space3).padding(.trailing, PhoneTheme.space4)
            // INF-3106 direction B: a tap on the thread's head puts the keyboard away; Card still turns the card over.
            .contentShape(Rectangle())
            .onTapGesture { if messageContext.keyboardUp { dismissPhoneKeyboard() } }
            .fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { backHeadHeight = $0 }
            PhoneThreadScroller(messages: messages, working: working, bounce: bounce,
                                onHeight: { threadHeight = $0 }, onPhase: scrolled,
                                onNote: card.isPast ? nil : { note in await revealNote(note) })
                .frame(maxHeight: threadHeight > 0 ? threadHeight : nil)
            Spacer(minLength: 0)
            backFoot.fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { backFootHeight = $0 }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // INF-2568: a back taller than the room the keyboard leaves keeps its foot, with the field, in view.
        .frame(height: height.isFinite && height > 0 ? height : nil, alignment: .bottom)
        .clipShape(shape)
        .phoneCardSurface()
        .accessibilityElement(children: .contain).accessibilityIdentifier("card-back")
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { backHeight = $0 }
    }

    /// The back's foot: the field and, by the captain's pick, the choices, so a reply and a choice are made here too.
    var backFoot: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            if let problem { Text(problem).foregroundStyle(PhoneTheme.warning) }
            if takesReply { replyField(.back) }
            PhoneCarryLine(carry: carry)
            choiceRow
        }
        .padding(.horizontal, PhoneTheme.space4).padding(.top, PhoneTheme.space2).padding(.bottom, PhoneTheme.space3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Rectangle().fill(PhoneTheme.line).frame(height: 1) }
    }

    /// INF-1919, the Mac's collapsed-thread row at the face's foot: who wrote last in their color and the newest words
    /// on one line, then working while the author is at work, the replies new since the back last showed, with a dot
    /// on the chevron, or how many messages there are. A tap, or Command-backslash, turns the card over.
    var latestLine: some View {
        let last = messages.last
        let who = last?["who"].text ?? "host"
        let state = working ? PhoneCardWords.threadWorking
            : unread > 0 ? PhoneCardWords.newCount(unread) : PhoneCardWords.messageCount(messages.count)
        return Button { turnOver(back: true) } label: {
            HStack(spacing: PhoneTheme.space2) {
                Text(PhoneCardWords.threadWho[who] ?? who).font(PhoneFont.mono).foregroundStyle(PhoneCardThread.color(who))
                Text(last.map(PhoneSentLine.cue) ?? "").font(PhoneFont.caption).lineLimit(1)
                    .foregroundStyle(who == "host" ? PhoneTheme.muted : PhoneTheme.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(state).font(PhoneFont.mono).foregroundStyle(unread > 0 && !working ? PhoneTheme.accent : PhoneTheme.muted)
                if working { ProgressView().controlSize(.mini) }
                Image(systemName: "chevron.forward").font(PhoneFont.mono).foregroundStyle(PhoneTheme.muted)
                    .overlay(alignment: .topTrailing) {
                        if unread > 0 {
                            Circle().fill(PhoneTheme.accent).frame(width: 6, height: 6).offset(x: 3, y: -3).accessibilityHidden(true)
                        }
                    }
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .keyboardShortcut(shown && !showsBack ? KeyboardShortcut("\\", modifiers: .command) : nil)
        .accessibilityLabel(PhoneCardWords.threadCount(messages.count))
        .accessibilityValue(state)
        .accessibilityIdentifier("thread-cue")
    }

    /// INF-6136, the captain: the one row that stays in place, on one centre line: the kind of card, its marks, its task's
    /// key and computer, which shortens first, then the size control and the minus.
    var bar: some View {
        HStack(alignment: .center, spacing: PhoneTheme.space2) {
            kind
            if card.reviewTaskId != nil {
                Text(PhoneCardWords.reviewFinding).font(PhoneFont.caption).foregroundStyle(PhoneTheme.warning).lineLimit(1)
            }
            // INF-4344: the app's Quick answer mark on a crewmate's card from a task sorted as a quick answer.
            if card.value["quick"].flag {
                Text(PhoneMessages.cardQuickAnswer()).font(PhoneFont.micro).foregroundStyle(PhoneTheme.secondary).lineLimit(1)
                    .padding(.horizontal, 6).padding(.vertical, 2)
                    .overlay { Capsule().strokeBorder(PhoneTheme.line) }
                    .accessibilityIdentifier("card-quick")
            }
            if let task {
                Button(task.key) { onTask(task.key) }
                    .font(PhoneFont.mono).foregroundStyle(PhoneTheme.secondary).buttonStyle(.plain).lineLimit(1)
                    .frame(minHeight: 28).contentShape(Rectangle())
                    .accessibilityHint(PhoneMessages.phoneCardsTaskKeyHint()).accessibilityIdentifier("card-task-key")
            }
            if let place = card.value["place"].text {
                Text(place).font(PhoneFont.mono).foregroundStyle(PhoneTheme.secondary).lineLimit(1).truncationMode(.tail)
                    .layoutPriority(-1).accessibilityIdentifier("card-place")
            }
            Spacer(minLength: 0)
            PhoneCardSizeButton()
            putAsideButton(.face)
        }
        .frame(minHeight: 44)
        .padding(.horizontal, PhoneTheme.space4)
        .contentShape(Rectangle())
        // INF-3106 direction B: a tap on the card's head puts the keyboard away; the head's own buttons keep their taps.
        .onTapGesture { if messageContext.keyboardUp { dismissPhoneKeyboard() } }
    }

    /// The rest of the head, which scrolls away with the body: the model and risk, the first mate's line, the title, the
    /// revised line and the asked lines.
    var headRest: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            if card.modelChip != nil || card.value["risk"]["declared"] != .null {
                PhoneFlowRow(spacing: PhoneTheme.space2, wrapOversize: card.author == "firstmate" && card.modelChip != nil) {
                    if let model = card.modelChip {
                        Text(model).font(PhoneFont.micro).foregroundStyle(PhoneTheme.secondary)
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .overlay { Capsule().strokeBorder(PhoneTheme.line) }
                            .accessibilityIdentifier("card-model")
                    }
                    if card.value["risk"]["declared"] != .null { PhoneRiskDots(declared: card.value["risk"]["declared"]) }
                }
            }
            // A core from before INF-2714 names the task a first mate card speaks about; a crewmate's own name stays off the head.
            if card.author == "firstmate", let meta = card.meta, meta != "firstmate" {
                Text(meta).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
            }
            Text(card.title).font(.custom("SpaceGrotesk-Light", size: 20, relativeTo: .title3).weight(.semibold))
                .accessibilityIdentifier("card-title")
            if let revised { Text(revised).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary).accessibilityIdentifier("card-revised") }
            if let asked = card.asked {
                PhoneAskedLine(asked: asked, open: $askedOpen, onOpenCard: { messageContext.openCard($0, in: session) })
            }
            // A crewmate's card from an unsafe data reader: a link or request on it may be a stranger's.
            if card.value["unsafeData"].flag {
                Text(PhoneMessages.cardReaderUnsafeData()).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    .accessibilityIdentifier("card-unsafe-data")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, PhoneTheme.space4).padding(.bottom, PhoneTheme.space3)
        .contentShape(Rectangle())
        // INF-3106 direction B: tapping only while the keyboard is up, so the body's taps, such as Point at's, reach it.
        .gesture(TapGesture().onEnded { dismissPhoneKeyboard() }, including: messageContext.keyboardUp ? .all : .subviews)
    }

    /// The card's one minus, at the trailing end of its face's head and of its thread's head; Shift-Command-M presses
    /// the one on the side that shows.
    func putAsideButton(_ side: CardSide) -> some View {
        Button(action: putAside) {
            Label(card.isPast ? PhoneCardWords.panelLeave : (card.value["corner"]["label"].text ?? PhoneCardWords.putAside), systemImage: "minus")
                .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }
            .keyboardShortcut(shown && showsBack == (side == .back) ? KeyboardShortcut("m", modifiers: [.command, .shift]) : nil)
            .accessibilityHint(rest(card.isPast ? PhoneCardWords.panelLeaveRest : (card.value["corner"]["restWords"].text ?? PhoneCardWords.putAsideRest)))
            .accessibilityIdentifier(side == .face ? "put-aside-card" : "thread-put-aside")
            .disabled(host.changing || (!card.isPast && !session.canChange))
    }

    /// The words after a control's name in the Mac's rest line ("Close · stays on INF-1's record"), as its VoiceOver hint.
    func rest(_ line: String) -> String {
        let words = line.components(separatedBy: " · ").dropFirst().joined(separator: " · ")
        return words.prefix(1).uppercased() + words.dropFirst()
    }

    /// The Mac's revised line under the title: when the card last changed, and how much of it.
    var revised: String? {
        let changes = card.value["changes"]
        guard !card.isPast, changes != .null, let at = changes["at"].numeric else { return nil }
        let date = Date(timeIntervalSince1970: at / 1000)
        let time = Calendar.current.isDateInToday(date) ? PhoneFormats.time(date) : PhoneFormats.dateTime(date)
        return PhoneCardWords.revisedLine(time: time, added: Int(changes["added"].numeric ?? 0),
                                          removed: Int(changes["removed"].numeric ?? 0), rewritten: changes["rewritten"].flag)
    }

    @ViewBuilder var content: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space4) {
            if card.isPast {
                Text(ending).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary).accessibilityIdentifier("past-ending")
            }
            // INF-3149, the captain's direction C: what happens after the merge scrolls with the body. The Mac's
            // stepsWaitForMerge: a merge button, or the risk only a merge card carries, which it keeps once its buttons
            // go (the app merging on its own, a past card).
            let merges = card.value["risk"] != .null || card.actions.contains { action in
                let effect = action["effect"]
                return effect["kind"].text == "merge" || effect["kind"].text == "request_merge"
                    || (effect["kind"].text == "settle" && effect["mode"].text == "merge")
            }
            let afterMerge = PhoneAfterMerge(actions: card.captainSteps(merges: merges), steps: card.value["afterMerge"].list, merges: merges)
            // The Mac's afterMergeParts: a card that merges nothing leads its body with the steps only the captain can do.
            if !merges { afterMerge }
            if let failure = host.failure {
                Text(failure).foregroundStyle(PhoneTheme.secondary)
                if host.reading["of"].numeric != nil {
                    Text(PhoneMessages.phoneCardsRetryNote()).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                }
                Button(PhoneMessages.phoneCommonRetry()) {
                    // The draft holds the failed body's last reading and any pick another screen made since.
                    let fill = card.isPast ? host.reading["answers"] : session.cardDrafts.fill(card.id); host.close(); problem = nil
                    host = Self.bodyHost(card, session, fill, heightLag: CardWebHost.retriedHeightLag)
                    bodies?.replace(card, with: host)
                    connectHost(); retry += 1
                }.buttonStyle(PhoneChoiceStyle(.secondary)).disabled(host.changing).accessibilityIdentifier("retry-card")
            } else {
                ZStack(alignment: .top) {
                    CardWebView(host: host).frame(height: host.height).id(retry)
                        // INF-3296's phone piece: where a note revealed from the thread sits, for the scroller to bring in.
                        .overlay(alignment: .top) {
                            if let revealedNote {
                                Color.clear.frame(height: max(1, revealedNote.height)).id(Self.noteReveal)
                                    .padding(.top, revealedNote.top).allowsHitTesting(false).accessibilityHidden(true)
                            }
                            if let pick {
                                Color.clear.frame(height: max(1, pick.box.height)).id(Self.notePart)
                                    .padding(.top, pick.box.minY).allowsHitTesting(false).accessibilityHidden(true)
                            }
                        }
                    // INF-3746, the captain's direction B: the note editor under the lit part, inside the card at the reply
                    // box's width, over the lines below it; the body runs on under it when the part is near its end.
                    if let pick, shown, !noteInFoot {
                        noteEditor.padding(.top, pick.box.maxY + PhoneTheme.space2)
                    }
                }
            }
            // INF-8391, the captain's "it should be close to the bottom": a merge card's strip follows the change's own
            // account, as the Mac's ends its body.
            if merges { afterMerge }
            if let notice = host.notice { Text(notice).foregroundStyle(PhoneTheme.warning).accessibilityIdentifier("card-notice") }
            if card.value["attachment"] != .null {
                PhoneBrowserStrip(attachment: card.value["attachment"], session: session) { host.notice = PhoneMessages.phoneCardsDoThisOn(computer: session.mac.name) }
            }
            if !card.isPast, CardSound.shared.clip?.cardID == card.id {
                CardSoundStrip(sound: CardSound.shared)
            }
            // A card's files, open or past, each with Open, from its latest version (INF-9315 part 1).
            if case let files = PhoneCardFile.list(card.value["files"]), !files.isEmpty {
                PhoneCardFileRows(cardID: card.id, files: files, session: session)
            }
            // A computer from before every note had its button still sends only an answer's Done here.
            if !card.isPast, card.value["noteDone"] == .null, let taskID = card.value["answerDone"]["taskId"].text {
                Button(card.value["answerDone"]["label"].text ?? PhoneCardWords.done) {
                    perform {
                        do {
                            try await session.change(.choose(card: card.id, lifecycle: card.lifecycleID, offer: card.offerID),
                                                     .run, args: [taskID, PhoneTaskEnding.answerDone.rawValue])
                            host.chosen = true
                        } catch {}
                    }
                }.buttonStyle(PhoneChoiceStyle(.primary)).accessibilityIdentifier("answer-done")
                    .disabled(host.changing || !session.canChange)
            }
        }
    }
}

/// INF-1919: one face of a card that turns over about its upright axis. Each face shows for its half of the turn, so
/// the face never draws mirrored, and the hidden face takes no touches and stays out of the accessibility tree.
private struct PhoneCardTurn: ViewModifier, Animatable {
    var angle: Double
    let back: Bool

    nonisolated var animatableData: Double {
        get { angle }
        set { angle = newValue }
    }

    func body(content: Content) -> some View {
        let shows = back == (angle >= 90)
        content
            .rotation3DEffect(.degrees(back ? angle - 180 : angle), axis: (x: 0, y: 1, z: 0), perspective: 0.4)
            .opacity(shows ? 1 : 0)
            .allowsHitTesting(shows)
            .accessibilityHidden(!shows)
    }
}

/// The card's saved question label and time; the shared bubble owns its interaction (INF-1610, INF-1963).
/// INF-2326: the label also says a click, an automation or the task the work came from, as the Mac does.
/// The card holds whether it is open: opening it can move the head into or out of the scroller, a new line.
private struct PhoneAskedLine: View {
    let asked: PhoneAsked
    @Binding var open: Bool
    var onOpenCard: ((String) -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let cardId = asked.cardId, let onOpenCard {
                Button { onOpenCard(cardId) } label: {
                    Text(asked.label()).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted)
                        .underline().multilineTextAlignment(.leading)
                }.buttonStyle(.plain)
                    .accessibilityIdentifier("card-asked-label")
            } else {
                Text(asked.label()).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted)
                    .accessibilityIdentifier("card-asked-label")
            }
            if asked.inBubble {
                PhoneQuestionBubble(text: asked.shown, open: $open, identifier: "card-asked-toggle")
            } else if !asked.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                // INF-2326: an automation's name or a task's title is not the captain's words, so no bubble.
                Text(asked.text).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    .accessibilityIdentifier("card-asked-name")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("card-asked")
    }
}
