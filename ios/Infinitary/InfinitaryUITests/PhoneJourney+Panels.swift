import XCTest

/// The panels part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-3830 piece 2, the captain's entry=tab and layout=column: the computer's panels on a fourth tab, opened with
    /// Command-4, each drawn under its title, with no owner word on the captain's own. Data: the test home's real core serves the fixture panel
    /// (tests/fixtures/phone-panels/phone-tally), its built files and the panel library this checkout builds; the panel reads
    /// the board and the computer's music, shows its store's tally and adds one through its background work; a second fixture
    /// (tests/fixtures/phone-panels/phone-shy) decides for itself whether it shows. Completion: the tab is absent with no
    /// panel, and appears and leaves as the self-deciding panel says it shows and does not; a library file the build did not make leaves the panel's place saying so; the panel draws, follows a write
    /// on the computer, runs one press exactly once, stays folded across a relaunch, shows the computer's stop as a dot on the title's line whose details hold Retry,
    /// starts a message and opens Settings from its own presses, and the tab leaves once the panel is gone. INF-6295: with a rule saved on the test home's real core (`panel-automation-on`),
    /// the app's own Automation panel joins the tab with no owner word and the rule's name, the Tasks and Activity panels
    /// stay out, an iPad on its side draws it from the sidebar's Panels choice, and the tab leaves once the rule is deleted.
    /// INF-4350: a text box in the panel's note on Home, typed in upright and beside an iPad's sidebar, keeps the note
    /// between the bar and the keyboard (`verifyPanelCardTyping`).
    func testPanelsTab() async throws {
        try await launchFresh()
        try await join()
        let panelsTab = app.buttons["tab-panels"]
        XCTAssertFalse(panelsTab.exists, "With no panel on the computer, the bar is as it was")

        // A library file that is not the one the build made is never run: the panel's place says so.
        _ = try await home("panel-library-tamper")
        _ = try await home("panel-seed")
        XCTAssertTrue(panelsTab.waitForPresence(timeout: 20), app.debugDescription)
        try await pressPhoneKey("4", modifiers: .command, in: app)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "selected == true"), object: panelsTab, timeout: 10), .completed,
                       "Command-4 opens Panels")
        let header = app.buttons["panel-header-phone-tally"]
        XCTAssertTrue(header.waitForPresence(timeout: 20), app.debugDescription)
        let failed = app.otherElements["panel-failed-phone-tally"]
        XCTAssertTrue(failed.waitForPresence(timeout: 30), app.debugDescription)
        XCTAssertFalse(app.webViews.staticTexts["Tally 0"].exists, "The panel's code did not run")
        picture("panels-could-not-open")

        // With the library the build made, a fresh launch draws the panel under its title; the captain's own carries no owner word.
        _ = try await home("panel-library-restore")
        app.terminate(); try await launchPhoneApp(app)
        reach("Live", timeout: 20)
        tab("Panels", repeatDiscarded: false)
        XCTAssertTrue(header.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(header.label.contains("TALLY"), "Its title: \(header.label)")
        // The owner word would sit in its own fold button beside the title, so look for it in any element.
        XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "label ==[c] %@", "yours")).firstMatch.exists,
                       "The captain's own panel names no owner")
        let tally = { (count: Int) in self.app.webViews.staticTexts["Tally \(count)"] }
        XCTAssertTrue(tally(0).waitForPresence(timeout: 60), app.debugDescription)
        XCTAssertTrue(app.webViews.staticTexts.containing(NSPredicate(format: "label ENDSWITH[c] %@", " tasks")).firstMatch
            .waitForPresence(timeout: 20), "The panel reads the computer's board: \(app.debugDescription)")
        try await appearances("panels", showing: header)

        _ = try await home("panel-write")
        XCTAssertTrue(tally(41).waitForPresence(timeout: 20), app.debugDescription)

        // The panel reads the computer's settings (`settings.current`): this phone says it reads them, so the computer
        // sends the panel at all, and the music turned on there reaches the drawn panel.
        XCTAssertTrue(app.webViews.staticTexts["Music off"].waitForPresence(timeout: 20), app.debugDescription)
        _ = try await home("panel-music-on")
        XCTAssertTrue(app.webViews.staticTexts["Music on"].waitForPresence(timeout: 20), app.debugDescription)

        let add = app.webViews.buttons["Add one"]
        XCTAssertTrue(add.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(add, repeatDiscarded: false)
        XCTAssertTrue(tally(42).waitForPresence(timeout: 20), app.debugDescription)
        let pressed = try await home("panel-state", method: "GET")
        XCTAssertEqual(pressed["tally"] as? Int, 42, "One press, one call on the computer")
        try await verifyPanelAfterReread(tally: tally, add: add)

        tapOnPhone(header, repeatDiscarded: false)
        XCTAssertTrue(tally(42).waitForAbsence(timeout: 10), "Folded, the panel's body leaves the column")
        XCTAssertEqual(header.value as? String, "folded")
        app.terminate(); try await launchPhoneApp(app)
        reach("Live", timeout: 20)
        try await pressPhoneKey("4", modifiers: .command, in: app)
        XCTAssertTrue(header.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertEqual(header.value as? String, "folded", "The fold survives a relaunch")
        XCTAssertFalse(tally(42).exists)
        picture("panels-folded")
        tapOnPhone(header, repeatDiscarded: false)
        XCTAssertTrue(tally(42).waitForPresence(timeout: 60), app.debugDescription)
        // The panel's buttons are pressed while its body is drawn on the Panels tab, before an iPad turns: a press
        // before the body draws reaches no page.
        try await verifyPanelCards(header: header)
        // Before an iPad turns or the page's background work ends: either starts the panel's page again, and an iPad's
        // accessibility can go on naming the ended page's process, so the test reads none of the new page's words.
        try await verifyPanelDraftAndSettings()
        try await pressPhoneKey("4", modifiers: .command, in: app)
        XCTAssertTrue(header.waitForPresence(timeout: 20), app.debugDescription)

        // In the wide layout (an iPad on its side), Panels is the sidebar's third choice beside the stage.
        if phoneTurnedLayout(app) == .wide {
            XCUIDevice.shared.orientation = .landscapeLeft
            let choice = app.otherElements["phone-sidebar"].buttons["Panels"]
            XCTAssertTrue(choice.waitForPresence(timeout: 20), app.debugDescription)
            tapOnPhone(choice, repeatDiscarded: false)
            XCTAssertTrue(tally(42).waitForPresence(timeout: 60), app.debugDescription)
            picture("panels-ipad-sidebar")
            // INF-4350: beside the sidebar, the note the panel raised still shows on Home, and its text box types there.
            try await verifyPanelCardTyping("beside the sidebar", card: "panel-card-phone-tally-card-1")
            XCUIDevice.shared.orientation = .portrait
            XCTAssertTrue(panelsTab.waitForPresence(timeout: 20), app.debugDescription)
        }

        try await pressPhoneKey("4", modifiers: .command, in: app)
        XCTAssertTrue(header.waitForPresence(timeout: 20), app.debugDescription)

        // Background work that ended shows a dot on the title's line; its details hold the computer's own sentence and
        // Retry, which starts the work again there and takes the dot away.
        _ = try await home("panel-quit")
        let mark = app.buttons["panel-status-phone-tally"]
        XCTAssertTrue(mark.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertLessThanOrEqual(abs(mark.frame.midY - header.frame.midY), 1,
                                 "The dot sits on the title's line: \(mark.frame) beside \(header.frame)")
        picture("panels-stopped")
        tapOnPhone(mark, repeatDiscarded: false)
        let retry = app.buttons["panel-status-phone-tally/retry"]
        XCTAssertTrue(retry.waitForPresence(timeout: 20), app.debugDescription)
        picture("panels-stopped-details")
        tapOnPhone(retry, repeatDiscarded: false)
        XCTAssertTrue(mark.waitForAbsence(timeout: 30), app.debugDescription)
        let retried = try await home("panel-state", method: "GET")
        XCTAssertTrue(retried["stopped"] is NSNull, "Retry lifted the stop on the computer")

        _ = try await home("panel-remove")
        XCTAssertTrue(panelsTab.waitForAbsence(timeout: 20), app.debugDescription)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "selected == true"), object: app.buttons["tab-home"], timeout: 10),
                       .completed, "Home shows once Panels leaves")

        // The captain's answer W3 (c), with no other panel, after the library steps so its page reads only the library
        // the build made: a panel that decides for itself runs out of sight, and the tab counts it only once it says it
        // shows. Its own code says so when the computer writes its store, and the tab leaves when it says not.
        _ = try await home("panel-shy-seed")
        // Its page ran on the phone and said it does not show: the computer heard its word.
        _ = try await home("panel-shy-said-hidden")
        XCTAssertFalse(panelsTab.exists, "A panel that has said it does not show opens no tab")
        _ = try await home("panel-shy-show")
        XCTAssertTrue(panelsTab.waitForPresence(timeout: 30), app.debugDescription)
        try await pressPhoneKey("4", modifiers: .command, in: app)
        XCTAssertTrue(app.buttons["panel-header-phone-shy"].waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(app.webViews.staticTexts["Shy is showing"].waitForPresence(timeout: 30), app.debugDescription)
        _ = try await home("panel-shy-hide")
        XCTAssertTrue(panelsTab.waitForAbsence(timeout: 30), "The tab leaves once its only panel says it does not show")
        _ = try await home("panel-shy-remove")

        // docs/runbooks.md, "Panels": a runbook of the captain's own that is on shows its panel here too, under the
        // runbook's name, and turned off on the computer, its panel and the tab leave.
        _ = try await home("panel-runbook-on")
        XCTAssertTrue(panelsTab.waitForPresence(timeout: 30), app.debugDescription)
        try await pressPhoneKey("4", modifiers: .command, in: app)
        let desk = app.buttons["panel-header-phone-desk-reading"]
        XCTAssertTrue(desk.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(app.webViews.staticTexts["The calm interface"].waitForPresence(timeout: 60), app.debugDescription)
        picture("panels-runbook")
        _ = try await home("panel-runbook-off")
        XCTAssertTrue(panelsTab.waitForAbsence(timeout: 30), "The tab leaves once the runbook is off")

        // INF-6295: the app's own panels the computer shows join the tab, drawn from its own panel code, with no owner
        // word; Tasks and Activity stay their own tabs. A saved rule opens the Automation panel there, and the board's
        // tasks and the feed's lines open no Tasks or Activity panel here.
        _ = try await home("panel-automation-on")
        XCTAssertTrue(panelsTab.waitForPresence(timeout: 30), app.debugDescription)
        try await pressPhoneKey("4", modifiers: .command, in: app)
        let automation = app.buttons["panel-header-automation"]
        XCTAssertTrue(automation.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(automation.label.contains("AUTOMATION"), "Its title: \(automation.label)")
        XCTAssertFalse(automation.label.contains("yours"), "No owner word: \(automation.label)")
        // The panel draws each rule as one row button whose label leads with the rule's name.
        let rule = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Morning summary")).firstMatch
        XCTAssertTrue(rule.waitForPresence(timeout: 60), app.debugDescription)
        XCTAssertFalse(app.buttons["panel-header-now"].exists, "Tasks stays its own tab")
        XCTAssertFalse(app.buttons["panel-header-activity"].exists, "Activity stays its own tab")
        // In light and dark, as the release note's picture pair shows it.
        try await appearances("panels-app-automation", showing: automation)
        // In the wide layout, the sidebar's Panels choice shows for an app panel alone and draws it.
        if phoneTurnedLayout(app) == .wide {
            XCUIDevice.shared.orientation = .landscapeLeft
            let choice = app.otherElements["phone-sidebar"].buttons["Panels"]
            XCTAssertTrue(choice.waitForPresence(timeout: 20), app.debugDescription)
            tapOnPhone(choice, repeatDiscarded: false)
            XCTAssertTrue(rule.waitForPresence(timeout: 60), app.debugDescription)
            picture("panels-ipad-sidebar-automation")
            XCUIDevice.shared.orientation = .portrait
            XCTAssertTrue(panelsTab.waitForPresence(timeout: 20), app.debugDescription)
        }
        _ = try await home("panel-automation-off")
        XCTAssertTrue(panelsTab.waitForAbsence(timeout: 30), "The tab leaves once no rule is saved")
        try await verifyPanelPresses(panelsTab: panelsTab)
    }

    /// Part 2 of the plan for the Batches panel's controls on the phone: the captain asked why the Batches panel on
    /// their phone shows no Start or Pause buttons, and answered "Yes: start, stop, queue, drop and pin from a panel, on
    /// your tap" for task moves. Data: the test home's real core with a batched project whose approved change waits in
    /// line and the Batches runbook on (`panel-batches-seed`), and the desk fixture (tests/fixtures/phone-panels/phone-desk),
    /// granted the computer's notifications setting and task moves, with one task waiting for the captain's word.
    /// Completion: the Batches panel draws Start now and Pause; a tap on Pause makes the computer's record read paused,
    /// names the panel on Activity and shows Resume; a tap on Resume clears it. The desk's change asked as it opened, with
    /// no tap, is answered the desktop's words and leaves notifications on; its tap queues the task, and the task's record names
    /// the Desk panel.
    private func verifyPanelPresses(panelsTab: XCUIElement) async throws {
        _ = try await home("panel-desk-seed")
        XCTAssertTrue(panelsTab.waitForPresence(timeout: 30), app.debugDescription)
        try await pressPhoneKey("4", modifiers: .command, in: app)
        XCTAssertTrue(app.buttons["panel-header-phone-desk"].waitForPresence(timeout: 30), app.debugDescription)

        // No change goes from a panel's page without the captain's own tap: the computer refuses nothing it never heard.
        XCTAssertTrue(app.webViews.staticTexts["Settings granted"].waitForPresence(timeout: 60), app.debugDescription)
        let unasked = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Unasked: ")).firstMatch
        XCTAssertTrue(unasked.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label != %@", "Unasked: "), object: unasked, timeout: 20),
                       .completed, "The desk's unasked change was answered: \(unasked.label)")
        XCTAssertNotEqual(unasked.label, "Unasked: done", "A change with no tap wrote nothing")
        let untouched = try await home("panel-desk-state", method: "GET")
        XCTAssertEqual(untouched["notifications"] as? Bool, true, "Notifications stay on without a tap")

        // A tap on the desk's move queues the waiting task on the computer.
        let queue = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Queue ")).firstMatch
        XCTAssertTrue(queue.waitForPresence(timeout: 30), app.debugDescription)
        tapOnPhone(queue, repeatDiscarded: false)
        XCTAssertTrue(app.webViews.staticTexts["Queued: done"].waitForPresence(timeout: 20), app.debugDescription)
        let queued = try await home("panel-desk-state", method: "GET")
        XCTAssertEqual(queued["startPolicy"] as? String, "when-ready", "The tap queued the task: \(queued)")
        XCTAssertEqual(queued["panel"] as? String, "Desk", "The task's record names the panel the tap came from: \(queued)")
        _ = try await home("panel-desk-remove")
        XCTAssertTrue(panelsTab.waitForAbsence(timeout: 30), "The tab leaves with the desk")

        _ = try await home("panel-batches-seed")
        XCTAssertTrue(panelsTab.waitForPresence(timeout: 60), app.debugDescription)
        try await pressPhoneKey("4", modifiers: .command, in: app)
        XCTAssertTrue(app.buttons["panel-header-batches-panel"].waitForPresence(timeout: 30), app.debugDescription)

        // The Batches panel draws its controls, and Pause and Resume change the computer's own batch record.
        let pause = app.webViews.buttons["Pause"]
        XCTAssertTrue(pause.waitForPresence(timeout: 60), app.debugDescription)
        XCTAssertTrue(app.webViews.buttons["Start now"].exists, app.debugDescription)
        // In light and dark, as the release note's picture pair shows it.
        try await appearances("panels-batches-controls", showing: app.buttons["panel-header-batches-panel"])
        let before = try await home("panel-batches-state", method: "GET")
        XCTAssertTrue(before["paused"] is NSNull, "Nothing paused yet: \(before)")
        tapOnPhone(pause, repeatDiscarded: false)
        let resume = app.webViews.buttons["Resume"]
        XCTAssertTrue(resume.waitForPresence(timeout: 30), app.debugDescription)
        let paused = try await home("panel-batches-state", method: "GET")
        XCTAssertFalse(paused["paused"] is NSNull, "The tap paused the project's batches: \(paused)")
        XCTAssertGreaterThan(paused["namedPanel"] as? Int ?? 0, 0, "Activity names the Batches panel: \(paused)")
        picture("panels-batches-paused")
        tapOnPhone(resume, repeatDiscarded: false)
        XCTAssertTrue(app.webViews.buttons["Pause"].waitForPresence(timeout: 30), app.debugDescription)
        let resumed = try await home("panel-batches-state", method: "GET")
        XCTAssertTrue(resumed["paused"] is NSNull, "Resume cleared the pause: \(resumed)")
        _ = try await home("panel-batches-remove")
        XCTAssertTrue(panelsTab.waitForAbsence(timeout: 30), "The tab leaves once the Batches runbook is off")
    }

    /// INF-3830 piece 3, done when "A panel's title-row buttons draw beside its fold and work", "A card a panel puts up
    /// shows on Home, and its buttons work" and "A panel's tap on a task opens that task's record on the phone". Data: the
    /// test home's real core serves the fixture panel (tests/fixtures/phone-panels/phone-tally) with its note card view,
    /// a title-row button that puts the note up and one that asks the panel, and the test home's seeded task. INF-4241 runs it inside the panels part, on the panel that part drew, rather than
    /// in a part of its own with its own launch and join. Completion:
    /// the asking button reaches the panel's own code once a press and leaves with its body when folded; the note shows
    /// on Home from the button and from the panel's own press, follows a write on the computer to its panel's store while
    /// it shows (INF-4339), counts a second press as a revision and leaves on Hide; the card's tap opens the seeded task's
    /// record on Tasks, and the panel's opens the task.
    private func verifyPanelCards(header: XCUIElement) async throws {
        // The title row: the note button and the asking button beside the fold; a press of the asking one reaches the
        // panel's own code once.
        let note = app.buttons["panel-button-phone-tally-note"]
        let mark = app.buttons["panel-button-phone-tally-mark"]
        XCTAssertTrue(note.waitForPresence(timeout: 20) && mark.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertEqual(note.label, "Open the note")
        picture("panel-title-buttons")
        tapOnPhone(mark, repeatDiscarded: false)
        XCTAssertTrue(app.webViews.staticTexts["Marked 1"].waitForPresence(timeout: 20), app.debugDescription)
        tapOnPhone(header, repeatDiscarded: false)
        XCTAssertTrue(mark.waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertTrue(note.exists, "A button that puts up a card stays while the panel is folded")
        tapOnPhone(header, repeatDiscarded: false)
        XCTAssertTrue(mark.waitForPresence(timeout: 10), app.debugDescription)

        tapOnPhone(note, repeatDiscarded: false)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "selected == true"), object: app.buttons["tab-home"], timeout: 10),
                       .completed, "The note shows on Home")
        let card = app.otherElements["panel-card-phone-tally-note"]
        XCTAssertTrue(card.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(app.staticTexts["Tally note"].exists, app.debugDescription)
        XCTAssertTrue(app.webViews.staticTexts["Note from button"].waitForPresence(timeout: 60), app.debugDescription)
        XCTAssertTrue(app.webViews.staticTexts["Put up 1 times"].exists, app.debugDescription)
        // The note in light and dark, as the release note's picture pair shows it.
        try await appearances("panel-card-home", showing: app.staticTexts["panel-card-title"])

        // INF-4339: the card's page hears the computer's pushes while it shows, as its panel's page does, so a write on
        // the computer to the store it reads reaches it without the card being put up again.
        XCTAssertTrue(app.webViews.staticTexts["Noted 0"].waitForPresence(timeout: 20), app.debugDescription)
        _ = try await home("panel-note")
        XCTAssertTrue(app.webViews.staticTexts["Noted 1"].waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(app.webViews.staticTexts["Put up 1 times"].exists, "The same card, not put up again: \(app.debugDescription)")
        picture("panel-card-hears-push")
        try await verifyPanelCardTyping("upright", card: "panel-card-phone-tally-note")

        tapOnPhone(app.webViews.buttons["Open the record"], repeatDiscarded: false)
        let recordTitle = app.staticTexts["task-record-title"]
        XCTAssertTrue(recordTitle.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertEqual(recordTitle.label, "Check the phone connection")
        picture("panel-opens-record")
        let close = app.buttons["close-record"]
        tapOnPhone(close)
        XCTAssertTrue(close.waitForAbsence(timeout: 10), app.debugDescription)

        try await pressPhoneKey("4", modifiers: .command, in: app)
        tapOnPhone(note, repeatDiscarded: false)
        XCTAssertTrue(app.webViews.staticTexts["Put up 2 times"].waitForPresence(timeout: 60), app.debugDescription)
        tapOnPhone(app.buttons["panel-card-hide"], repeatDiscarded: false)
        XCTAssertTrue(card.waitForAbsence(timeout: 10), app.debugDescription)

        try await pressPhoneKey("4", modifiers: .command, in: app)
        let raise = app.webViews.buttons["Raise a note"]
        XCTAssertTrue(raise.waitForPresence(timeout: 20), app.debugDescription)
        tapOnPhone(raise, repeatDiscarded: false)
        XCTAssertTrue(app.webViews.staticTexts["Note from the panel"].waitForPresence(timeout: 60), app.debugDescription)
        XCTAssertTrue(app.otherElements["panel-card-phone-tally-card-1"].exists, app.debugDescription)
        try await pressPhoneKey("4", modifiers: .command, in: app)
        let openTask = app.webViews.buttons["Open the task"]
        XCTAssertTrue(openTask.waitForPresence(timeout: 20), app.debugDescription)
        tapOnPhone(openTask, repeatDiscarded: false)
        XCTAssertTrue(recordTitle.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertEqual(recordTitle.label, "Check the phone connection")
        tapOnPhone(close)
        XCTAssertTrue(close.waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// INF-4350: a text box in a panel's own card on Home, typed in with the keyboard up, keeps the card's title below the
    /// bar and the box above the keyboard, with the pager and the message box stepped aside as for a computer card's text
    /// box (INF-3468); once the keyboard closes they come back, the message box above the keyboard's place. It fails when
    /// the card cannot shrink to the room the keyboard leaves, as Home's column then lets it overflow centred, its title
    /// under the bar and the message box under the keyboard. `card` names the card's surface (`panel-card-<panel>-<card>`),
    /// whose box is "A reply to the note".
    func verifyPanelCardTyping(_ situation: String, card: String) async throws {
        let field = app.webViews.textFields["A reply to the note"].firstMatch
        XCTAssertTrue(field.waitForPresence(timeout: 20), app.debugDescription)
        var failures: [String] = []
        panelCardFieldProbe("\(situation), before the tap", card: card, field, keyboardExpected: false, into: &failures)
        focusForPhoneTyping(field, in: app)
        field.typeText("Tide")
        panelCardFieldProbe("\(situation), typed", card: card, field, into: &failures)
        XCTAssertEqual(field.value as? String, "Tide", "The box shows what was typed")
        try await dismissKeyboardForProbe()
        panelCardFieldProbe("\(situation), after the keyboard closed", card: card, field, keyboardExpected: false, into: &failures)
        finishKeyboardChecks(failures)
    }

    /// Where a panel's card and its text box sit against the bar's foot and the keyboard's drawn top, from one steady read
    /// of the screen: the card wholly between them, its title below the bar and the box inside the card's room.
    func panelCardFieldProbe(_ situation: String, card: String, _ field: XCUIElement, keyboardExpected: Bool = true,
                             into failures: inout [String]) {
        if keyboardExpected {
            XCTAssertTrue(app.keyboards.firstMatch.waitForPresence(timeout: 10), "\(situation): no keyboard")
        }
        var steady = PhoneSteadyReading<[CGRect]>()
        var look: (field: CGRect, screen: PhoneScreen)?
        let still = NSPredicate { _, _ in
            guard let f = (try? field.snapshot())?.frame, let screen = PhoneScreen(self.app) else { return steady.read(nil) }
            look = (f, screen)
            return steady.read([f] + [screen.first(.keyboard), screen.first(card), screen.first("phone-composer")].map { $0?.frame ?? .null })
        }
        let held = waitForPhonePredicate(still, object: nil, timeout: 10)
        guard let look else {
            failures.append("PANEL CARD FIELD \(situation): the box was never read")
            return
        }
        let screen = look.screen
        let window = screen.first(.window)?.frame ?? .null
        let keyTop = screen.keyboardDrawnTop() ?? window.maxY
        let barFoot = screen.first(.navigationBar)?.frame.maxY ?? window.minY
        let surface = screen.first(card)?.frame ?? .null
        // The card's own title: a panel's card beside it in Home's row has one too.
        let title = screen.all(.staticText) { $0.identifier == "panel-card-title" && surface.contains(CGPoint(x: $0.frame.midX, y: $0.frame.midY)) }
            .first?.frame ?? .null
        let composer = screen.first("phone-composer")
        let f = look.field
        var problems: [String] = []
        if title.isNull { problems.append("its title is not drawn") } else if title.minY < barFoot - 0.5 {
            problems.append(String(format: "its title's top is %.0f pt under the bar", barFoot - title.minY))
        }
        if surface.isNull { problems.append("the card is not drawn") } else {
            if surface.minY < barFoot - 0.5 { problems.append(String(format: "the card's top is %.0f pt under the bar", barFoot - surface.minY)) }
            if surface.maxY > keyTop + 0.5 { problems.append(String(format: "the card's foot is %.0f pt behind the keyboard", surface.maxY - keyTop)) }
            let top = max(surface.minY, barFoot), foot = min(surface.maxY, keyTop)
            if f.minY < top - 0.5 || f.maxY > foot + 0.5 { problems.append("the box is not wholly inside the card's room above the keyboard") }
        }
        // INF-3468, the captain: "hide pager and everything below the card (the main chat input etc) to make more space.
        // they come back when the keyboard gets collapsed".
        let aside = screen.first("phone-composer-aside") != nil, pager = screen.first("card-pager") != nil
        if keyboardExpected {
            if !aside { problems.append("the message box stayed in view") }
            if pager { problems.append("the pager stayed in view") }
            if !((field.value(forKey: "hasKeyboardFocus") as? Bool) ?? false) { problems.append("the box lost the keyboard's focus") }
        } else {
            if aside || composer == nil { problems.append("the message box is not in view") }
            if !pager { problems.append("the pager is not in view") }
        }
        if let composer, composer.frame.maxY > keyTop + 0.5 {
            problems.append(String(format: "the message box is %.0f pt behind the keyboard", composer.frame.maxY - keyTop))
        }
        let line = "PANEL CARD FIELD \(situation): held \(held == .completed) box \(f) card \(surface) title \(title) bar-foot \(barFoot)"
            + " keyboard-top \(keyTop) composer \(composer.map { "\($0.frame)" } ?? "absent") window \(window) -> "
            + (problems.isEmpty ? "in view" : problems.joined(separator: "; "))
        print(line)
        picture("panel card field " + situation)
        if !problems.isEmpty { failures.append(line) }
    }

    /// INF-6295's piece B, the captain's "Build them now as a second piece": `point.draft` and `point.openSettings` work
    /// on the phone for every panel, the captain's own included. Data: the fixture panel's two presses, a draft's words and
    /// Settings' Automation, on the test home's real core. Completion: the draft's words wait unsent in Home's message box,
    /// and Settings opens on Automation, its section's own page with Back.
    private func verifyPanelDraftAndSettings() async throws {
        try await pressPhoneKey("4", modifiers: .command, in: app)
        let draft = app.webViews.buttons["Start a message"]
        XCTAssertTrue(draft.waitForPresence(timeout: 20), app.debugDescription)
        tapOnPhone(draft, repeatDiscarded: false)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "selected == true"), object: app.buttons["tab-home"], timeout: 10),
                       .completed, "The draft starts the message on Home")
        let box = keyboardInput("message-box")
        let drafted = NSPredicate(format: "value == %@", "Tell me about the tally")
        XCTAssertEqual(waitForPhonePredicate(drafted, object: box, timeout: 10), .completed, "\(String(describing: box.value))")
        picture("panel-draft-message")

        try await pressPhoneKey("4", modifiers: .command, in: app)
        let settings = app.webViews.buttons["Open Automation"]
        XCTAssertTrue(settings.waitForPresence(timeout: 20), app.debugDescription)
        tapOnPhone(settings, repeatDiscarded: false)
        let back = app.buttons["phone-settings-back"]
        XCTAssertTrue(back.waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(app.staticTexts["Automation"].waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertFalse(app.buttons["phone-settings-general"].exists, "Settings opens on the section, not its list")
        picture("panel-opens-settings")
        tapOnPhone(app.buttons["close-phone-settings"])
        XCTAssertTrue(app.buttons["close-phone-settings"].waitForAbsence(timeout: 10), app.debugDescription)
    }

    /// INF-10410: a phone that comes back to a computer whose connection started again reads everything again instead
    /// of hearing what it missed, and a panel's store changes come only as those updates. The drawn panel still shows the
    /// tally the computer wrote while the phone was away (41, over the 42 the press left), with no further write.
    /// Completion: the home read the board again (a re-read, not a replay) and the panel shows Tally 41; a press brings
    /// it back to 42 for the steps after.
    func verifyPanelAfterReread(tally: @escaping (Int) -> XCUIElement, add: XCUIElement) async throws {
        _ = try await home("offline")
        _ = try await home("panel-write")
        let before = try await home("routing-state", method: "GET")
        let boardsBefore = try XCTUnwrap(before["readings"] as? [String: Any])["boards"] as? Int
        _ = try await home("online")
        XCTAssertTrue(tally(41).waitForPresence(timeout: 30), app.debugDescription)
        let after = try await home("routing-state", method: "GET")
        let boardsAfter = try XCTUnwrap(after["readings"] as? [String: Any])["boards"] as? Int
        XCTAssertGreaterThan(try XCTUnwrap(boardsAfter), try XCTUnwrap(boardsBefore), "The phone came back with a re-read, not a replay")
        tapOnPhone(add, repeatDiscarded: false)
        XCTAssertTrue(tally(42).waitForPresence(timeout: 20), app.debugDescription)
    }
}
