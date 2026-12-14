import XCTest

/// The panels-files part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-9687's plan, part panel-files-phone, as the captain approved it: on the iPhone and iPad a panel's `files.show`
    /// opens the file its server kept in the system viewer, as a card's file opens, read a piece of 1 MB at a time with
    /// progress and Cancel, checked against its size and sha256; the copy is kept only while the viewer shows it, Share
    /// works as for a card's file, and the panel's own card on Home does the same.
    /// Data: the test home's real core serves the panel-files fixture (tests/fixtures/panel-files/reports) as a panel of
    /// the captain's own, whose server kept a harbour tide report, a PDF of two pieces (`harbourTidesPdf`,
    /// tests/helpers/phonePanels.ts), through the real `context.files.keep`; the phone reads it through the real core's
    /// `inf:plugins:kept-file`.
    /// Completion: with the first piece held, the strip shows from the press waiting for the computer with Cancel, and
    /// Cancel takes it away (the captain's answer to this part's review); with the second piece held, the strip under the panel names the file with how much arrived, a progress
    /// bar and Cancel, and Cancel removes the part file while the computer still holds the piece; a piece the computer
    /// refuses leaves the name and size with the computer's words and opens nothing; a file the panel never kept leaves
    /// the computer's words under the strip, opens nothing and the page hears no; Show opens the PDF's title page in the viewer, its copy whole by its sha256, Share
    /// brings up the share sheet, and the viewer's close removes the copy; the panel's card on Home opens it the same way.
    func testPanelFiles() async throws {
        try await launchJoined()
        let kept = try await home("panel-reports-seed")
        let name = try XCTUnwrap(kept["name"] as? String)
        let sha256 = try XCTUnwrap(kept["sha256"] as? String)
        try await pressPhoneKey("4", modifiers: .command, in: app)
        let header = app.buttons["panel-header-phone-reports"]
        XCTAssertTrue(header.waitForPresence(timeout: 30), app.debugDescription)
        let show = app.webViews.buttons["Show"]
        XCTAssertTrue(show.waitForPresence(timeout: 60), app.debugDescription)
        let strip = app.otherElements["panel-file"]
        let line = strip.staticTexts["panel-file-line"]
        let cancel = strip.buttons["panel-file-cancel"]
        // The iOS 27 simulator's Quick Look names its close button "close", lowercase (`testCardFiles`).
        let viewerClose = app.buttons.matching(NSPredicate(format: "identifier == 'close' OR label == 'close'")).firstMatch

        // The computer holds the first piece: from the press the strip waits for it with Cancel, naming no file yet, and
        // Cancel takes the strip away while the piece is still held and the page hears no. "Show later" is the button
        // whose answer the page prints; on the phone its show still counts as the tap's.
        _ = try await home("hold-card-action", body: #"{"channel":"inf:plugins:kept-file","from":0}"#)
        tapOnPhone(app.webViews.buttons["Show later"], repeatDiscarded: false)
        _ = try await home("card-action-held")
        let waitingLine = strip.staticTexts["panel-file-waiting"]
        XCTAssertTrue(waitingLine.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertEqual(waitingLine.label, "Waiting for your computer")
        XCTAssertTrue(cancel.exists && !line.exists, app.debugDescription)
        reveal(strip)
        picture("panel-file-waiting")
        tapOnPhone(cancel)
        XCTAssertTrue(strip.waitForAbsence(timeout: 10), "Cancelled, the waiting strip goes\n\(app.debugDescription)")
        XCTAssertTrue(app.webViews.staticTexts["false"].waitForPresence(timeout: 10), "Cancelled, the page heard no answer")
        _ = try await home("release-card-action")
        XCTAssertFalse(viewerClose.waitForPresence(timeout: 3), "A cancelled show opened once the piece came")

        // The computer holds the second piece: the strip shows what arrived, a progress bar and Cancel, and the first
        // piece waits in its part file; Cancel removes it while the piece is still held.
        _ = try await home("hold-card-action", body: #"{"channel":"inf:plugins:kept-file","from":1048576}"#)
        tapOnPhone(show, repeatDiscarded: false)
        _ = try await home("card-action-held")
        XCTAssertTrue(cancel.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(strip.progressIndicators["panel-file-progress"].exists, app.debugDescription)
        XCTAssertEqual(line.label, "\(name) · 1.0 MB of 1.2 MB")
        let waiting = try await copies()
        XCTAssertTrue(waiting.contains { $0.hasSuffix("/.part") }, "The first piece waits in its part file")
        reveal(strip)
        picture("panel-file-reading")
        tapOnPhone(cancel)
        XCTAssertTrue(strip.waitForAbsence(timeout: 10), "Cancelled, the strip goes\n\(app.debugDescription)")
        try await noCopies("Cancel left the report's first piece while its second was held")
        _ = try await home("release-card-action")

        // The computer refuses the second piece: the strip keeps the name and size with the computer's words, and
        // nothing opens.
        let refusal = "The app no longer keeps harbour-tides.pdf: the panel's kept files were removed."
        _ = try await home("hold-card-action", body: #"{"channel":"inf:plugins:kept-file","from":1048576}"#)
        tapOnPhone(show, repeatDiscarded: false)
        _ = try await home("card-action-held")
        _ = try await home("refuse-next-change", body: #"{"channel":"inf:plugins:kept-file","words":"\#(refusal)"}"#)
        _ = try await home("release-card-action")
        let failure = strip.staticTexts["panel-file-failure"]
        XCTAssertTrue(failure.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertEqual(failure.label, refusal)
        XCTAssertEqual(line.label, "\(name) · 1.2 MB")
        XCTAssertFalse(viewerClose.exists, "A refused read opened its file")
        reveal(strip)
        picture("panel-file-refused")
        try await noCopies("A refused read left a copy")

        // A file the panel never kept: the computer's words show under the strip with no name, nothing opens, and the
        // page hears no.
        tapOnPhone(app.webViews.buttons["Show a file it never kept"], repeatDiscarded: false)
        XCTAssertTrue(app.webViews.staticTexts["never kept: false"].waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(failure.waitForPresence(timeout: 10) && !failure.label.isEmpty && !line.exists, app.debugDescription)
        XCTAssertFalse(viewerClose.exists, "A file the panel never kept opened")

        // Show: the report arrives whole and the viewer shows its title page; Share brings up the share sheet.
        tapOnPhone(show, repeatDiscarded: false)
        XCTAssertTrue(viewerClose.waitForPresence(timeout: 45), app.debugDescription)
        let title = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Harbour tides report")).firstMatch
        XCTAssertTrue(title.waitForPresence(timeout: 20), "The viewer does not show the report's page\n\(app.debugDescription)")
        picture("panel-file-viewer")
        let copy = try await copyDigests().first { $0.key.hasSuffix("/\(name)") }
        XCTAssertEqual(copy?.value, sha256, "The viewer's report is not the whole file the panel kept")
        try await shareAndCloseViewer(viewerClose)
        try await noCopies("The viewer closed and left its copy")
        XCTAssertFalse(strip.exists, "A file that opened leaves no strip\n\(app.debugDescription)")

        // The panel's own card on Home shows the same file the same way: its strip while the second piece is held, then
        // the viewer once it is released.
        let shelfButton = app.buttons["panel-button-phone-reports-shelf"]
        XCTAssertTrue(shelfButton.waitForPresence(timeout: 20), app.debugDescription)
        tapOnPhone(shelfButton, repeatDiscarded: false)
        let shelf = app.otherElements["panel-card-phone-reports-shelf"]
        XCTAssertTrue(shelf.waitForPresence(timeout: 20), app.debugDescription)
        let cardShow = app.webViews.buttons["Show \(name)"]
        XCTAssertTrue(cardShow.waitForPresence(timeout: 60), app.debugDescription)
        _ = try await home("hold-card-action", body: #"{"channel":"inf:plugins:kept-file","from":1048576}"#)
        tapOnPhone(cardShow, repeatDiscarded: false)
        _ = try await home("card-action-held")
        XCTAssertTrue(cancel.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertEqual(line.label, "\(name) · 1.0 MB of 1.2 MB")
        reveal(shelf)
        // Both appearances: the release note's hero pair is cut from them, a card whose page holds only its Show.
        try await appearances("panel-card-file-reading", showing: shelf)
        _ = try await home("release-card-action")
        XCTAssertTrue(viewerClose.waitForPresence(timeout: 45), app.debugDescription)
        XCTAssertTrue(title.waitForPresence(timeout: 20), "The card's viewer does not show the report's page\n\(app.debugDescription)")
        picture("panel-card-file-viewer")
        let shownCopies = try await copies()
        XCTAssertFalse(shownCopies.isEmpty, "No copy while the card's viewer shows")
        tapOnPhone(viewerClose)
        XCTAssertTrue(viewerClose.waitForAbsence(timeout: 10), app.debugDescription)
        try await noCopies("The card's viewer closed and left its copy")
        tapOnPhone(app.buttons["panel-card-hide"], repeatDiscarded: false)
        _ = try await home("panel-reports-remove")
    }

    /// Share in the open viewer brings up the system's share sheet; the sheet goes and then the viewer closes.
    private func shareAndCloseViewer(_ viewerClose: XCUIElement) async throws {
        let share = app.buttons["Share"].firstMatch
        XCTAssertTrue(share.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(share)
        let sheet = app.otherElements["ActivityListView"]
        XCTAssertTrue(sheet.waitForPresence(timeout: 20), "Share brought up no share sheet\n\(app.debugDescription)")
        picture("panel-file-share")
        // As in `testCardFiles`: the iPhone's sheet has its own close just above its list; the iPad's popover goes at a
        // tap on the left of the page, where the popover under Share never reaches.
        let header = sheet.frame.minY - 120...sheet.frame.minY
        let sheetClose = app.buttons.matching(NSPredicate(format: "label ==[c] 'close'")).allElementsBoundByIndex
            .first { header.contains($0.frame.minY) && $0.frame.maxX > sheet.frame.minX }
        if let sheetClose { tapOnPhone(sheetClose) } else {
            tapOnPhone(app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)))
        }
        XCTAssertTrue(sheet.waitForAbsence(timeout: 10), app.debugDescription)
        tapOnPhone(viewerClose)
        XCTAssertTrue(viewerClose.waitForAbsence(timeout: 10), app.debugDescription)
    }
}
