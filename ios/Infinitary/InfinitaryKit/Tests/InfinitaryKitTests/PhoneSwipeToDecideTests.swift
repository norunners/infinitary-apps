import Foundation
import Testing
@testable import InfinitaryKit

@Suite struct PhoneSwipeToDecideTests {
    private func makeCard(
        id: String = "card-1",
        author: String = "crewmate",
        actions: [PhoneJSON] = [],
        noteDoneLabel: String? = nil,
        isPast: Bool = false,
        offerID: String? = "offer-1"
    ) throws -> PhoneCard {
        var obj: [String: PhoneJSON] = [
            "id": .string(id),
            "title": .string("Test card"),
            "author": .string(author),
            "body": .string("<p>Body</p>"),
            "actions": .array(actions),
        ]
        if let offerID { obj["offerId"] = .string(offerID) }
        if let noteDoneLabel {
            obj["noteDone"] = .object(["label": .string(noteDoneLabel), "restWords": .string(""), "closesTask": .bool(false)])
        }
        if isPast {
            obj["ending"] = .object(["how": .string("acted"), "actionId": .string("ok")])
        }
        return try PhoneCard(.object(obj))
    }

    private func action(
        _ id: String,
        label: String,
        default isDefault: Bool = false,
        declines: Bool = false,
        danger: Bool = false,
        variant: String? = nil,
        effect: PhoneJSON? = nil
    ) -> PhoneJSON {
        var obj: [String: PhoneJSON] = ["id": .string(id), "label": .string(label)]
        if isDefault { obj["default"] = .bool(true) }
        if declines { obj["declines"] = .bool(true) }
        if danger { obj["danger"] = .bool(true) }
        if let variant { obj["variant"] = .string(variant) }
        if let effect { obj["effect"] = effect }
        return .object(obj)
    }

    /// The captain: "when i'm looking at the chat thread of a card, swipe cannot trigger the same decision actions." The
    /// thread's foot shows the face's choices, so a throw there presses what a throw on the face presses.
    @Test func throwFromTheThreadPressesTheSameChoicesAsTheFace() throws {
        let approve = action("approve", label: "Approve and build", default: true)
        let later = action("later", label: "Save and defer")
        let card = try makeCard(actions: [later, approve])
        let thread = PhoneSwipeCardState(showsBack: true)

        #expect(PhoneSwipeDecision.resolve(card, side: .towardMain, state: thread) == .pressAction(approve))
        #expect(PhoneSwipeDecision.resolve(card, side: .towardOther, state: thread) == .pressAction(later))
    }

