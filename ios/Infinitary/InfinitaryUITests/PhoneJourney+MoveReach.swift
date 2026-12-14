import XCTest

/// The move-reach part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// Outside request #386: a Mac's window was left empty after a move its home could reach but that Mac could not.
    /// The phone checks the computer a move goes to, as every other device does, and while its computer is out of reach
    /// it takes another address, kept only once that computer's own key answered there.
    /// Data: the test home's real core asks the phone through its own window ask (`devicesReach`); the computer the move
    /// goes to is the core's own reach listener with a key of its own (tests/helpers/phoneMoveReach.ts). Completion: the
    /// phone answers each asked address, then is Live again at the address it was given.
    func testMoveReachFromThePhone() async throws {
        try await launchJoined()

        // The home asks the phone, before a move, to dial where the new computer listens, where another computer's key
        // answers and a port nothing listens on.
        let checked = try await home("move-reach-ask")
        let asked = try XCTUnwrap(checked["asked"] as? [String])
        let answer = try XCTUnwrap((checked["answer"] as? [String: Any])?["addresses"] as? [[String: String]], "\(checked)")
        XCTAssertEqual(answer, [["address": asked[0]], ["address": asked[1], "why": "other-key"],
                                ["address": asked[2], "why": "refused"]], "\(checked)")
        XCTAssertEqual((checked["found"] as? [String: Any])?["kind"] as? String, "reached", "\(checked)")

        // The home now answers at a port the phone does not keep, so the phone loses it.
        let start = try await home("reach-another-start")
        let otherKey = try XCTUnwrap(start["otherKey"] as? String)
        let closed = try XCTUnwrap(start["closed"] as? String)
        let moved = try XCTUnwrap(start["moved"] as? String)
        outOfReach()
        computerDetails()
        let section = app.otherElements["reach-another"]
        XCTAssertTrue(section.waitForPresence(timeout: 10), app.debugDescription)
        // The offer sits in the computer's row, under its out-of-reach line and above Add another computer, and opens
        // the field there.
        let opener = app.buttons["reach-another-open"]
        XCTAssertTrue(opener.waitForPresence(timeout: 10), app.debugDescription)
        let page = app.scrollViews.containing(.other, identifier: "reach-another").firstMatch
        let reachLine = page.staticTexts["contact"].firstMatch
        let add = page.buttons["add-computer"]
        XCTAssertTrue(reachLine.exists && add.exists, app.debugDescription)
        XCTAssertGreaterThanOrEqual(opener.frame.minY, reachLine.frame.maxY, "The link sits under the out-of-reach line")
        XCTAssertLessThanOrEqual(opener.frame.maxY, add.frame.minY, "The link sits above Add another computer")
        picture("reach-another-link")
        let field = app.textFields["reach-another-address"]
        let tryIt = app.buttons["reach-another-try"]
        let said = app.staticTexts["reach-another-said"]
        if UIDevice.current.userInterfaceIdiom == .pad {
            // From a keyboard (docs/keyboard.md): the page opens with the link focused, Return opens the field with
            // focus in it, Return tries the typed address, and Escape closes the field. typeText needs the field to hold
            // the keyboard's focus, so typing into it shows the focus landed.
            try await pressKeyThroughHome("return")
            XCTAssertTrue(field.waitForPresence(timeout: 10), app.debugDescription)
            field.typeText(closed)
            try await pressKeyThroughHome("return")
            XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", "Nothing answered at \(closed). Nothing was kept."),
                                                 object: said, timeout: 20), .completed, app.debugDescription)
            try await pressKeyThroughHome("escape")
            XCTAssertTrue(field.waitForAbsence(timeout: 10), "Escape closes the field after a try")
            XCTAssertTrue(opener.waitForPresence(timeout: 10), app.debugDescription)
            // Escape gives the link the keys back, and the arrows leave them there, so Return opens the field again.
            app.typeKey(XCUIKeyboardKey.upArrow.rawValue, modifierFlags: [])
            app.typeKey(XCUIKeyboardKey.downArrow.rawValue, modifierFlags: [])
            try await pressKeyThroughHome("return")
            XCTAssertTrue(field.waitForPresence(timeout: 10), "Return on the link opens the field again after Escape and the arrows")
        } else {
            tapOnPhone(opener)
        }
        revealForProbe(tryIt, in: page)
        try await appearances("reach-another-offer", showing: field)

        // Another computer's key answers there, then nothing does: neither is kept, and the words say which.
        typeAddress(otherKey, into: field)
        tapOnPhone(tryIt)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", "Another computer answered at \(otherKey), not Test Mac mini. Nothing was kept."),
                                             object: said, timeout: 20), .completed, app.debugDescription)
        picture("reach-another-other-key")
        typeAddress(closed, into: field)
        tapOnPhone(tryIt)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", "Nothing answered at \(closed). Nothing was kept."),
                                             object: said, timeout: 20), .completed, app.debugDescription)
        picture("reach-another-no-answer")

        // The computer's own key answers at the address it was given: the phone keeps it and is Live there.
        typeAddress(moved, into: field)
        tapOnPhone(tryIt)
        XCTAssertTrue(section.waitForAbsence(timeout: 30), app.debugDescription)
        XCTAssertTrue(app.staticTexts[moved].waitForPresence(timeout: 20), app.debugDescription)
        picture("reach-another-reached")
        // The phone gives the computer the address it kept, as a computer's window does, and the computer keeps it as
        // this phone's.
        let given = try await home("reach-another-given", method: "GET")
        let phone = try XCTUnwrap(given["phone"] as? String, "\(given)")
        XCTAssertEqual(given["kept"] as? [[String: String]], [["address": moved, "by": phone]], "\(given)")
        closeComputerDetails()
        reach("Live", timeout: 30)
    }

    /// Replaces the field's words with `address`, from the keyboard.
    private func typeAddress(_ address: String, into field: XCUIElement) {
        focusForPhoneTyping(field, in: app)
        let typed = (field.value as? String) ?? ""
        let placeholder = field.placeholderValue ?? ""
        let clear = typed == placeholder ? 0 : typed.count
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: clear) + address)
    }
}
