import XCTest

/// The cards-swipe part (scripts/phone-test-plan.ts): INF-9611 Swipe to decide on iPhone and iPad.
/// Result: Settings -> Appearance shows Swipe to decide off by default (keeping row paging when off), persists
/// locally across relaunch, and with it on Home draws a deck where throwing right presses the main choice with
/// 4-second Undo, throwing left presses one non-danger other button or opens the popover menu for 2+ other buttons
/// or a red choice, a tap elsewhere closes the menu without sending, onMac and unanswered required questions resist
/// without sending, and a note thrown left is put aside — verified against the real test home's received actions.
extension PhoneJourney {
    func testCardsSwipeToDecide() async throws {
        try await launchJoined()
        let fixture = try await home("swipe-decide-fixture")
        let direct = try XCTUnwrap(fixture["direct"] as? String)
        let menu = try XCTUnwrap(fixture["menu"] as? String)
        let red = try XCTUnwrap(fixture["red"] as? String)
        let onMac = try XCTUnwrap(fixture["onMac"] as? String)
        let question = try XCTUnwrap(fixture["question"] as? String)
        let note = try XCTUnwrap(fixture["note"] as? String)

        // 1. Switch starts off by default: row swipe still pages without answering anything.
        showCard(direct)
        waitForShownBodyRevealed()
        swipeRowLeft(from: cardHeading(direct))
        XCTAssertTrue(cardHeading(menu).waitForPresence(timeout: 10), "Switch off: sideways swipe must still page the row")
        let afterRowSwipe = try await swipeHomeState()
        XCTAssertTrue(afterRowSwipe.pastActions.isEmpty, "Switch off: row swipe must answer no card: \(afterRowSwipe.pastActions)")

        // 2. Settings -> Appearance: Swipe to decide starts off; turn it on via tap, verify keyboard toggle, and verify persistence across relaunch.
        tapOnPhone(app.buttons["phone-settings"])
        let appearanceRow = app.buttons["phone-settings-appearance"]
        XCTAssertTrue(appearanceRow.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(appearanceRow)
        let toggle = app.switches["phone-swipe-to-decide"].firstMatch
        XCTAssertTrue(toggle.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(toggle.value as? String, "0", "Swipe to decide must start off by default")
        waitForSteadyTarget(phoneThemeTiles)
        // Down past Language reaches Swipe to decide; Space turns it on, Return turns it off, and tapOnPhone turns it back on.
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
        app.typeKey(" ", modifierFlags: [])
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == '1'"), object: toggle, timeout: 10),
                       .completed, "Space must turn Swipe to decide on from keyboard focus")
        app.typeKey("\n", modifierFlags: [])
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == '0'"), object: toggle, timeout: 10),
                       .completed, "Return must turn Swipe to decide off from keyboard focus")
        tapOnPhone(toggle)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == '1'"), object: toggle, timeout: 10),
                       .completed, "Swipe to decide did not turn on")
        picture("swipe-settings-on")
        // Toggle off and back on while scrolled onto the row so swipe-settings-off captures the switch itself.
        tapOnPhone(toggle)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == '0'"), object: toggle, timeout: 10),
                       .completed, "Swipe to decide did not turn off")
        picture("swipe-settings-off")
        tapOnPhone(toggle)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == '1'"), object: toggle, timeout: 10),
                       .completed, "Swipe to decide did not turn back on")
        closeComputerDetails()

        // Relaunch to verify local persistence without sending anything to the computer.
        app.terminate()
        try await launchPhoneApp(app)
        reach("Live", timeout: 20)
        tapOnPhone(app.buttons["phone-settings"])
        XCTAssertTrue(appearanceRow.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(appearanceRow)
        XCTAssertTrue(toggle.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(toggle.value as? String, "1", "Swipe to decide must persist locally across relaunch")
        closeComputerDetails()

        // 3. Deck on Home: throw right on `direct`, see Undo capsule, tap Undo -> wait past the 4s hold window and verify home received nothing.
        showCard(direct)
        waitForShownBodyRevealed()
        picture("swipe-deck")
        _ = try await home("capture-start")
        throwCard(right: true, from: cardHeading(direct))
        let undo = app.buttons["swipe-undo"].firstMatch
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Throw right must show the Undo capsule: \(app.debugDescription)")
        XCTAssertTrue(waitForPhonePress(undo, timeout: 10), "Undo capsule must be hittable: \(app.debugDescription)")
        // PhoneSwipeUndoCapsule's draining ring animates on TimelineView for the 4s hold, so skip steady-pixel wait.
        tapOnPhone(undo, orbiting: true)
        XCTAssertTrue(cardHeading(direct).waitForPresence(timeout: 10), "Undo must return the card to the deck")
        try await Task.sleep(for: .milliseconds(4500))
        let afterUndo = try await swipeHomeState()
        XCTAssertTrue(afterUndo.openIds.contains("swipe-direct"), "Undone card must remain open on the home after hold window")
        XCTAssertNil(afterUndo.pastActions["swipe-direct"], "Undo must send nothing to the home even after 4 seconds")

        // 4. Throw left on `direct` (`not-now`) -> enters Undo hold; verify home receives `not-now` once sent.
        waitForShownBodyRevealed()
        throwCard(right: false, from: cardHeading(direct))
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Direct left throw must enter Undo hold")

        // 5. Multi-button card (`menu`): throw left opens popover menu (with next card visible beneath);
        //    tap elsewhere closes without sending `menu`; throw left again and pick `defer` -> let 4s hold expire.
        showCard(menu)
        waitForShownBodyRevealed()
        throwCard(right: false, from: cardHeading(menu))
        let deferRow = app.buttons["swipe-menu-row-defer"].firstMatch
        let abandonRow = app.buttons["swipe-menu-row-abandon"].firstMatch
        XCTAssertTrue(deferRow.waitForPresence(timeout: 10), "Multi-button left throw must open the popover menu: \(app.debugDescription)")
        XCTAssertFalse(undo.exists, "Undo capsule must be absent once the menu opens")
        try await waitForHomeAction("swipe-direct", expectedActionID: "not-now")
        XCTAssertTrue(abandonRow.exists, "Menu must include the card's no row")
        XCTAssertLessThan(deferRow.frame.minY, abandonRow.frame.minY, "Card's no must sit lowest, nearest the thumb")
        picture("swipe-menu-open")

        // Tap outside the popover (near top of screen) to dismiss without sending.
        tapOnPhone(app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)))
        XCTAssertTrue(deferRow.waitForAbsence(timeout: 10), "Outside tap must close the menu")
        XCTAssertTrue(cardHeading(menu).waitForPresence(timeout: 10), "Closing the menu must keep the card on Home")
        waitForSteadyTarget(cardHeading(menu))
        let afterMenuDismiss = try await swipeHomeState()
        XCTAssertNil(afterMenuDismiss.pastActions["swipe-menu"], "Dismissing the menu must send nothing")

        // Throw left again and pick Save and defer (after 300ms wake delay).
        throwCard(right: false, from: cardHeading(menu))
        XCTAssertTrue(deferRow.waitForPresence(timeout: 10), app.debugDescription)
        try await Task.sleep(for: .milliseconds(400))
        tapOnPhone(deferRow)
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Picking a menu row must enter Undo hold")
        XCTAssertTrue(waitForPhonePress(undo, timeout: 10), "Undo capsule must be hittable: \(app.debugDescription)")
        try await Task.sleep(for: .milliseconds(250))
        picture("swipe-undo-capsule")
        try await waitForHomeAction("swipe-menu", expectedActionID: "defer")

        // 6. Red-only other button (`red`): throw left opens a 1-row red menu instead of pressing directly.
        showCard(red)
        waitForShownBodyRevealed()
        throwCard(right: false, from: cardHeading(red))
        let discardRow = app.buttons["swipe-menu-row-discard"].firstMatch
        XCTAssertTrue(discardRow.waitForPresence(timeout: 10), "Red-only other button must open a one-row menu: \(app.debugDescription)")
        picture("swipe-menu-red")
        tapOnPhone(app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)))
        XCTAssertTrue(discardRow.waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertTrue(cardHeading(red).waitForPresence(timeout: 10), "Dismissing red menu must keep the card")
        waitForSteadyTarget(cardHeading(red))
        let afterRedDismiss = try await swipeHomeState()
        XCTAssertNil(afterRedDismiss.pastActions["swipe-red"], "Red throw alone and dismissed red menu must send nothing")

        // 7. onMac main button (`onMac`): throw right resists and sends nothing.
        showCard(onMac)
        waitForShownBodyRevealed()
        throwCard(right: true, from: cardHeading(onMac))
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertFalse(undo.exists, "onMac throw right must resist and never open Undo")
        XCTAssertTrue(cardHeading(onMac).exists, "onMac card must stay on Home after resisted throw")
        let afterOnMac = try await swipeHomeState()
        XCTAssertNil(afterOnMac.pastActions["swipe-onmac"], "Resisted onMac throw must send nothing")

        // 8. Required question (`question`): throw right resists (no Undo, card stays, nothing sent); answering enables throw right.
        showCard(question)
        waitForShownBodyRevealed()
        throwCard(right: true, from: cardHeading(question))
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertFalse(undo.exists, "Unanswered required question must resist and never open Undo")
        XCTAssertTrue(cardHeading(question).exists, "Unanswered required question card must stay on Home")
        picture("swipe-guard-resisted")
        let afterQuestionResist = try await swipeHomeState()
        XCTAssertNil(afterQuestionResist.pastActions["swipe-question"], "Resisted required question must send nothing")

        let option = app.webViews.matching(identifier: "card-body").firstMatch.staticTexts["Every 15 minutes"].firstMatch
        XCTAssertTrue(option.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(option)
        waitForAnsweredPhoneForm(in: app)
        throwCard(right: true, from: cardHeading(question))
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Answered required question must allow right throw")
        try await waitForHomeAction("swipe-question", expectedActionID: "apply-interval")
        _ = try await home("capture-stop")

        // 9. Note (`note`): throw left puts aside and home records it minimized.
        showCard(note)
        waitForShownBodyRevealed()
        throwCard(right: false, from: cardHeading(note))
        XCTAssertTrue(undo.waitForPresence(timeout: 10), "Left throw on a note must put it aside with Undo")
        try await waitForHomeMinimized("swipe-note")
    }

    private struct SwipeHomeState {
        let openIds: [String]
        let minimizedIds: [String]
        let pastActions: [String: String]
    }

    private func swipeHomeState() async throws -> SwipeHomeState {
        let raw = try await home("swipe-decide-state", method: "GET")
        let openIds = raw["openIds"] as? [String] ?? []
        let minimizedIds = raw["minimizedIds"] as? [String] ?? []
        let past = raw["pastActions"] as? [String: [String: Any]] ?? [:]
        var actions: [String: String] = [:]
        for (id, entry) in past {
            if let actionId = entry["actionId"] as? String { actions[id] = actionId }
        }
        return SwipeHomeState(openIds: openIds, minimizedIds: minimizedIds, pastActions: actions)
    }

    private func waitForHomeAction(_ cardID: String, expectedActionID: String) async throws {
        let deadline = Date().addingTimeInterval(10)
        while Date() < deadline {
            let state = try await swipeHomeState()
            if state.pastActions[cardID] == expectedActionID { return }
            try await Task.sleep(for: .milliseconds(300))
        }
        let finalState = try await swipeHomeState()
        XCTFail("Expected home to receive action '\(expectedActionID)' for \(cardID), got \(finalState.pastActions)")
    }

    private func waitForHomeMinimized(_ cardID: String) async throws {
        let deadline = Date().addingTimeInterval(10)
        while Date() < deadline {
            let state = try await swipeHomeState()
            if state.minimizedIds.contains(cardID) { return }
            try await Task.sleep(for: .milliseconds(300))
        }
        let finalState = try await swipeHomeState()
        XCTFail("Expected home to minimize \(cardID), got minimizedIds=\(finalState.minimizedIds)")
    }

    /// Drags the shown card past the 40% / 160 pt decide line toward right (`right: true`) or left (`right: false`).
    /// Uses 150 pt/s and a brief hold before lift so SpringBoard's gesture-decision delay (INF-6231) never trims the drag
    /// short of the decide line on a busy simulator.
    private func throwCard(right: Bool, from title: XCUIElement) {
        let startX: CGFloat = right ? 0.15 : 0.85
        let endX: CGFloat = right ? 0.90 : 0.10
        title.coordinate(withNormalizedOffset: CGVector(dx: startX, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: title.coordinate(withNormalizedOffset: CGVector(dx: endX, dy: 0.5)),
                   withVelocity: XCUIGestureVelocity(rawValue: 150), thenHoldForDuration: 0.2)
    }
}