    /// The thread's foot leaves out Save secret (PhoneCardFoot.savesFromBack), so its menu does too.
    @Test func throwFromTheThreadLeavesOutSaveSecret() throws {
        let offer = #"{"fields":[{"id":"f1","name":"API_TOKEN"}]}"#
        let keep = action("keep-pass", label: "Save secret",
                          effect: .object(["kind": .string("host"), "op": .string("secrets-keep"), "arg": .string(offer)]))
        let notNow = action("not-now", label: "Not now", declines: true)
        let chat = action("chat", label: "Answer in chat")
        let card = try makeCard(author: "host", actions: [keep, chat, notNow])
        #expect(PhoneSecretAsk.of(card)?.pass == "keep-pass")

        let face = PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState())
        let thread = PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState(showsBack: true))
        #expect(face == .openMenu([PhoneSwipeMenuRow(action: keep, isDanger: false), PhoneSwipeMenuRow(action: chat, isDanger: false),
                                   PhoneSwipeMenuRow(action: notNow, isDanger: false)]))
        #expect(thread == .openMenu([PhoneSwipeMenuRow(action: chat, isDanger: false), PhoneSwipeMenuRow(action: notNow, isDanger: false)]))
    }

    /// The thread's foot leaves out Bring into Secrets too (PhoneCardFoot.savesFromBack). The shipping bring card makes
    /// Bring its default, which a throw never presses; here it is one of three other buttons, so it would reach the menu.
    @Test func throwFromTheThreadLeavesOutBringIntoSecrets() throws {
        let offer = #"{"rows":[{"id":"s1","name":"Staging token","place":"Staging","ticked":true}]}"#
        let bring = action("pass-go", label: "Bring into Secrets",
                           effect: .object(["kind": .string("host"), "op": .string("secrets-bring"), "arg": .string(offer)]))
        let dont = action("pass-dont", label: "Don't bring", declines: true, variant: "ghost")
        let chat = action("chat", label: "Answer in chat")
        let card = try makeCard(id: "card-secrets-bring-t1-staging-keys", author: "host", actions: [dont, bring, chat])
        #expect(PhoneSecretBring.of(card)?.pass == "pass-go")

        let face = PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState())
        let thread = PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState(showsBack: true))
        #expect(face == .openMenu([PhoneSwipeMenuRow(action: bring, isDanger: false), PhoneSwipeMenuRow(action: chat, isDanger: false),
                                   PhoneSwipeMenuRow(action: dont, isDanger: false)]))
        #expect(thread == .openMenu([PhoneSwipeMenuRow(action: chat, isDanger: false), PhoneSwipeMenuRow(action: dont, isDanger: false)]))
    }

    @Test func switchDefaultsToOffAndSavesLocally() {
        let suite = "PhoneSwipeToDecideTests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }

        #expect(PhoneSwipeToDecide.saved(in: defaults) == false)
        PhoneSwipeToDecide.save(true, in: defaults)
        #expect(PhoneSwipeToDecide.saved(in: defaults) == true)
        PhoneSwipeToDecide.save(false, in: defaults)
        #expect(PhoneSwipeToDecide.saved(in: defaults) == false)
    }

    @Test func motionThresholdsFollowSubmittedSettings() {
        // 40% of 320 pt = 128 pt (below 160 pt cap)
        #expect(PhoneSwipeDecideMotion.decideDistance(cardWidth: 320) == 128)
        // 40% of 560 pt = 224 pt -> capped at 160 pt
        #expect(PhoneSwipeDecideMotion.decideDistance(cardWidth: 560) == 160)

        // Past decide line decides even with zero velocity
        #expect(PhoneSwipeDecideMotion.decides(offset: 128, velocity: 0, cardWidth: 320))
        #expect(!PhoneSwipeDecideMotion.decides(offset: 127, velocity: 0, cardWidth: 320))

        // Flick >= 800 pt/s in same direction with >= 10% travel decides
        #expect(PhoneSwipeDecideMotion.decides(offset: 32, velocity: 800, cardWidth: 320))
        // Under 10% travel does not decide even with fast flick
        #expect(!PhoneSwipeDecideMotion.decides(offset: 31, velocity: 1200, cardWidth: 320))
        // Opposite velocity does not decide
        #expect(!PhoneSwipeDecideMotion.decides(offset: 40, velocity: -1000, cardWidth: 320))
        // Cancelled drag (nil velocity) under line does not decide
        #expect(!PhoneSwipeDecideMotion.decides(offset: 100, velocity: nil, cardWidth: 320))
    }

    @Test func sidesAndStampAnglesMirrorInRightToLeftLayouts() {
        #expect(PhoneSwipeSide.from(horizontalDelta: 20, rightToLeft: false) == .towardMain)
        #expect(PhoneSwipeSide.from(horizontalDelta: -20, rightToLeft: false) == .towardOther)
        #expect(PhoneSwipeSide.from(horizontalDelta: -20, rightToLeft: true) == .towardMain)
        #expect(PhoneSwipeSide.from(horizontalDelta: 20, rightToLeft: true) == .towardOther)
        #expect(PhoneSwipeSide.from(horizontalDelta: 0, rightToLeft: false) == nil)

        // Stamp rotation mirrors with physical throw direction in RTL
        #expect(PhoneSwipeSide.towardMain.stampRotationDegrees(rightToLeft: false) == -8)
        #expect(PhoneSwipeSide.towardOther.stampRotationDegrees(rightToLeft: false) == 8)
        #expect(PhoneSwipeSide.towardMain.stampRotationDegrees(rightToLeft: true) == 8)
        #expect(PhoneSwipeSide.towardOther.stampRotationDegrees(rightToLeft: true) == -8)
    }

    /// Real merge card shape from crewmateCards.ts: Discard carries `danger: true` alone (no `variant: "danger"`).
    @Test func mergeCardWithDiscardOpensOneRowRedMenuOnOtherSide() throws {
        let discard = action("discard", label: "Discard", declines: true, danger: true)
        let merge = action("merge", label: "Merge", default: true, effect: .object(["kind": .string("merge")]))
        let card = try makeCard(actions: [discard, merge])

        #expect(PhoneSwipeDecision.resolve(card, side: .towardMain, state: PhoneSwipeCardState()) == .pressAction(merge))
        #expect(PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState())
            == .openMenu([PhoneSwipeMenuRow(action: discard, isDanger: true)]))
        #expect(PhoneSwipeDecision.tapDirection(for: merge, on: card) == .towardMain)
        #expect(PhoneSwipeDecision.tapDirection(for: discard, on: card) == .downward)
    }

    @Test func mergeCardWithNotNowAndReviewCarefullyOrdersNoLast() throws {
        let notNow = action("not-now", label: "Not now")
        let review = action("review-carefully", label: "Review carefully")
        let merge = action("merge", label: "Merge", default: true, effect: .object(["kind": .string("merge")]))
        let card = try makeCard(actions: [notNow, review, merge])

        #expect(PhoneSwipeDecision.resolve(card, side: .towardMain, state: PhoneSwipeCardState()) == .pressAction(merge))
        #expect(PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState())
            == .openMenu([
                PhoneSwipeMenuRow(action: review, isDanger: false),
                PhoneSwipeMenuRow(action: notNow, isDanger: false),
            ]))
        #expect(PhoneSwipeDecision.tapDirection(for: merge, on: card) == .towardMain)
        #expect(PhoneSwipeDecision.tapDirection(for: notNow, on: card) == .towardOther)
        #expect(PhoneSwipeDecision.tapDirection(for: review, on: card) == .downward)
    }

    @Test func planCardOrdersDeferAboveAbandon() throws {
        let abandon = action("abandon", label: "Abandon", declines: true)
        let deferAction = action("defer", label: "Save and defer")
        let approve = action("approve", label: "Approve and build", default: true)
        let card = try makeCard(actions: [abandon, deferAction, approve])

        #expect(PhoneSwipeDecision.resolve(card, side: .towardMain, state: PhoneSwipeCardState()) == .pressAction(approve))
        #expect(PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState())
            == .openMenu([
                PhoneSwipeMenuRow(action: deferAction, isDanger: false),
                PhoneSwipeMenuRow(action: abandon, isDanger: false),
            ]))
    }

    /// #426, "Critique on plan cards": the core's host-only Critique, placed after the plan's other non-default actions.
    private let critique: PhoneJSON = .object(["id": .string("critique"), "label": .string("Critique"), "critique": .bool(true)])

    /// #426, "Critique on plan cards": the footer keeps the Mac's order, Critique just before the default.
    @Test func critiqueSitsJustBeforeThePlansDefault() throws {
        let abandon = action("abandon", label: "Abandon", declines: true)
        let deferAction = action("defer", label: "Save and defer")
        let approve = action("approve", label: "Approve and build", default: true)
        let card = try makeCard(actions: [abandon, deferAction, critique, approve])

        #expect(PhoneSwipeDecision.footerOrder(of: card).map { $0["id"].text } == ["abandon", "defer", "critique", "approve"])
    }

    /// #426, "Critique on plan cards": a throw only decides the plan, so its menu leaves Critique out.
    @Test func throwMenuLeavesCritiqueOut() throws {
        let abandon = action("abandon", label: "Abandon", declines: true)
        let deferAction = action("defer", label: "Save and defer")
        let approve = action("approve", label: "Approve and build", default: true)
        let card = try makeCard(actions: [abandon, deferAction, critique, approve])

        #expect(PhoneSwipeDecision.resolve(card, side: .towardMain, state: PhoneSwipeCardState()) == .pressAction(approve))
        #expect(PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState())
            == .openMenu([
                PhoneSwipeMenuRow(action: deferAction, isDanger: false),
                PhoneSwipeMenuRow(action: abandon, isDanger: false),
            ]))
    }

    /// #426, "Critique on plan cards": with one plan choice beside Critique, the other side presses that choice as before.
    @Test func throwPressesTheLonePlanChoiceBesideCritique() throws {
        let abandon = action("abandon", label: "Abandon", declines: true)
        let approve = action("approve", label: "Approve and build", default: true)
        let card = try makeCard(actions: [abandon, critique, approve])

        #expect(PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState()) == .pressAction(abandon))
        #expect(PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState(showsBack: true))
            == .pressAction(abandon))
    }

    /// #426, "Critique on plan cards": a tap on Critique leaves the card up, so it has no fly-off; the plan's own buttons keep theirs.
    @Test func critiqueTapFliesNothing() throws {
        let abandon = action("abandon", label: "Abandon", declines: true)
        let approve = action("approve", label: "Approve and build", default: true)
        let card = try makeCard(actions: [abandon, critique, approve])

        #expect(PhoneSwipeDecision.isCritique(critique))
        #expect(!PhoneSwipeDecision.isCritique(approve))
        #expect(PhoneSwipeDecision.tapDirection(for: critique, on: card) == nil)
        #expect(PhoneSwipeDecision.tapDirection(for: approve, on: card) == .towardMain)
        #expect(PhoneSwipeDecision.tapDirection(for: abandon, on: card) == .towardOther)
    }

    @Test func noteCardPressesNoteOnMainAndPutsAsideOnOther() throws {
        let card = try makeCard(actions: [], noteDoneLabel: "Got it")
        #expect(PhoneSwipeDecision.resolve(card, side: .towardMain, state: PhoneSwipeCardState()) == .pressNote(label: "Got it"))
        #expect(PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState()) == .putAside)
    }

    /// Real appDeclineOf shape from cardDecline.ts: `{ id: "app-decline", label: "Decline", variant: "ghost", declines: true }`.
    @Test func consentCardWithAppDeclinePressesDeclineDirectlyAndGuardsRequiredQuestion() throws {
        let decline = action("app-decline", label: "Decline", declines: true, variant: "ghost")
        let use = action("use", label: "Use this length", default: true)
        let card = try makeCard(actions: [decline, use])

        #expect(PhoneSwipeDecision.resolve(card, side: .towardMain, state: PhoneSwipeCardState(requiredUnanswered: true))
            == .resist(.answerFirst))
        #expect(PhoneSwipeDecision.resolve(card, side: .towardMain, state: PhoneSwipeCardState(requiredUnanswered: false))
            == .pressAction(use))
        #expect(PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState(requiredUnanswered: true))
            == .pressAction(decline))
    }

    @Test func secretsApprovalSaveAndBringNeverPressOnThrowAlone() throws {
        let deny = action("deny:p1", label: "Not now", declines: true,
                          effect: .object(["kind": .string("host"), "op": .string("secrets-decision")]))
        let allow = action("allow-once:p1", label: "Only this time", default: true,
                           effect: .object(["kind": .string("host"), "op": .string("secrets-decision")]))
        let approvalCard = try makeCard(author: "host", actions: [deny, allow])
        let approvalState = PhoneSwipeCardState(isSecretsApproval: true)
        #expect(PhoneSwipeDecision.resolve(approvalCard, side: .towardMain, state: approvalState) == .resist(.takesATap))
        #expect(PhoneSwipeDecision.resolve(approvalCard, side: .towardOther, state: approvalState)
            == .openMenu([PhoneSwipeMenuRow(action: deny, isDanger: false)]))

        let save = action("keep:p1", label: "Save secret", default: true,
                          effect: .object(["kind": .string("host"), "op": .string("secrets-keep")]))
        let saveCard = try makeCard(author: "host", actions: [save])
        #expect(PhoneSwipeDecision.resolve(saveCard, side: .towardMain, state: PhoneSwipeCardState()) == .resist(.takesATap))

        let bring = action("bring:p1", label: "Bring into Secrets", default: true,
                           effect: .object(["kind": .string("host"), "op": .string("secrets-bring")]))
        let bringCard = try makeCard(author: "host", actions: [bring])
        #expect(PhoneSwipeDecision.resolve(bringCard, side: .towardMain, state: PhoneSwipeCardState()) == .resist(.takesATap))
    }

    @Test func onMacMainResistsWithOnComputerWhileOtherPressesNotNow() throws {
        let notNow = action("later", label: "Not now", declines: true)
        let openSettings = action("open", label: "Open Settings", default: true,
                                  effect: .object(["kind": .string("open"), "target": .string("settings")]))
        let card = try makeCard(author: "host", actions: [notNow, openSettings])

        #expect(PhoneSwipeDecision.resolve(card, side: .towardMain, state: PhoneSwipeCardState()) == .resist(.onComputer))
        #expect(PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState()) == .pressAction(notNow))
    }

    @Test func menuPlacesDangerFirstThenMiddleThenNo() throws {
        let no = action("not-now", label: "Not now", declines: true)
        let middle = action("review", label: "Review carefully")
        let danger = action("discard", label: "Discard", danger: true)
        let main = action("merge", label: "Merge", default: true, effect: .object(["kind": .string("merge")]))
        let card = try makeCard(actions: [no, middle, danger, main])

        #expect(PhoneSwipeDecision.resolve(card, side: .towardOther, state: PhoneSwipeCardState())
            == .openMenu([
                PhoneSwipeMenuRow(action: danger, isDanger: true),
                PhoneSwipeMenuRow(action: middle, isDanger: false),
                PhoneSwipeMenuRow(action: no, isDanger: false),
            ]))
    }

    /// Formal verification — Bounded check for INF-9611 Rule 1:
    /// "A throw alone sends only a choice that a tap on the same card could send at that moment,
    /// and never one marked danger; a menu row sends exactly what a tap on its button sends."
    /// Exhaustively checks all 1-, 2-, and 3-action ordered combinations from 7 distinct action kinds
    /// (including danger-flag-only and danger-variant-only) plus 3 note fixtures, across all 2^7 = 128
    /// combinations of the 7 live card state flags and both throw sides (67,072 cases).
    /// Expected danger, onMac, secret, tap sendability, and menu order are derived independently from
    /// each fixture's own tags rather than from the code under test.
    @Test func formalRule1ThrowAndMenuSafetyBoundedCheck() throws {
        struct ActionSpec {
            let tag: String
            let isDefault: Bool
            let declines: Bool
            let dangerFlag: Bool
            let variant: String?
            let effect: PhoneJSON?
            let expectedDanger: Bool
            let expectedOnMac: Bool
            let expectedSecret: Bool
        }

        let kinds: [ActionSpec] = [
            ActionSpec(tag: "def", isDefault: true, declines: false, dangerFlag: false, variant: nil, effect: nil,
                       expectedDanger: false, expectedOnMac: false, expectedSecret: false),
            ActionSpec(tag: "def-mac", isDefault: true, declines: false, dangerFlag: false, variant: nil,
                       effect: .object(["kind": .string("open"), "target": .string("settings")]),
                       expectedDanger: false, expectedOnMac: true, expectedSecret: false),
            ActionSpec(tag: "other", isDefault: false, declines: false, dangerFlag: false, variant: nil, effect: nil,
                       expectedDanger: false, expectedOnMac: false, expectedSecret: false),
            ActionSpec(tag: "no", isDefault: false, declines: true, dangerFlag: false, variant: "ghost", effect: nil,
                       expectedDanger: false, expectedOnMac: false, expectedSecret: false),
            // Real crewmateCards.ts Discard carries only `danger: true` (no variant).
            ActionSpec(tag: "danger-flag", isDefault: false, declines: true, dangerFlag: true, variant: nil, effect: nil,
                       expectedDanger: true, expectedOnMac: false, expectedSecret: false),
            // Separate variant-only danger ensures breaking either half of isDanger fails.
            ActionSpec(tag: "danger-variant", isDefault: false, declines: false, dangerFlag: false, variant: "danger", effect: nil,
                       expectedDanger: true, expectedOnMac: false, expectedSecret: false),
            ActionSpec(tag: "secret-keep", isDefault: true, declines: false, dangerFlag: false, variant: nil,
                       effect: .object(["kind": .string("host"), "op": .string("secrets-keep")]),
                       expectedDanger: false, expectedOnMac: false, expectedSecret: true),
        ]

        struct CardFixture {
            let card: PhoneCard
            let isPast: Bool
            let hasNoteDone: Bool
            let specsByID: [String: ActionSpec]
            let orderedOtherSpecs: [(id: String, spec: ActionSpec)]
            let expectedNoID: String?
        }

        func buildFixture(id: String, chosenKinds: [ActionSpec]) throws -> CardFixture {
            var jsonActions: [PhoneJSON] = []
            var specsByID: [String: ActionSpec] = [:]
            var entries: [(id: String, spec: ActionSpec)] = []
            for (pos, spec) in chosenKinds.enumerated() {
                let actID = "\(spec.tag)-\(pos)"
                jsonActions.append(action(actID, label: spec.tag, default: spec.isDefault, declines: spec.declines,
                                          danger: spec.dangerFlag, variant: spec.variant, effect: spec.effect))
                specsByID[actID] = spec
                entries.append((actID, spec))
            }
            let card = try makeCard(id: id, actions: jsonActions)
            // Independent footer order: ghost first, then non-ghost non-default, then non-ghost default.
            let ordered = entries.filter { $0.spec.variant == "ghost" }
                + entries.filter { $0.spec.variant != "ghost" && !$0.spec.isDefault }
                + entries.filter { $0.spec.variant != "ghost" && $0.spec.isDefault }
            let others = ordered.filter { !$0.spec.isDefault }
            let noID = others.first(where: { $0.spec.declines })?.id
            return CardFixture(card: card, isPast: false, hasNoteDone: false,
                               specsByID: specsByID, orderedOtherSpecs: others, expectedNoID: noID)
        }

        var fixtures: [CardFixture] = [
            CardFixture(card: try makeCard(id: "note-live", actions: [], noteDoneLabel: "Got it"),
                        isPast: false, hasNoteDone: true, specsByID: [:], orderedOtherSpecs: [], expectedNoID: nil),
            CardFixture(card: try makeCard(id: "note-past", actions: [], noteDoneLabel: "Got it", isPast: true),
                        isPast: true, hasNoteDone: true, specsByID: [:], orderedOtherSpecs: [], expectedNoID: nil),
            CardFixture(card: try makeCard(id: "note-no-done", actions: [], noteDoneLabel: nil),
                        isPast: false, hasNoteDone: false, specsByID: [:], orderedOtherSpecs: [], expectedNoID: nil),
        ]

        // All 1-, 2-, and 3-action ordered combinations of distinct kinds (7 + 42 + 210 = 259 action cards)
        for i in kinds.indices {
            fixtures.append(try buildFixture(id: "c1-\(i)", chosenKinds: [kinds[i]]))
            for j in kinds.indices where j != i {
                fixtures.append(try buildFixture(id: "c2-\(i)-\(j)", chosenKinds: [kinds[i], kinds[j]]))
                for k in kinds.indices where k != i && k != j {
                    fixtures.append(try buildFixture(id: "c3-\(i)-\(j)-\(k)", chosenKinds: [kinds[i], kinds[j], kinds[k]]))
                }
            }
        }

        // All 2^7 = 128 combinations of the 7 live card state flags
        var allStates: [PhoneSwipeCardState] = []
        for mask in 0..<128 {
            allStates.append(PhoneSwipeCardState(
                canChange: (mask & 1) != 0,
                changing: (mask & 2) != 0,
                revealed: (mask & 4) != 0,
                showsBack: (mask & 8) != 0,
                requiredUnanswered: (mask & 16) != 0,
                carryHolds: (mask & 32) != 0,
                isSecretsApproval: (mask & 64) != 0
            ))
        }

        var checkedCases = 0
        for fixture in fixtures {
            for state in allStates {
                for side in [PhoneSwipeSide.towardMain, .towardOther] {
                    checkedCases += 1
                    let outcome = PhoneSwipeDecision.resolve(fixture.card, side: side, state: state)
                    switch outcome {
                    case .pressAction(let chosen):
                        let chosenID = chosen["id"].text ?? ""
                        let spec = try #require(fixture.specsByID[chosenID], "Throw pressed an action not in fixture: \(fixture.card.id)")
                        // Independent tap-sendability oracle matching PhoneCardFoot's footer gate. The thread's foot
                        // carries the same choice row as the face, so showing the back gates nothing.
                        let footerEnabled = !fixture.isPast && state.canChange && !state.changing
                            && state.revealed && !state.carryHolds
                        let tapAllowed = footerEnabled && !spec.expectedOnMac && !(spec.isDefault && state.requiredUnanswered)
                        #expect(tapAllowed, "Throw pressed an action a tap could not send: \(fixture.card.id) \(chosenID)")
                        #expect(!spec.expectedDanger, "Throw alone pressed a danger action: \(fixture.card.id) \(chosenID)")
                        #expect(!spec.expectedSecret && !state.isSecretsApproval,
                                "Throw alone pressed a secret action: \(fixture.card.id) \(chosenID)")

                    case .pressNote:
                        let tapAllowed = !fixture.isPast && fixture.specsByID.isEmpty
                            && fixture.hasNoteDone && state.canChange && !state.changing && !state.carryHolds
                        #expect(tapAllowed, "Throw pressed note when tap could not: \(fixture.card.id)")

                    case .putAside:
                        let tapAllowed = !fixture.isPast && fixture.specsByID.isEmpty
                            && state.canChange && !state.changing
                        #expect(tapAllowed, "Throw put aside when tap could not: \(fixture.card.id)")

                    case .openMenu(let rows):
                        #expect(side == .towardOther, "Menu only opens on towardOther side")
                        #expect(!rows.isEmpty, "Menu must never be empty")
                        #expect(rows.count == fixture.orderedOtherSpecs.count, "Menu must contain every other footer button")
                        let rowIDs = rows.map(\.id)
                        #expect(Set(rowIDs).count == rowIDs.count, "Menu must not duplicate rows")
                        var seenNonDanger = false
                        for row in rows {
                            let spec = try #require(fixture.specsByID[row.id], "Menu row must be an exact non-default footer action")
                            #expect(!spec.isDefault, "Menu must never include a default action")
                            #expect(row.isDanger == spec.expectedDanger, "Menu row danger flag must match fixture spec")
                            if !spec.expectedDanger { seenNonDanger = true }
                            else { #expect(!seenNonDanger, "Danger rows must precede non-danger rows") }
                        }
                        if let noID = fixture.expectedNoID, fixture.specsByID[noID]?.expectedDanger == false {
                            #expect(rows.last?.id == noID, "Non-danger card's no must sit last")
                        }

                    case .resist:
                        break
                    }
                }
            }
        }
        // (3 notes + 7 + 42 + 210) * 128 states * 2 sides = 67,072 exhaustive cases
        #expect(checkedCases == 67_072)
    }

    /// Formal verification — Bounded check for INF-9611 Rule 2:
    /// "A held choice is sent at most once, and never after Undo, after its card changed,
    /// or after the phone lost its computer."
    @Test func formalRule2HeldChoiceAtMostOnceAndCancellationBoundedCheck() {
        enum Event: CaseIterable {
            case holdNew
            case undo
            case timerCurrent
            case timerStale
            case flush
            case cardChanged
            case cardClosed
            case connectionLost
        }

        struct Tracker {
            var sentCount = 0
            var undone = false
            var invalidated = false
            var lostConnection = false
        }

        let maxDepth = 5
        var sequencesChecked = 0

        func explore(
            depth: Int,
            machine: PhoneSwipeHold<String>,
            trackers: [UInt64: Tracker],
            lastToken: UInt64?,
            staleToken: UInt64?,
            nextCardNum: Int
        ) {
            if depth == maxDepth {
                sequencesChecked += 1
                return
            }

            for event in Event.allCases {
                var m = machine
                var t = trackers
                var curToken = lastToken
                var oldToken = staleToken
                var cardNum = nextCardNum

                let effect: PhoneSwipeHold<String>.Effect
                switch event {
                case .holdNew:
                    let v = PhoneSwipeCardVersion(cardID: "c-\(cardNum)", offerID: "o-1", body: "b-1")
                    cardNum += 1
                    let res = m.hold(version: v, label: "Merge", payload: v.cardID)
                    oldToken = curToken
                    curToken = res.token
                    t[res.token] = Tracker()
                    effect = res.effect
                case .undo:
                    if let active = m.current?.token { t[active]?.undone = true }
                    effect = m.undo()
                case .timerCurrent:
                    effect = curToken.map { m.timerFired(token: $0) } ?? .none
                case .timerStale:
                    effect = oldToken.map { m.timerFired(token: $0) } ?? .none
                case .flush:
                    effect = m.flush()
                case .cardChanged:
                    if let held = m.current {
                        t[held.token]?.invalidated = true
                        let mutated = PhoneSwipeCardVersion(cardID: held.version.cardID, offerID: "o-2", body: "b-changed")
                        effect = m.stackChanged([mutated])
                    } else {
                        effect = m.stackChanged([])
                    }
                case .cardClosed:
                    if let held = m.current { t[held.token]?.invalidated = true }
                    effect = m.stackChanged([])
                case .connectionLost:
                    if let held = m.current { t[held.token]?.lostConnection = true }
                    effect = m.reachChanged(canChange: false)
                }

                if case .send(let entry) = effect {
                    t[entry.token]?.sentCount += 1
                    let record = t[entry.token]!
                    #expect(record.sentCount <= 1, "Held choice sent more than once for token \(entry.token)")
                    #expect(!record.undone, "Held choice sent after Undo for token \(entry.token)")
                    #expect(!record.invalidated, "Held choice sent after card changed or closed for token \(entry.token)")
                    #expect(!record.lostConnection, "Held choice sent after connection lost for token \(entry.token)")
                }

                explore(
                    depth: depth + 1,
                    machine: m,
                    trackers: t,
                    lastToken: curToken,
                    staleToken: oldToken,
                    nextCardNum: cardNum
                )
            }
        }

        explore(depth: 0, machine: PhoneSwipeHold<String>(), trackers: [:], lastToken: nil, staleToken: nil, nextCardNum: 1)
        // 8^5 = 32,768 complete event sequences of length 5 checked exhaustively
        #expect(sequencesChecked == 32_768)
    }
}
