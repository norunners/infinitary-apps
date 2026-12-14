import XCTest

/// The task-files part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// INF-9315's plan, part files-place-phone, as the captain answered it: the phone's task record has the Mac's Files
    /// tab, in the Mac's place (Info, Cards, Files, Activity, Crewmate) with the number of items beside it, and the
    /// Mac's list: one group per card, newest card first, under a link that opens that card; a group's files are a
    /// card's rows with Open, its pictures thumbnails that open the picture viewer, which steps through every picture of
    /// the list, its recordings thumbnails that play, and its sound clips rows with Listen.
    /// Data: one task's two cards (`raiseTaskFiles`, tests/helpers/phoneTaskFiles.ts), each kept and verified as the
    /// host keeps a crewmate's card: the past card holds the letter, the gauge note and two pictures, the open card the
    /// same letter, the repair form, the gauge picture again, a picture of its own, a recording and a sound clip.
    /// Completion: the tab reads 8 in its place; the open card's group comes first with the letter and the form, then the
    /// past card's with only the gauge note, since the letter is listed once by the newest card holding it; the viewer
    /// opens at the pressed picture and steps through the three distinct pictures in the list's order; the recording
    /// plays to its end; Listen plays the clip in a strip that goes when another tab shows; Open shows the letter in the
    /// system viewer; the past card's link shows that card on Home. The same record's Timeline tab (#457) sits after
    /// Info and before Cards and draws the desktop's lanes, and a press on a lane lists its stretches.
    func testTaskFiles() async throws {
        // The check's simulators have no sound device, so a clip keeps its time on the app's stand-in clock.
        app.launchEnvironment["INFINITARY_TEST_SOUND_CLOCK"] = "1"
        try await launchJoined()
        let fixture = try await home("task-files-fixture")
        let newer = try XCTUnwrap(fixture["newer"] as? [String: Any])
        let older = try XCTUnwrap(fixture["older"] as? [String: Any])
        let newerTitle = try XCTUnwrap(newer["title"] as? String)
        let olderTitle = try XCTUnwrap(older["title"] as? String)
        let newerFiles = try XCTUnwrap(newer["files"] as? [String])
        let olderFiles = try XCTUnwrap(older["files"] as? [String])
        let pictures = try XCTUnwrap(fixture["pictures"] as? [String])
        let pictureSize = try XCTUnwrap(fixture["pictureSize"] as? [String: Double])
        let pictureShape = try XCTUnwrap(pictureSize["width"]) / XCTUnwrap(pictureSize["height"])
        let demoCaption = try XCTUnwrap(fixture["demoCaption"] as? String)
        let soundCaption = try XCTUnwrap(fixture["soundCaption"] as? String)
        let count = try XCTUnwrap(fixture["count"] as? Int)

        showCard(newerTitle)
        let taskKey = app.buttons["card-task-key"]
        XCTAssertTrue(taskKey.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(taskKey)
        XCTAssertTrue(app.staticTexts["task-record-title"].waitForPresence(timeout: 10), app.debugDescription)
        let cardsTab = app.buttons["record-tab-cards"]
        XCTAssertTrue(cardsTab.waitForPresence(timeout: 10), app.debugDescription)
        // The record's tabs as they stand, before any Files step: the change's Before and After of the tab strip.
        picture("task-record-tabs")

        // #457's phone part: the Timeline tab sits after Info and before Cards and draws the desktop's lanes on one
        // clock; a press on a lane picks it and lists its stretches.
        let timelineTab = app.buttons["record-tab-timeline"]
        XCTAssertTrue(timelineTab.waitForPresence(timeout: 10), "The record has no Timeline tab\n\(app.debugDescription)")
        XCTAssertEqual(timelineTab.label, "Timeline")
        let beside = ["info", "timeline", "cards"].map { app.buttons["record-tab-\($0)"] }
        XCTAssertEqual(beside.map(\.frame.minX), beside.map(\.frame.minX).sorted(), "The tabs run Info, Timeline, Cards")
        tapOnPhone(timelineTab)
        let timeline = app.descendants(matching: .any).matching(identifier: "task-timeline").firstMatch
        XCTAssertTrue(timeline.waitForPresence(timeout: 10), app.debugDescription)
        let lanes = ["working", "checks", "review", "waiting-on-you", "waiting-in-line", "merging", "nothing-recorded"]
            .map { app.buttons["task-time-lane-\($0)"] }.filter(\.exists)
        XCTAssertFalse(lanes.isEmpty, app.debugDescription)
        XCTAssertEqual(lanes.map(\.frame.minY), lanes.map(\.frame.minY).sorted(), "The lanes run in the Mac's order")
        try await appearances("task-timeline", showing: timeline)
        tapOnPhone(lanes[0])
        XCTAssertTrue(app.descendants(matching: .any)["task-time-stretches"].waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(lanes[0].isSelected, app.debugDescription)
        picture("task-timeline-picked")

        // The tab sits after Cards and before Activity, its count beside its name.
        let filesTab = app.buttons["record-tab-files"]
        XCTAssertTrue(filesTab.waitForPresence(timeout: 10), "The record has no Files tab\n\(app.debugDescription)")
        XCTAssertEqual(filesTab.label, "Files")
        XCTAssertEqual(filesTab.value as? String, "\(count)")
        let order = ["info", "cards", "files", "activity", "crewmate"].map { app.buttons["record-tab-\($0)"] }
        XCTAssertTrue(order.allSatisfy(\.exists), app.debugDescription)
        XCTAssertEqual(order.map(\.frame.minX), order.map(\.frame.minX).sorted(), "The tabs run Info, Cards, Files, Activity, Crewmate")
        tapOnPhone(filesTab)

        // One group per card, newest first, each under its card's link.
        let list = app.descendants(matching: .any).matching(identifier: "task-files").firstMatch
        XCTAssertTrue(list.waitForPresence(timeout: 10), app.debugDescription)
        let groups = app.descendants(matching: .any).matching(identifier: "task-files-card")
        XCTAssertEqual(groups.count, 2, app.debugDescription)
        let links = app.buttons.matching(identifier: "task-files-card-link").allElementsBoundByIndex.map(\.label)
        XCTAssertEqual(links, [newerTitle, olderTitle])
        let lines = { (group: XCUIElement) in group.staticTexts.matching(identifier: "card-file-line").allElementsBoundByIndex.map(\.label) }
        XCTAssertEqual(lines(groups.element(boundBy: 0)), newerFiles, "The open card lists the letter and the form")
        XCTAssertEqual(lines(groups.element(boundBy: 1)), olderFiles, "The past card lists only what the open card does not")
        let thumbs = app.buttons.matching(identifier: "task-files-picture").allElementsBoundByIndex.map(\.label)
        XCTAssertEqual(thumbs, pictures.map { "Open picture: \($0)" })
        let recording = app.buttons["task-files-recording"]
        XCTAssertEqual(recording.label, "Play recording: \(demoCaption)")
        let clip = app.descendants(matching: .any).matching(identifier: "task-files-sound").firstMatch
        XCTAssertTrue(clip.staticTexts[soundCaption].exists, app.debugDescription)
        try await appearances("task-files", showing: list)

        // The first picture opens the viewer, whose arrows step through the list's three pictures in order.
        let firstPicture = app.buttons.matching(identifier: "task-files-picture").element(boundBy: 0)
        revealInRecord(firstPicture); tapOnPhone(firstPicture)
        let viewer = app.webViews["card-picture"]
        XCTAssertTrue(viewer.waitForPresence(timeout: 10), app.debugDescription)
        let next = app.buttons["Next picture"]
        for (place, alt) in pictures.enumerated() {
            XCTAssertTrue(app.staticTexts[alt].waitForPresence(timeout: 10), "Picture \(place + 1) is not \(alt)\n\(app.debugDescription)")
            // The viewer's page names every picture alike (CardMediaView), so a drawn picture shows in its drawn shape.
            let drawn = viewer.images["Card picture"]
            XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in
                guard drawn.exists, drawn.frame.width > 0, drawn.frame.height > 0 else { return false }
                return abs(drawn.frame.width / drawn.frame.height - pictureShape) < 0.03 * pictureShape
            }, object: nil, timeout: 20), .completed, "The viewer does not draw picture \(place + 1), \(alt)\n\(app.debugDescription)")
            if place == 0 { waitForSteadyTarget(app.buttons["Done"]); picture("task-files-picture-viewer") }
            if place < pictures.count - 1 { tapOnPhone(next) }
        }
        XCTAssertFalse(next.isEnabled, "The last picture of the list has no next one")
        tapOnPhone(app.buttons["Done"])
        XCTAssertTrue(app.webViews["card-picture"].waitForAbsence(timeout: 10), app.debugDescription)

        // The recording plays to its end.
        revealInRecord(recording); tapOnPhone(recording)
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "card-recording").firstMatch.waitForPresence(timeout: 10),
                      app.debugDescription)
        XCTAssertTrue(app.staticTexts["recording-finished"].waitForPresence(timeout: 15), app.debugDescription)
        tapOnPhone(app.buttons["Done"])
        XCTAssertTrue(app.staticTexts["recording-finished"].waitForAbsence(timeout: 10), app.debugDescription)

        // Listen plays the clip in a strip under its row; showing another tab stops it.
        let listen = clip.buttons["task-files-listen"]
        revealInRecord(listen); tapOnPhone(listen)
        let toggle = app.buttons["card-sound-toggle"]
        XCTAssertTrue(toggle.waitForPresence(timeout: 15), app.debugDescription)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in toggle.label == "Pause" }, object: nil, timeout: 15), .completed,
                       "Listen plays the clip: \(app.debugDescription)")
        picture("task-files-sound")
        tapOnPhone(app.buttons["record-tab-info"])
        XCTAssertTrue(toggle.waitForAbsence(timeout: 10), "The clip outlived its tab\n\(app.debugDescription)")
        tapOnPhone(filesTab)
        XCTAssertTrue(list.waitForPresence(timeout: 10), app.debugDescription)

        // Open shows the letter in the system viewer (cards-files proves its Share and its copy).
        let viewerClose = app.buttons.matching(NSPredicate(format: "identifier == 'close' OR label == 'close'")).firstMatch
        let letter = groups.element(boundBy: 0).otherElements.matching(identifier: "card-file-row").element(boundBy: 0)
        let open = letter.buttons["card-file-open"]
        revealInRecord(open); tapOnPhone(open)
        XCTAssertTrue(viewerClose.waitForPresence(timeout: 30), app.debugDescription)
        let words = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "The heating in flat 4")).firstMatch
        XCTAssertTrue(words.waitForPresence(timeout: 20), "The viewer does not show the letter\n\(app.debugDescription)")
        picture("task-files-file-viewer")
        tapOnPhone(viewerClose)
        XCTAssertTrue(viewerClose.waitForAbsence(timeout: 10), app.debugDescription)

        // The past card's link shows that card on Home, as its Cards row does.
        let olderLink = app.buttons.matching(identifier: "task-files-card-link").element(boundBy: 1)
        revealInRecord(olderLink); tapOnPhone(olderLink)
        XCTAssertTrue(cardHeading(olderTitle).waitForPresence(timeout: 20), app.debugDescription)
    }

    /// The record scrolls in its own scroller, not the card's, so `reveal` cannot reach into it: this drags the scroller
    /// holding the Files list until `element` can be pressed, by its own frame against the screen's middle.
    private func revealInRecord(_ element: XCUIElement) {
        let scroll = app.scrollViews.containing(.any, identifier: "task-files").firstMatch
        for _ in 0..<6 where !(element.exists && element.isHittable) {
            if element.exists && element.frame.midY < app.frame.midY { scroll.swipeDown() } else { scroll.swipeUp() }
        }
        XCTAssertTrue(element.isHittable, app.debugDescription)
    }
}
