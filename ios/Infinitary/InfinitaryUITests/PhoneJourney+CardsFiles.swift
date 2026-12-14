import Vision
import XCTest

/// The cards-files part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-7850 part 2, as the captain approved it: a card's files show as rows on the phone, each with Open, which reads
    /// the file from the computer with a progress bar and Cancel and shows it in the system viewer, whose Share hands it
    /// on; five or more fold to three rows and a counting row with Show all, and no Save all.
    /// Data: the harbour answer note's five files, real copies the test home's core keeps and serves through its own
    /// `inf:cards:file` read, with their names and sizes as the computer words them; the tide table takes two pieces.
    /// Completion, on the iPhone and the iPad: the rows fold and open; a held read shows progress and Cancel, and folding
    /// keeps that row and its Cancel; Cancel stops it; a refused read keeps the row's name and size and shows the
    /// computer's words; the PDF opens showing its page, Share brings up the system's share sheet, and the viewer's close
    /// takes it back to its row; the two-piece tide table opens whole, its copy matching the table's sha256. Read from the
    /// simulator's own app folder: a copy is there while its viewer shows and gone once the viewer closes, the card goes,
    /// or the app starts again; Cancel removes a partial copy while the computer still holds the next piece.
    func testCardFiles() async throws {
        try await launchJoined()
        let fixture = try await home("answer-note-fixture")
        let title = try XCTUnwrap(fixture["title"] as? String)
        showCard(title)
        let files = try XCTUnwrap(fixture["files"] as? [[String: String]])
        XCTAssertEqual(files.count, 5)
        let digests = try XCTUnwrap(fixture["sha256"] as? [String])
        let lines = files.map { "\($0["name"] ?? "") · \($0["size"] ?? "")" }
        let rows = app.otherElements.matching(identifier: "card-file-row")
        let rowLines = { rows.staticTexts.matching(identifier: "card-file-line").allElementsBoundByIndex.map(\.label) }
        let toggle = app.buttons["card-files-toggle"]
        XCTAssertTrue(toggle.waitForPresence(timeout: 10), app.debugDescription)
        reveal(toggle)

        // Folded: the first three in the crewmate's order, then the count of the other two.
        XCTAssertEqual(rows.count, 3, app.debugDescription)
        XCTAssertEqual(rowLines(), Array(lines.prefix(3)))
        XCTAssertTrue(app.staticTexts["card-files-count"].label.hasPrefix("2 more files · "), app.debugDescription)
        XCTAssertEqual(toggle.label, "Show all")
        XCTAssertFalse(app.buttons["Save all"].exists, "The phone offers no Save all")
        // Both appearances: the release note's hero pair is cut from them.
        try await appearances("card-files-folded", showing: app.otherElements["card-files"])
        tapOnPhone(toggle)
        XCTAssertTrue(rows.element(boundBy: 4).waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(rows.count, 5)
        XCTAssertEqual(rowLines(), lines)
        XCTAssertEqual(toggle.label, "Show fewer")

        // The computer holds the fourth file's read: its row shows progress and Cancel, and folding keeps that row.
        let survey = rows.element(boundBy: 3)
        XCTAssertEqual(survey.staticTexts["card-file-line"].label, lines[3])
        _ = try await home("hold-card-action", body: #"{"channel":"inf:cards:file"}"#)
        tapOnPhone(survey.buttons["card-file-open"])
        _ = try await home("card-action-held")
        let cancel = survey.buttons["card-file-cancel"]
        XCTAssertTrue(cancel.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(survey.progressIndicators["card-file-progress"].exists, app.debugDescription)
        let reading = try await copies()
        XCTAssertTrue(reading.contains { $0.hasSuffix("/.part") }, "A read writes into its part file")
        tapOnPhone(toggle)
        XCTAssertTrue(rows.element(boundBy: 4).waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertEqual(rows.count, 4, "The row still opening stays when the list folds\n\(app.debugDescription)")
        XCTAssertTrue(cancel.exists, app.debugDescription)
        picture("card-file-reading")
        tapOnPhone(cancel)
        XCTAssertTrue(rows.element(boundBy: 3).waitForAbsence(timeout: 10), "Cancelled, the row folds away\n\(app.debugDescription)")
        XCTAssertEqual(rows.count, 3)
        _ = try await home("release-card-action")
        try await noCopies("Cancel left the survey's part file")
        // The iOS 27 simulator's Quick Look names its close button "close", lowercase, and has no Done (a phone check run
        // of this part). Matched exactly, so the answer note's own Done or a card's Close never stands in for it.
        let viewerClose = app.buttons.matching(NSPredicate(format: "identifier == 'close' OR label == 'close'")).firstMatch

        // The computer holds the tide table's second piece: the first is written, and Cancel removes it while held.
        let tides = rows.element(boundBy: 1)
        _ = try await home("hold-card-action", body: #"{"channel":"inf:cards:file","from":1048576}"#)
        tapOnPhone(tides.buttons["card-file-open"])
        _ = try await home("card-action-held")
        let firstPiece = try await copies()
        XCTAssertTrue(firstPiece.contains { $0.hasSuffix("/.part") }, "The first piece waits in its part file")
        tapOnPhone(tides.buttons["card-file-cancel"])
        XCTAssertTrue(tides.buttons["card-file-open"].waitForPresence(timeout: 10), app.debugDescription)
        try await noCopies("Cancel left the tide table's first piece while its second was held")
        _ = try await home("release-card-action")

        // The computer refuses the next read: the row keeps its name and size and says why, in the computer's words.
        let refusal = "The app no longer keeps tide-table.csv: its card copies were removed. Ask for the file again."
        _ = try await home("refuse-next-change", body: #"{"channel":"inf:cards:file","words":"\#(refusal)"}"#)
        tapOnPhone(tides.buttons["card-file-open"])
        XCTAssertTrue(tides.staticTexts["card-file-failure"].waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(tides.staticTexts["card-file-failure"].label, refusal)
        XCTAssertEqual(tides.staticTexts["card-file-line"].label, lines[1])
        XCTAssertTrue(tides.buttons["card-file-open"].exists, app.debugDescription)
        // The held read was answered before this refused one, and its file never opened.
        XCTAssertFalse(viewerClose.exists, "A cancelled read opened its file")
        picture("card-file-refused")

        // The PDF arrives whole and opens in the system viewer showing its page; Share brings up the share sheet.
        let pdf = rows.element(boundBy: 0)
        tapOnPhone(pdf.buttons["card-file-open"])
        XCTAssertTrue(viewerClose.waitForPresence(timeout: 30), app.debugDescription)
        let page = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "3 to 5 December")).firstMatch
        XCTAssertTrue(page.waitForPresence(timeout: 20), "The viewer does not show the PDF's page\n\(app.debugDescription)")
        picture("card-file-viewer")
        let shownCopy = try await copies()
        XCTAssertTrue(shownCopy.contains { $0.hasSuffix("/harbour-launch-window.pdf") }, "No copy under its name")
        let share = app.buttons["Share"].firstMatch
        XCTAssertTrue(share.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(share)
        let sheet = app.otherElements["ActivityListView"]
        XCTAssertTrue(sheet.waitForPresence(timeout: 20), "Share brought up no share sheet\n\(app.debugDescription)")
        picture("card-file-share")
        // The iPhone's sheet has its own close in the header just above its list; the iPad's popover has none and goes at
        // a tap outside it, on the left of the page where the popover under Share never reaches.
        let header = sheet.frame.minY - 120...sheet.frame.minY
        let sheetClose = app.buttons.matching(NSPredicate(format: "label ==[c] 'close'")).allElementsBoundByIndex
            .first { header.contains($0.frame.minY) && $0.frame.maxX > sheet.frame.minX }
        if let sheetClose { tapOnPhone(sheetClose) } else {
            tapOnPhone(app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)))
        }
        XCTAssertTrue(sheet.waitForAbsence(timeout: 10), app.debugDescription)
        tapOnPhone(viewerClose)
        XCTAssertTrue(viewerClose.waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertTrue(pdf.buttons["card-file-open"].waitForPresence(timeout: 10), app.debugDescription)
        try await noCopies("The viewer closed and left its copy")

        // The tide table, two pieces, arrives whole and opens; its close button takes it back to its row.
        tapOnPhone(tides.buttons["card-file-open"])
        XCTAssertTrue(viewerClose.waitForPresence(timeout: 30), app.debugDescription)
        // Quick Look shows an empty page or "Loading" before it draws the table, and once drawn its cells make every
        // query of the app's elements take about five seconds and match none of its readings (a phone check run of this
        // part). So the screen's own pixels are read: the picture is the first screen whose words include the table's
        // first day (`tideTable`, tests/helpers/phoneCardFiles.ts), kept as read, so an error page never stands in.
        var table: XCUIScreenshot?
        let drawn = waitForPhonePredicate(NSPredicate { _, _ in
            let screen = XCUIScreen.main.screenshot()
            guard Self.recognizedLines(in: screen).contains(where: { $0.contains("2026-01-01") }) else { return false }
            table = screen
            return true
        }, object: nil, timeout: 45)
        XCTAssertEqual(drawn, .completed, "Quick Look never drew the tide table's first day")
        if let table {
            let kept = XCTAttachment(screenshot: table)
            kept.name = "card-file-tide-table"; kept.lifetime = .keepAlways; add(kept)
        }
        // The viewer opens over an error page too: the copy the viewer holds must be the whole table, by its sha256.
        let tideCopy = try await copyDigests().first { $0.key.hasSuffix("/tide-table.csv") }
        XCTAssertEqual(tideCopy?.value, digests[1], "The viewer's tide table is not the whole file")
        tapOnPhone(viewerClose)
        XCTAssertTrue(viewerClose.waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertTrue(tides.buttons["card-file-open"].waitForPresence(timeout: 10), app.debugDescription)
        try await noCopies("The viewer closed and left its copy")

        // The card goes while its viewer shows: the viewer goes with it, and so does the copy.
        tapOnPhone(pdf.buttons["card-file-open"])
        XCTAssertTrue(viewerClose.waitForPresence(timeout: 30), app.debugDescription)
        let cardCopy = try await copies()
        XCTAssertFalse(cardCopy.isEmpty, "No copy while the viewer shows")
        _ = try await home("close-titled", body: title)
        XCTAssertTrue(viewerClose.waitForAbsence(timeout: 10), "The viewer outlived its card\n\(app.debugDescription)")
        try await noCopies("The card went and left its copy")

        // The app is quit while a viewer shows, so nothing closed it: the copy goes when the app starts again.
        let again = try await home("answer-note-fixture")
        let againTitle = try XCTUnwrap(again["title"] as? String)
        let againID = try XCTUnwrap(again["id"] as? String)
        showCard(againTitle)
        let first = app.otherElements.matching(identifier: "card-file-row").element(boundBy: 0)
        XCTAssertTrue(first.buttons["card-file-open"].waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(first.buttons["card-file-open"])
        XCTAssertTrue(viewerClose.waitForPresence(timeout: 30), app.debugDescription)
        app.terminate()
        let quitCopy = try await copies()
        XCTAssertFalse(quitCopy.isEmpty, "The quit app's copy is the one a start must remove")
        try await launchPhoneApp(app)
        try await noCopies("The app started again and kept a copy")

        // INF-9315 part 1: after closing the card with Done, reopening it as a past card still draws its folded file
        // rows and opens them through `inf:cards:file`.
        showCard(againTitle)
        let noteDone = app.buttons["note-done"]
        XCTAssertTrue(noteDone.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(noteDone)
        XCTAssertTrue(cardHeading(againTitle).waitForAbsence(timeout: 10), app.debugDescription)
        _ = try await home("sent-past", body: againID)
        XCTAssertTrue(cardHeading(againTitle).waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(toggle.waitForPresence(timeout: 10), app.debugDescription)
        reveal(toggle)
        XCTAssertEqual(rows.count, 3, app.debugDescription)
        XCTAssertEqual(rowLines(), Array(lines.prefix(3)))
        XCTAssertEqual(toggle.label, "Show all")
        picture("past-card-files")
        tapOnPhone(rows.element(boundBy: 0).buttons["card-file-open"])
        XCTAssertTrue(viewerClose.waitForPresence(timeout: 30), app.debugDescription)
        XCTAssertTrue(page.waitForPresence(timeout: 20), "The past card's viewer does not show the PDF's page\n\(app.debugDescription)")
        tapOnPhone(viewerClose)
        XCTAssertTrue(viewerClose.waitForAbsence(timeout: 10), app.debugDescription)
        try await noCopies("The past card's viewer closed and left its copy")
        tapOnPhone(app.buttons["put-aside-card"])
        XCTAssertTrue(cardHeading(againTitle).waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// What opened files left in the simulator's own app folder (`card-file-copies`, scripts/test-phone.ts).
    func copies() async throws -> [String] {
        let said = try await home("card-file-copies")
        return try XCTUnwrap(said["copies"] as? [String])
    }

    /// Each file's sha256 in that folder, by the same `<folder>/<name>` path.
    func copyDigests() async throws -> [String: String] {
        let said = try await home("card-file-copies")
        return try XCTUnwrap(said["sha256"] as? [String: String])
    }

    func noCopies(_ why: String) async throws {
        let deadline = Date().addingTimeInterval(10)
        var left = try await copies()
        while !left.isEmpty, Date() < deadline {
            try await Task.sleep(for: .milliseconds(250))
            left = try await copies()
        }
        XCTAssertEqual(left, [], why)
    }

    /// The words drawn on `screen`, as text recognition reads them.
    private static func recognizedLines(in screen: XCUIScreenshot) -> [String] {
        guard let image = screen.image.cgImage else { return [] }
        let request = VNRecognizeTextRequest()
        request.usesLanguageCorrection = false
        try? VNImageRequestHandler(cgImage: image).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    }
}
