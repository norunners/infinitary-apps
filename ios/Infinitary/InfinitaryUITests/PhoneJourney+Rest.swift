import XCTest

/// The rest part (scripts/phone-test-plan.ts), which also runs every test no other part names: its tests and the steps
/// only they take.
extension PhoneJourney {
    /// Part 4, the character and past choices: a real held turn with the crew scene inside it, saved-sign-in and
    /// saved-answer choices, past-card context.
    func testCharacterAndPastChoices() async throws {
        try await launchJoined()
        try await verifyConversationCharacter()
        try await verifyReviewedCardChoices()
        try await verifyPastMessageContext()
        try await verifyPhotoReadinessRecovery()
    }

    /// INF-1832: the accepted photo-wait plan ends on positive readiness, never on missing preview alone.
    /// Fixture: this device's actual library photo, read through the same sampler as recovery.
    /// Completion: ordered observations authorize selection, one preview close, or the settled grid only.
    /// Resources: the rest part's disposable simulator/home and imported photo; no real account or signing.
    private func verifyPhotoReadinessRecovery() async throws {
        tab("Home")
        let photos = app.buttons["add-photos"]
        XCTAssertTrue(waitForPhonePress(photos)); tapOnPhone(photos)
        let photo = app.images.matching(NSPredicate(format: "label BEGINSWITH 'Photo, ' OR label BEGINSWITH 'Screenshot, '")).firstMatch
        XCTAssertTrue(photo.waitForPresence(timeout: 10))
        waitForSteadyTarget(photo)
        let reading = try XCTUnwrap(readPhoneTarget(photo))
        XCTAssertNotNil(reading.drawn)
        print("Photo readiness fixture: frame=\(reading.frame), bytes=\(reading.drawn?.count ?? 0)")
        // INF-4241 removed the replay of recorded readings through the readiness rule, which needs no app: every journey
        // that chooses a photo (talk-compose's included) runs the rule on live readings, and this press-and-hold below.
        // Reproduce the picker’s real press-and-hold; the iPad can select instead of opening Preview.
        let since = Date().timeIntervalSince1970 * 1000
        photo.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 1.8)
        let proof = try askPhoneHome("picker-preview", since: since)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in proof.value != nil }, object: nil, timeout: 40), .completed)
        XCTAssertEqual(try proof.answer()["previewed"] as? Bool, true)
        let add = app.buttons.matching(NSPredicate(format: "label == 'Done' OR label == 'Add'")).firstMatch
        let preview = app.otherElements["Preview"]
        var closed = false
        let live = recoverPhonePhoto(selected: { add.exists && add.isEnabled }, preview: { preview.exists },
            target: { readPhoneTarget(photo) }, closedPreview: &closed,
            close: { closePhonePickerPreview(preview, in: self.app) })
        XCTAssertNotNil(live)
        print("Photo readiness live press-and-hold: outcome=\(live?.rawValue ?? "unresolved"), closedPreview=\(closed)")
    }

    /// INF-82: a real Mac conversation, not focus, task traffic or a fabricated listening state, drives the character.
    /// The existing mock holds a genuine first-mate turn; its completion signal returns the empty stage to idle.
    private func verifyConversationCharacter() async throws {
        let fixture = try await home("character-fixture")
        let character = app.otherElements["phone-character"]
        XCTAssertTrue(character.waitForPresence(timeout: 10))
        XCTAssertEqual(character.value as? String, "idle")
        // Start before the real typing and Send journey, not immediately before releasing the held turn.
        // The simulator's first recorded frame otherwise arrives after the working state has finished.
        _ = try await home("capture-conversation-start")
        let input = app.textFields["message-box"]
        focusForPhoneTyping(input, in: app); input.typeText(try XCTUnwrap(fixture["text"] as? String))
        XCTAssertEqual(character.value as? String, "idle", "Typing is not evidence of dictation or listening")
        tapOnPhone(app.buttons["send-message"])
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == 'working'"), object: character, timeout: 20), .completed)
        picture("character-working")
        _ = try await home("capture-stop")
        try await verifySceneContact()
        let finished = try await home("character-finished")
        XCTAssertEqual(finished["busy"] as? Bool, false)
        XCTAssertEqual(finished["held"] as? Int, 0)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == 'idle'"), object: character, timeout: 20), .completed)
        picture("character-finished")
        _ = try await home("capture-stop")
        try await background()
        _ = try await home("scene-current-home")
        app.activate()
        reach("Live", timeout: 20)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == 'idle'"), object: character, timeout: 20), .completed)
    }

    /// INF-1066: an already-running real turn survives a relaunch via its initial snapshot;
    /// an older home sends no unsupported reads and reports unknown until a real activity event.
    /// The crew scene runs between the two, inside the same held turn (`verifyNativeCrewScene`).
    private func verifySceneContact() async throws {
        app.terminate()
        try await launchPhoneApp(app)
        reach("Live", timeout: 20)
        let character = app.otherElements["phone-character"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == 'working'"), object: character, timeout: 20), .completed)
        picture("native-scene-initial-busy")
        // The first mate plays its idle fidgets, the warp among them, only while it is idle (CharacterMachine). A warp
        // moves nothing for its first 0.18 s, so no wait for pace sees one coming: in phone run 44855050050 the iPad
        // rest part found the crew at pace, a warp began, and the tap then landed where it swept the crewmate away.
        // Working through this held turn, the first mate starts no warp while the scene's orbiting crew are tapped.
        try await verifyNativeCrewScene()

        try await background()
        _ = try await home("scene-older-home")
        app.activate()
        reach("Live", timeout: 20)
        XCTAssertEqual(character.value as? String, "Activity unknown")
        let legacy = try await home("scene-observations")
        XCTAssertEqual(legacy["reads"] as? Int, 0, "An older home receives neither new read")
        picture("native-scene-older-home-unknown")
        // The caller finishes this same real held turn and verifies its live idle event before restoring the current home.
    }

    /// INF-1066: actual task records and a paired absent helper supply the desktop-sized scene.
    /// The journey pans by touch, reads richer previews and opens the existing record; both simulator sizes run it.
    /// Its home, model stand-in and recording are disposable. No real sign-in, signing or device is used.
    private func verifyNativeCrewScene() async throws {
        let fixture = try await home("scene-fixture")
        let scene = app.scrollViews["crew-scene"]
        XCTAssertTrue(scene.waitForPresence(timeout: 10))
        let firstID = try XCTUnwrap((fixture["ordinary"] as? [String])?.first)
        let remoteID = try XCTUnwrap(fixture["remote"] as? String)
        let local = app.buttons["crew-task-" + firstID], remote = app.buttons["crew-task-" + remoteID]
        XCTAssertTrue(local.waitForPresence(timeout: 10))
        // INF-1477: the fixture's crew reach the phone one push at a time. On the iPad the home's ring fits the screen,
        // so only the other computer's formation gives Right somewhere to pan, and a Right pressed before it arrives
        // pans nowhere. The scene is whole once it draws that formation and the reviewer, the fixture's last crewmate.
        let reviewer = app.buttons["crew-task-" + (try XCTUnwrap(fixture["review"] as? String))]
        XCTAssertTrue(remote.waitForPresence(timeout: 10), "The other computer's crewmate must reach the scene")
        XCTAssertTrue(reviewer.waitForPresence(timeout: 10), "The fixture's last crewmate must reach the scene")
        let character = app.otherElements["phone-character"]
        let centered = NSPredicate { _, _ in
            abs(character.frame.midX - scene.frame.midX) < 1 && abs(character.frame.midY - scene.frame.midY) < 1
        }
        XCTAssertEqual(waitForPhonePredicate(centered, object: nil, timeout: 10), .completed)
        picture("native-scene-crew-home")
        let fullWidth = character.frame.width
        scene.pinch(withScale: 0.5, velocity: -1)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in character.frame.width < fullWidth - 10 }, object: nil, timeout: 10),
                       .completed, "Pinching reveals more of the scene")
        picture("native-scene-pinched")
        scene.pinch(withScale: 3, velocity: 2)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in abs(character.frame.width - fullWidth) < 1 }, object: nil, timeout: 10),
                       .completed, "Pinching out stops at the opening size")
        // Restore the opening seat before the keyboard pan checks its known starting point.
        try await pressPhoneKey("c", modifiers: [.command, .shift], in: app)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == 'Browsing crew'"), object: scene, timeout: 10), .completed)
        app.typeKey("-", modifierFlags: [])
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in character.frame.width < fullWidth }, object: nil, timeout: 10),
                       .completed, "Minus zooms out while browsing")
        app.typeKey("+", modifierFlags: [])
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in abs(character.frame.width - fullWidth) < 1 }, object: nil, timeout: 10),
                       .completed, "Plus zooms back in while browsing")
        app.typeKey("0", modifierFlags: [])
        XCTAssertEqual(waitForPhonePredicate(centered, object: nil, timeout: 10), .completed)
        try await verifyCrewKeyboard(scene, character: character)
        let computerID = try XCTUnwrap(fixture["computer"] as? String), programID = try XCTUnwrap(fixture["program"] as? String)
        let mark = app.buttons["crew-task-" + computerID + ":" + programID]
        verifyNativeCameraEdges(scene, character: character, mark: mark,
                                programWords: try XCTUnwrap(fixture["programWords"] as? String))
        let summaries = try XCTUnwrap(fixture["summaries"] as? [String: [String: Any]])
        let pace = PhoneOrbitPace(planes: try XCTUnwrap(fixture["orbitPlanes"] as? [[String: Double]]).map {
            .init(speedDegPerSec: try XCTUnwrap($0["speedDegPerSec"]), inclination: try XCTUnwrap($0["inclination"]), node: try XCTUnwrap($0["node"]))
        })
        let orbits = CrewOrbits(orbiting: Set(try XCTUnwrap(fixture["orbiting"] as? [String]).map { "crew-task-" + $0 }), pace: pace)
        XCTAssertEqual(character.value as? String, "working", "The orbiting crew are tapped inside the held turn, so no warp starts")
        _ = try await home("capture-scene-start")
        tapOrbitingCrew(local, in: scene, orbits: orbits)
        XCTAssertTrue(app.otherElements["crew-preview"].waitForPresence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Check harbour marker 1"].exists)
        try await verifyCrewSummary(try XCTUnwrap(summaries[firstID]), picture: "native-scene-task-preview")
        closeCrewSummary()
        // INF-1926: a working crewmate waiting on its checks, and one waiting on the captain, each in the desktop's words.
        for (id, name) in [(try XCTUnwrap(fixture["checks"] as? String), "native-scene-working-preview"),
                           (try XCTUnwrap(fixture["waiting"] as? String), "native-scene-waiting-preview")] {
            let crewmate = app.buttons["crew-task-" + id]
            tapOrbitingCrew(crewmate, in: scene, orbits: orbits)
            // The working summary is the change's hero picture, so it is kept in both appearances.
            try await verifyCrewSummary(try XCTUnwrap(summaries[id]), picture: name, themes: name == "native-scene-working-preview")
            if name == "native-scene-working-preview" {
                try verifyRecordDetails(try XCTUnwrap(summaries[id]), picture: "native-scene-working-record")
            } else {
                closeCrewSummary()
            }
        }
        XCTAssertEqual(character.value as? String, "working", "The held turn lasts through the orbiting taps")
        // A different computer remains a formation beside home, never a pager or a smaller version of every glyph.
        revealCrew(remote, in: scene)
        XCTAssertEqual(remote.value as? String, "Activity unknown")
        picture("native-scene-remote-formation")
        _ = try await home("capture-stop")
        tapOnPhone(remote)
        XCTAssertTrue(app.staticTexts["Read the offshore chart"].waitForPresence(timeout: 10))
        // The Project row names the other computer the task runs on, as the desktop's does.
        try await verifyCrewSummary(try XCTUnwrap(summaries[remoteID]), picture: "native-scene-remote-preview")
        tapOnPhone(app.buttons["open-crew-task"])
        XCTAssertTrue(app.staticTexts["task-record-title"].waitForPresence(timeout: 10))
        XCTAssertEqual(app.staticTexts["task-record-title"].label, "Read the offshore chart")
        picture("native-scene-existing-task-record")
        tapOnPhone(app.buttons["close-record"])
        verifyTapAfterDrag(from: remote, to: app.buttons["crew-task-" + (try XCTUnwrap(fixture["remotePart"] as? String))], in: scene)
        revealCrew(mark, in: scene)
        // INF-1066: the whole 44-point square answers touch, so a tap near its corner, outside the drawn circle, opens it.
        XCTAssertGreaterThanOrEqual(mark.frame.width + 0.001, 44); XCTAssertGreaterThanOrEqual(mark.frame.height + 0.001, 44)
        tapOnPhone(mark.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.1)))
        XCTAssertTrue(app.staticTexts["crew-program-counts"].waitForPresence(timeout: 10))
        XCTAssertEqual(app.staticTexts["crew-program-counts"].label, try XCTUnwrap(fixture["programWords"] as? String))
        try await verifyCrewSummary(try XCTUnwrap(summaries[programID]), picture: "native-scene-program-preview")
        // A running part's key shows that part in the same sheet: here the part another part blocks.
        let secondID = try XCTUnwrap(fixture["second"] as? String), blocked = try XCTUnwrap(summaries[secondID])
        let part = app.otherElements["crew-preview"].buttons[try XCTUnwrap(blocked["key"] as? String)]
        XCTAssertTrue(part.waitForPresence(timeout: 10), "The program's Running row lists the blocked part")
        tapOnPhone(part)
        try await verifyCrewSummary(blocked, picture: "native-scene-blocked-preview")
        try verifyRecordDetails(blocked, picture: "native-scene-blocked-record")
        _ = try await home("scene-stage-finished")
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == 'Program, 0 running parts'"), object: mark, timeout: 10), .completed, app.debugDescription)
        picture("native-scene-between-program-stages")
        try await verifyCrewGrouping()
        _ = try await home("scene-cleanup")
        XCTAssertTrue(remote.waitForAbsence(timeout: 10), "A departed task must leave the scene and its touch targets")
    }

    /// INF-6955's approved plan: the phone's Appearance turns the computer's Group crew animation by project, and the
    /// phone's scene then groups the crew by project as the computer's does. The captain's answers on that plan: the
    /// only project of the person's own with crew sits with the first mate, and the first mate's ring is "named for
    /// the project sitting there, else no name". Data: the scene fixture's two projects on this computer and its
    /// paired, absent computer, whose crewmate stays in that computer's group.
    private func verifyCrewGrouping() async throws {
        if app.otherElements["crew-preview"].exists { closeCrewSummary() }
        let start = try await home("scene-grouping", method: "GET")
        XCTAssertEqual(start["grouping"] as? String, "computer", "The switch starts off")
        let projects = try XCTUnwrap(start["projects"] as? [String: String])
        let ring = app.buttons["crew-computer-home"]
        let harbour = app.buttons["crew-computer-project:" + (try XCTUnwrap(projects["harbour-charts"]))]
        let offshore = app.buttons["crew-computer-project:" + (try XCTUnwrap(projects["offshore-survey"]))]
        XCTAssertTrue(ring.exists, "Grouped by computer, this computer's ring is named beside the other computer's")
        let homeName = ring.label

        let toggle = try openCrewGrouping()
        XCTAssertEqual(toggle.value as? String, "0")
        tapOnPhone(toggle)
        // The computer's setting is read before the switch's verdict, so a switch that stays put says whether the
        // computer heard the tap.
        let turnedOn = waitForPhonePredicate(NSPredicate(format: "value == '1'"), object: toggle, timeout: 10)
        let on = try await home("scene-grouping", method: "GET")
        XCTAssertEqual(on["grouping"] as? String, "project", "The phone's switch turns the computer's own setting")
        XCTAssertEqual(turnedOn, .completed, app.debugDescription)
        picture("native-scene-grouping-switch-on")
        closeCrewGrouping()
        XCTAssertTrue(harbour.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(offshore.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(harbour.label, "harbour-charts")
        XCTAssertEqual(offshore.label, "offshore-survey")
        XCTAssertFalse(ring.exists, "With two projects' crew and no focus, the first mate's ring has no name to press")
        picture("native-scene-grouped-two-projects")

        // docs/crew-orbits.md, "Grouping by project": the middle project is the only one with crew, "else the window's
        // focused project". The phone's own focus (the Filter) picks it as the computer's window focus does, and the
        // other project keeps its group.
        tapOnPhone(app.buttons["project-filter"])
        let offshoreRow = app.buttons["project-filter-" + (try XCTUnwrap(projects["offshore-survey"]))]
        XCTAssertTrue(offshoreRow.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(offshoreRow)
        XCTAssertTrue(offshoreRow.waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertTrue(offshore.waitForAbsence(timeout: 20), "The focused project's crew sit with the first mate\n\(app.debugDescription)")
        XCTAssertTrue(ring.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(ring.label, "offshore-survey", "The first mate's ring takes the focused project's name")
        XCTAssertTrue(harbour.exists, "The other project keeps its own group\n\(app.debugDescription)")
        picture("native-scene-grouped-focused")
        tapOnPhone(app.buttons["project-focus-clear"])
        XCTAssertTrue(app.otherElements["project-focus-row"].waitForAbsence(timeout: 10), app.debugDescription)
        XCTAssertTrue(offshore.waitForPresence(timeout: 20), "At All projects the two projects' crew keep their own groups again")
        XCTAssertTrue(ring.waitForAbsence(timeout: 10), app.debugDescription)

        _ = try await home("scene-one-project")
        XCTAssertTrue(offshore.waitForAbsence(timeout: 20), app.debugDescription)
        XCTAssertTrue(ring.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(ring.label, "harbour-charts", "The only project with crew sits with the first mate and names its ring")
        XCTAssertFalse(harbour.exists)
        picture("native-scene-grouped-one-project")

        let again = try openCrewGrouping()
        tapOnPhone(again)
        let turnedOff = waitForPhonePredicate(NSPredicate(format: "value == '0'"), object: again, timeout: 10)
        let off = try await home("scene-grouping", method: "GET")
        XCTAssertEqual(off["grouping"] as? String, "computer")
        XCTAssertEqual(turnedOff, .completed, app.debugDescription)
        closeCrewGrouping()
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", homeName), object: ring, timeout: 10), .completed)
    }

    private func openCrewGrouping() throws -> XCUIElement {
        tapOnPhone(app.buttons["phone-settings"], repeatDiscarded: false)
        XCTAssertTrue(app.buttons["phone-settings-appearance"].waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(app.buttons["phone-settings-appearance"])
        let toggle = app.switches["phone-crew-grouping"]
        XCTAssertTrue(toggle.waitForPresence(timeout: 10), app.debugDescription)
        if !toggle.isHittable { app.swipeUp() }
        waitForSteadyTarget(toggle)
        return toggle
    }

    private func closeCrewGrouping() {
        let close = app.buttons["close-phone-settings"]
        XCTAssertTrue(close.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(close)
        XCTAssertTrue(close.waitForAbsence(timeout: 10))
    }

    /// INF-8776: the native pinch fits the scene without shrinking touch targets or taking over the iPad sidebar.
    private func verifyNativeCameraEdges(_ scene: XCUIElement, character: XCUIElement, mark: XCUIElement,
                                         programWords: String) {
        let full = character.frame.width
        scene.pinch(withScale: 0.5, velocity: -1)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in character.frame.width < full - 10 }, object: nil, timeout: 10),
                       .completed, "The corner tap runs at a reduced scale")
        XCTAssertFalse(app.otherElements["crew-computer-preview"].exists,
                       "Pinching the stage must not open a computer preview and block the next pan")
        revealCrew(mark, in: scene)
        XCTAssertGreaterThanOrEqual(mark.frame.width + 0.001, 44)
        XCTAssertGreaterThanOrEqual(mark.frame.height + 0.001, 44)
        tapOnPhone(mark.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.1)))
        let counts = app.staticTexts["crew-program-counts"]
        XCTAssertTrue(counts.waitForPresence(timeout: 10))
        XCTAssertEqual(counts.label, programWords)
        picture("native-scene-zoomed-program-corner")
        closeCrewSummary()

        // The former full-size scene already responded to this input, so a stable smaller width is not a no-input pass.
        scene.pinch(withScale: 0.25, velocity: -1)
        scene.pinch(withScale: 0.5, velocity: -1)
        let fitted = character.frame
        XCTAssertGreaterThan(fitted.width, 0)
        XCTAssertLessThan(fitted.width, full - 10)
        // Test native scrolling independently of the pinch clamp. Each axis is checked in both directions because a
        // scene that still overflows can already be at one of its edges.
        scene.swipeLeft(velocity: .slow)
        XCTAssertEqual(character.frame.midX, fitted.midX, accuracy: 1, "The fitted scene has no horizontal overflow to the right")
        scene.swipeRight(velocity: .slow)
        XCTAssertEqual(character.frame.midX, fitted.midX, accuracy: 1, "The fitted scene has no horizontal overflow to the left")
        scene.swipeUp(velocity: .slow)
        XCTAssertEqual(character.frame.midY, fitted.midY, accuracy: 1, "The fitted scene has no vertical overflow below")
        scene.swipeDown(velocity: .slow)
        XCTAssertEqual(character.frame.midY, fitted.midY, accuracy: 1, "The fitted scene has no vertical overflow above")
        scene.pinch(withScale: 0.5, velocity: -1)
        XCTAssertEqual(character.frame.width, fitted.width, accuracy: 1, "A further inward pinch stops at the fitted scale")
        picture("native-scene-pinch-lower-stop")

        let homeName = scene.buttons["crew-computer-home"]
        let computerPreview = app.otherElements["crew-computer-preview"]
        XCTAssertTrue(homeName.isHittable, "The fitted stage shows the home computer name")
        let computerName = homeName.label
        XCTAssertFalse(computerPreview.exists, "The final pinch leaves the computer preview closed before the deliberate tap")
        tapOnPhone(homeName, repeatDiscarded: false)
        XCTAssertTrue(computerPreview.waitForPresence(timeout: 10), "A deliberate name tap still opens the computer preview after pinch")
        XCTAssertTrue(computerPreview.staticTexts[computerName].exists)
        picture("native-scene-computer-preview-after-pinch")
        tapOnPhone(computerPreview.buttons["Close computer preview"])
        XCTAssertTrue(computerPreview.waitForAbsence(timeout: 10))
        restoreNativeCameraSize(scene, character: character, full: full)

        if phoneTurnedLayout(app) == .wide {
            let sidebar = phoneSidebar(app)
            let portrait = scene.frame
            // The crew keeps moving during the held turn, so only the layout can settle after a rotation.
            XCUIDevice.shared.orientation = .landscapeLeft
            app.activate()
            XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in
                sidebar.exists && scene.frame.width > 0 && scene.frame != portrait && scene.frame.minX >= sidebar.frame.maxX
            }, object: nil, timeout: 10), .completed, "The stage moves beside the sidebar in landscape")
            let wide = character.frame.width
            picture("native-scene-sidebar-full")
            scene.pinch(withScale: 0.5, velocity: -1)
            XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in character.frame.width < wide - 10 }, object: nil, timeout: 10),
                           .completed, "Pinch zooms inside the stage beside the sidebar")
            XCTAssertTrue(sidebar.exists)
            XCTAssertGreaterThanOrEqual(scene.frame.minX, sidebar.frame.maxX)
            picture("native-scene-sidebar-pinched")
            let landscape = scene.frame
            XCUIDevice.shared.orientation = .portrait
            app.activate()
            XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in
                !sidebar.exists && scene.frame.width > 0 && scene.frame != landscape
            }, object: nil, timeout: 10), .completed, "The stage returns to the portrait column")
            restoreNativeCameraSize(scene, character: character, full: full)
        }
    }

    private func restoreNativeCameraSize(_ scene: XCUIElement, character: XCUIElement, full: CGFloat) {
        let current = character.frame.width
        guard current > 0 else { return XCTFail("The first mate must be visible before restoring its size") }
        if current < full - 1 { scene.pinch(withScale: (full / current) * 1.25, velocity: 2) }
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in abs(character.frame.width - full) < 1 }, object: nil, timeout: 10),
                       .completed, "The next check starts at full size")
    }

    /// INF-1066 and the project's keyboard rule: browse the same live scene without touching it.
    /// The two simulator sizes own their home and keyboard; success is visible displacement and a real preview.
    private func verifyCrewKeyboard(_ scene: XCUIElement, character: XCUIElement) async throws {
        _ = try await home("capture-scene-keyboard-start")
        // INF-1066: the captain chose visible-result proof for these unmodified keys.
        // Command-Shift-C still needs BackBoard's exact-chord/current-process witness.
        func pressBrowsingKey(_ key: String) throws {
            guard waitForPhonePredicate(NSPredicate(format: "value == 'Browsing crew'"), object: scene, timeout: 10) == .completed else {
                XCTFail("The browsing key was not sent: the scene is not browsing")
                throw NSError(domain: "PhoneKeyboard", code: 4, userInfo: [NSLocalizedDescriptionKey: "Crew browsing is not active"])
            }
            // One actual input, no registration wait, native-focus assumption or retry.
            app.typeKey(key == XCUIKeyboardKey.tab.rawValue ? "\t" : key, modifierFlags: [])
        }
        try await pressPhoneKey("c", modifiers: [.command, .shift], in: app)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == 'Browsing crew'"), object: scene, timeout: 10), .completed,
                       "Browse crew enters the app's browsing mode")
        let originalX = character.frame.midX
        try pressBrowsingKey(XCUIKeyboardKey.rightArrow.rawValue)
        let panResult = waitForPhonePredicate(NSPredicate { _, _ in character.frame.midX < originalX - 1 }, object: nil, timeout: 10)
        XCTAssertEqual(panResult, .completed, "Right pans the actual scene: it reads \(scene.value ?? "no value"), "
                       + "and the first mate moved from x \(originalX) to x \(character.frame.midX)")
        picture("native-scene-keyboard-pan")
        try pressBrowsingKey(XCUIKeyboardKey.leftArrow.rawValue)
        let returnResult = waitForPhonePredicate(NSPredicate { _, _ in abs(character.frame.midX - originalX) < 1 }, object: nil, timeout: 10)
        XCTAssertEqual(returnResult, .completed, "Left returns to the same world point")
        try pressBrowsingKey(XCUIKeyboardKey.tab.rawValue)
        let selectedCrew = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'crew-task-' AND value BEGINSWITH 'Selected, '")).firstMatch
        XCTAssertTrue(selectedCrew.waitForPresence(timeout: 10), "Tab reaches a real crewmate")
        // INF-3631: the first mate's 280-point square hides a crewmate's square from XCTest's hit test while it passes
        // under it. A program's moon on the inner side of its ring rides there, and its ring's turn carries it clear.
        XCTAssertEqual(waitForPhonePredicate(NSPredicate { _, _ in selectedCrew.isHittable }, object: nil, timeout: 20), .completed,
                       "The selected crewmate is visible in the panned scene: \(selectedCrew.frame), scene \(scene.frame)")
        let selectedWords = selectedCrew.label.components(separatedBy: ", ")
        let selectedKey = try XCTUnwrap(selectedWords.first)
        let selectedTitle = selectedWords.dropFirst().joined(separator: ", ")
        picture("native-scene-keyboard-crew-selection")
        try pressBrowsingKey(" ")
        let preview = app.otherElements["crew-preview"]
        XCTAssertTrue(preview.waitForPresence(timeout: 10), "Space opens that crewmate's preview")
        XCTAssertTrue(preview.staticTexts[selectedKey].exists)
        XCTAssertTrue(preview.staticTexts[selectedTitle].exists, "The preview belongs to the crewmate selected by Tab")
        picture("native-scene-keyboard-preview")
        _ = try await home("capture-stop")
        closeCrewSummary()
    }

    /// INF-1926: the open summary says what the desktop's summary says for the same task, the fixture's `summaries`
    /// (tests/helpers/phoneScene.ts). The record's read fills Now; until it answers the row is held open, blank.
    private func verifyCrewSummary(_ want: [String: Any], picture name: String, themes: Bool = false) async throws {
        let preview = app.otherElements["crew-preview"]
        XCTAssertTrue(preview.waitForPresence(timeout: 10), "\(name): the summary sheet opens")
        let task = preview.staticTexts["crew-summary-task"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", try XCTUnwrap(want["task"] as? String)), object: task, timeout: 10),
                       .completed, "\(name): the sheet shows the chosen task, not \(task.label)")
        if let now = want["now"] as? String {
            let shown = preview.staticTexts["crew-summary-now"]
            XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", now), object: shown, timeout: 10), .completed,
                           "\(name): Now reads \(shown.label), the desktop reads \(now)")
        }
        for (field, id) in [("status", "crew-summary-status"), ("project", "crew-summary-project"), ("plan", "crew-summary-plan"),
                            ("model", "crew-summary-model"), ("change", "crew-summary-change"), ("review", "crew-summary-review"),
                            ("priority", "crew-summary-priority")] {
            let shown = preview.staticTexts[id]
            if let words = want[field] as? String, !words.isEmpty {
                XCTAssertEqual(shown.label, words, "\(name): \(field) as the desktop says it")
            } else {
                XCTAssertFalse(shown.exists, "\(name): the desktop shows no \(field)")
            }
        }
        // INF-2528, the captain's direction B: the summary stays short; reasoning, its footnote and the check counts
        // are the task record's.
        for id in ["crew-summary-reasoning", "crew-summary-reason"] {
            XCTAssertFalse(preview.staticTexts[id].exists, "\(name): the summary shows no \(id)")
        }
        // The checks' one state is followed by how long they have run, which moves with the clock.
        if let checks = want["checks"] as? String {
            let shown = preview.staticTexts["crew-summary-checks"].label
            XCTAssertTrue(shown.hasPrefix(checks), "\(name): checks read \(shown), the desktop reads \(checks)")
        } else {
            XCTAssertFalse(preview.staticTexts["crew-summary-checks"].exists, "\(name): the desktop shows no checks")
        }
        for key in want["blocked"] as? [String] ?? [] {
            XCTAssertTrue(preview.otherElements["crew-summary-blocked"].descendants(matching: .any)[key].exists,
                          "\(name): Blocked by names \(key)")
        }
        // INF-2528: Blocked by names keys only; when each wait was recorded is the task record's.
        let blockedWords = preview.otherElements["crew-summary-blocked"].staticTexts.allElementsBoundByIndex.map(\.label)
        XCTAssertFalse(blockedWords.contains { $0.contains("recorded") }, "\(name): Blocked by reads \(blockedWords)")
        if themes { try await appearances(name, showing: task) } else { picture(name) }
    }

    /// INF-2528, the captain's "more details should be shown in the task card, not in the preview": Open task shows
    /// what the summary leaves out - the check counts, the reasoning level and each task it waits on - in the desktop's
    /// words for the same task (`record` and `blocked` in tests/helpers/phoneScene.ts), then the record closes.
    private func verifyRecordDetails(_ want: [String: Any], picture name: String) throws {
        let record = try XCTUnwrap(want["record"] as? [String: Any])
        tapOnPhone(app.buttons["open-crew-task"])
        XCTAssertTrue(app.staticTexts["task-record-title"].waitForPresence(timeout: 10), "\(name): Open task shows the record")
        let checks = app.staticTexts["task-record-checks"], reasoning = app.staticTexts["task-record-reasoning"]
        if let words = record["checks"] as? String {
            XCTAssertTrue(checks.waitForPresence(timeout: 10), "\(name): the record shows the checks")
            XCTAssertTrue(checks.label.contains(words), "\(name): the record's checks read \(checks.label), the desktop reads \(words)")
        } else {
            XCTAssertFalse(checks.exists, "\(name): the desktop's record shows no checks")
        }
        if let words = record["reasoning"] as? String {
            XCTAssertTrue(reasoning.waitForPresence(timeout: 10), "\(name): the record shows the reasoning")
            XCTAssertTrue(reasoning.label.hasPrefix(words), "\(name): the record's reasoning reads \(reasoning.label), the desktop reads \(words)")
        } else {
            XCTAssertFalse(reasoning.exists, "\(name): the desktop's record shows no reasoning")
        }
        // The approved priority plan: the record's top row draws the task's priority mark before its key.
        if let words = want["priority"] as? String {
            let mark = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'task-priority-'")).firstMatch
            XCTAssertTrue(mark.waitForPresence(timeout: 10), "\(name): the record draws the priority mark")
            XCTAssertEqual(mark.label, words, "\(name): the record's mark says the desktop's word")
        }
        // INF-2935, the captain's direction A: the record lists each task it waits on by its key under Waits on, as the
        // Mac's record does.
        for key in want["blocked"] as? [String] ?? [] {
            let waitsOn = app.descendants(matching: .any).matching(identifier: "task-record-waits-on").firstMatch
            XCTAssertTrue(waitsOn.waitForPresence(timeout: 10), "\(name): the record shows what it waits on")
            XCTAssertTrue(waitsOn.descendants(matching: .any).matching(NSPredicate(format: "label == %@", key)).firstMatch.exists,
                          "\(name): Waits on lists \(key)")
        }
        picture(name)
        tapOnPhone(app.buttons["close-record"])
        XCTAssertTrue(app.staticTexts["task-record-title"].waitForAbsence(timeout: 10), "\(name): the record closes")
    }

    /// INF-1926, the captain's "standard sheet interaction": a tap above the sheet closes it, with no close mark.
    /// The tap waits for the sheet to hold still, not the window: the scene shows above the sheet, and through the held
    /// first mate turn it draws the first mate at work, so the window never holds still (phone run 44863171152's iPad).
    private func closeCrewSummary() {
        let preview = app.otherElements["crew-preview"], window = app.windows.firstMatch
        waitForSteadyTarget(preview)
        let screen = window.frame, top = (screen.minY + max(screen.minY, preview.frame.minY - 48)) / 2
        tapOnPhone(window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: (top - screen.minY) / screen.height)), steady: preview)
        XCTAssertTrue(preview.waitForAbsence(timeout: 10), "The crew summary stayed open: \(app.debugDescription)")
    }

    // INF-1399: isHittable also accepts a sliver of a clipped 44-point target, and a touch XCTest then
    // chooses at the scene's clipping edge opens nothing. The target is ready only once its whole frame
    // lies inside the scene's viewport.
    private func crewReadyToTap(_ hittable: Bool, frame: CGRect, in viewport: CGRect) -> Bool {
        hittable && !frame.isEmpty && viewport.contains(frame)
    }

    /// INF-1399: the touch run 40341452314's iPhone rest part made, at the scene's right edge, with the scene
    /// as it stood with and without the Past cards row; it lay inside both frames, and must drag on, not tap.
    func testCrewRevealRejectsRecordedClippingEdge() {
        let target = CGRect(x: 372.6666666666667, y: 392, width: 44, height: 44)
        let recordedTouch = CGPoint(x: 376.83334350585938, y: 414)
        let withoutPast = CGRect(x: 16, y: 137, width: 361, height: 554.3333333333334)
        let withPast = CGRect(x: 16, y: 193, width: 361, height: withoutPast.height - 56)
        for viewport in [withoutPast, withPast] {
            XCTAssertTrue(viewport.contains(recordedTouch))
            XCTAssertTrue(target.contains(recordedTouch))
            XCTAssertFalse(crewReadyToTap(true, frame: target, in: viewport), "The recorded edge must drag on, not tap")
            let centered = target.offsetBy(dx: viewport.midX - target.midX, dy: viewport.midY - target.midY)
            XCTAssertTrue(crewReadyToTap(true, frame: centered, in: viewport))
            XCTAssertFalse(crewReadyToTap(false, frame: centered, in: viewport))
        }
    }

    /// INF-3631, the captain's standing direction to fix a flaky test at its root: phone run 42928811798's iPhone rest
    /// part spent all eight drags on the waiting crewmate while it lay wholly in view under the first mate's square,
    /// which hides it from XCTest's hit test and moves with it on every drag. Diagnostic run 42947550089 read that same
    /// crewmate with the scene unmoved, logged to a tenth of a point: still covered at 16.77 s, carried out from under
    /// the square by its own orbit at 17.27 s, and half past the scene's left edge at 3.03 s.
    func testCrewRevealWaitsForTheOrbitNotADrag() {
        let viewport = CGRect(x: 16, y: 137, width: 361, height: 454.33333333333326)
        func square(_ x: CGFloat, _ y: CGFloat) -> CGRect { CGRect(x: x - 22, y: y - 22, width: 44, height: 44) }
        let covered = square(222.6, 389.0), uncovered = square(233.4, 398.8), edge = square(31.8, 431.3)
        XCTAssertEqual(crewRevealStep(false, frame: covered, in: viewport, orbits: true), .wait,
                       "A drag cannot uncover a crewmate in view, since the first mate moves with it; only its orbit can")
        XCTAssertEqual(crewRevealStep(true, frame: uncovered, in: viewport, orbits: true), .tap)
        guard case .drag(let by) = crewRevealStep(false, frame: edge, in: viewport, orbits: true) else {
            return XCTFail("A crewmate half out of view is dragged into it")
        }
        let moved = edge.offsetBy(dx: by.dx, dy: by.dy)
        XCTAssertLessThan(hypot(moved.midX - viewport.midX, moved.midY - viewport.midY), hypot(edge.midX - viewport.midX, edge.midY - viewport.midY),
                          "The drag carries the crewmate toward the viewport's center")
        // The other computer's crewmate holds still, so INF-1066's drag still answers it: the same run read it in view and
        // not hittable just after its task record closed.
        let remote = CGRect(x: 262.41581476845715, y: 342.1462309710071, width: 44, height: 44)
        guard case .drag = crewRevealStep(false, frame: remote, in: viewport, orbits: false) else {
            return XCTFail("A still crewmate off the scene's center is dragged, as before")
        }
    }

    /// What one look at a crewmate tells `revealCrew` to do next.
    private enum CrewRevealStep: Equatable {
        /// Its whole square is in view and XCTest finds it under its own hit test.
        case tap
        /// Let it move instead of dragging: see `crewRevealStep`.
        case wait
        /// Drag the scene by this much, toward bringing the crewmate's center to the viewport's.
        case drag(CGVector)
    }

    /// INF-3631: a drag moves the first mate together with its orbiting crew, and the first mate's 280-point square, an
    /// accessibility element of its own, hides a crewmate's 44-point square from XCTest's hit test for most of its orbit.
    /// So an orbiting crewmate (`orbits`) wholly in view waits for its orbit, never a drag. A still crewmate already on
    /// the scene's center waits too: a drag that barely moves lands as a tap on whatever is there.
    private func crewRevealStep(_ hittable: Bool, frame: CGRect, in viewport: CGRect, orbits: Bool) -> CrewRevealStep {
        if crewReadyToTap(hittable, frame: frame, in: viewport) { return .tap }
        if frame.contains(CGPoint(x: viewport.midX, y: viewport.midY)) || orbits && !frame.isEmpty && viewport.contains(frame) {
            return .wait
        }
        // A finger drags content the opposite way the viewport travels; stay inside the viewport's inner area.
        let reach = CGVector(dx: viewport.width * 0.4, dy: viewport.height * 0.4)
        return .drag(CGVector(dx: max(-reach.dx, min(reach.dx, viewport.midX - frame.midX)),
                              dy: max(-reach.dy, min(reach.dy, viewport.midY - frame.midY))))
    }

    /// INF-1066: each touch drag moves the scene by the target's current distance from the viewport's center,
    /// read from both frames before the gesture, then holds so no momentum carries it past the target; at most eight.
    /// INF-3631: an orbiting crewmate is read only once the crew ride their orbits at pace, since in a warp it
    /// moves far in the second or so a drag takes. One wholly in view but covered waits for its orbit
    /// to carry it out from under the first mate's square, or out of view. Its waits since the last drag last at most one
    /// turn of the slowest orbit together: watched that long with the scene unmoved, it passes every place on its orbit.
    /// Every look at an orbiting crewmate follows its own wait for pace, a tap's last look included, so `tapOrbitingCrew`
    /// taps where the latest look found it whole in view: see that function for the run that read it before the wait.
    private func revealCrew(_ element: XCUIElement, in scene: XCUIElement, orbits: CrewOrbits? = nil) {
        func look() -> (step: CrewRevealStep, viewport: CGRect, target: CGRect) {
            let viewport = scene.frame, target = element.frame
            return (crewRevealStep(element.isHittable, frame: target, in: viewport, orbits: orbits != nil), viewport, target)
        }
        var tries = 0, watched: TimeInterval = 0
        while tries < 8 {
            if let orbits { awaitOrbitPace(element, in: scene, orbits: orbits, before: "look at") }
            let seen = look()
            print("INF-3631 reveal \(element.identifier): \(seen.step), scene=\(seen.viewport), target=\(seen.target)")
            switch seen.step {
            case .tap:
                print("INF-1399 fully revealed crew: scene=\(seen.viewport), target=\(seen.target)")
                return
            case .wait:
                guard let orbits else {
                    // In phone run 42179127070 a press on the scene's center opened another crewmate's sheet.
                    _ = waitForPhonePredicate(NSPredicate { _, _ in
                        self.crewReadyToTap(element.isHittable, frame: element.frame, in: scene.frame)
                    }, object: nil, timeout: 2)
                    tries += 1
                    continue
                }
                let moved = NSPredicate { _, _ in
                    let viewport = scene.frame, frame = element.frame
                    return self.crewReadyToTap(element.isHittable, frame: frame, in: viewport) || !viewport.contains(frame)
                }
                let began = ProcessInfo.processInfo.systemUptime
                let result = watched < orbits.turn ? waitForPhonePredicate(moved, object: nil, timeout: orbits.turn - watched) : .timedOut
                watched += ProcessInfo.processInfo.systemUptime - began
                guard result == .completed else {
                    return XCTFail("\(element.identifier) stayed in view and covered for a whole turn of its orbit, \(orbits.turn) s, "
                                   + "at \(element.frame) in \(scene.frame): a drag moves the first mate along with it")
                }
            case .drag(let by):
                let start = scene.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
                start.press(forDuration: 0.05, thenDragTo: start.withOffset(by), withVelocity: .slow, thenHoldForDuration: 0.3)
                tries += 1
                watched = 0
            }
        }
        XCTAssertTrue(crewReadyToTap(element.isHittable, frame: element.frame, in: scene.frame), "Continuous panning must bring the whole crewmate inside the scene before tapping")
    }

    /// A tap opens the crewmate under the finger where the tap itself landed, never where a drag before it started.
    /// The other computer is out of reach, so its formation holds still. The drag starts on its crewmate and rests there
    /// past the scroller's touch delay, so the scene hears it land before the scroller takes the touch over; the tap then
    /// goes to that computer's other crewmate. A tap that read the drag's landing opened the held crewmate's sheet, as
    /// taps after panning toward an orbiting crewmate opened another's (phone runs 42091135465 and 42153303451).
    private func verifyTapAfterDrag(from held: XCUIElement, to tapped: XCUIElement, in scene: XCUIElement) {
        revealCrew(held, in: scene)
        waitForSteadyTarget(held)
        let start = held.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let toward: CGFloat = held.frame.midX > scene.frame.midX ? -1 : 1
        start.press(forDuration: 0.5, thenDragTo: start.withOffset(CGVector(dx: toward * 60, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.3)
        // Another drag would land again, so the tapped crewmate must already be in full view.
        XCTAssertTrue(crewReadyToTap(tapped.isHittable, frame: tapped.frame, in: scene.frame),
                      "\(tapped.identifier) must be in full view after the drag: \(tapped.frame) in \(scene.frame)")
        // Each crewmate's label is its key, then its title.
        let title = tapped.label.components(separatedBy: ", ").dropFirst().joined(separator: ", ")
        tapOnPhone(tapped)
        let preview = app.otherElements["crew-preview"], task = preview.staticTexts["crew-summary-task"]
        XCTAssertTrue(preview.waitForPresence(timeout: 10), "A tap after a drag opens the crewmate under the finger")
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", title), object: task, timeout: 10), .completed,
                       "A tap on \(tapped.identifier) after a drag from \(held.identifier) opens \(title), not \(task.label)")
        picture("native-scene-tap-after-drag")
        closeCrewSummary()
    }

    /// INF-2039: the first mate's warp fidget speeds the home crew up five to eleven times, and a crewmate trailing the
    /// target then reaches the point the tap aimed at before the touch lands, and opens its own sheet. So an orbiting
    /// crewmate's tap waits until every orbiting crewmate rides one of the orbits about the first mate at pace, then taps
    /// it at once. That wait cannot see a warp that begins after it, so the journey taps orbiting crew only inside a real
    /// held turn, when the first mate plays no fidget at all (`verifySceneContact`).
    /// That wait comes before the look that finds the crewmate whole in view (`revealCrew`), never after it. Phone run
    /// 44645257220's iPhone rest part found the first crewmate whole in view and only then waited 5.9 s for the crew
    /// to ride at pace; the crewmate's own orbit carried it out of view meanwhile, and the tap went to its center then,
    /// 401 points across, past the scene's right edge at 377, where it opened nothing.
    /// INF-4447: it taps the crewmate's own center, the one point the scene always gives it, since where 44-point squares
    /// overlap a touch goes to the nearer center (`PhoneTouchCell`). XCTest's element tap aims instead at a point where
    /// accessibility's own hit test finds the element, which ignores the nearer center: in phone run 43795880792 that
    /// hit test found the waiting crewmate's center covered, so XCTest aimed at the top-left corner of its square, a
    /// point nearer "Read the harbour soundings", whose sheet opened. The same run aimed the checks crewmate's tap near
    /// its top-right corner. The coordinate reads the crewmate's frame as the touch is synthesized, so it aims where the
    /// crewmate is then.
    private func tapOrbitingCrew(_ crewmate: XCUIElement, in scene: XCUIElement, orbits: CrewOrbits) {
        revealCrew(crewmate, in: scene, orbits: orbits)
        tapOnPhone(crewmate.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)), orbiting: true)
    }

    /// INF-2039: waits until every orbiting crewmate (`orbits.orbiting`, by identifier) rides one of the orbits about the
    /// first mate, their center, no faster than that orbit's own pace, so a reading of `crewmate` stays good for what
    /// follows (`action`). One snapshot of the scene reads them all together.
    private func awaitOrbitPace(_ crewmate: XCUIElement, in scene: XCUIElement, orbits: CrewOrbits, before action: String) {
        var crew = PhoneOrbitPace.Crew(pace: orbits.pace)
        let atPace = NSPredicate { _, _ in
            guard let snapshot = try? scene.snapshot() else { return false }
            var points: [String: CGPoint] = [:], center: CGPoint?
            var pending = [snapshot]
            while let next = pending.popLast() {
                let mid = CGPoint(x: next.frame.midX, y: next.frame.midY)
                if next.identifier == "phone-character" { center = mid }
                if orbits.orbiting.contains(next.identifier) { points[next.identifier] = mid }
                pending += next.children
            }
            guard let center else { return false }
            return crew.read(points, center: center, time: ProcessInfo.processInfo.systemUptime, target: crewmate.identifier)
        }
        // A warp lasts six seconds and lets the crew go home over its release.
        XCTAssertEqual(waitForPhonePredicate(atPace, object: crewmate, timeout: 20), .completed,
                       "The crew never rode their orbits at pace to \(action) \(crewmate): each orbit's last turn, allowance and drift \(crew.unsteady)")
        print("INF-2039 orbiting \(action) at pace: \(crewmate.identifier) with \(crew.watches.count) crewmates read")
    }

    /// INF-499: a saved-sign-in choice reaches the computer; a failed body submits its saved draft honestly.
    private func verifyReviewedCardChoices() async throws {
        let fixture = try await home("review-cards")
        let saved = try XCTUnwrap(fixture["saved"] as? String)
        let fallback = try XCTUnwrap(fixture["fallback"] as? String)
        showCard(saved)
        let useSaved = app.buttons["card-action-saved"]
        reveal(useSaved)
        // INF-621: the failed iPad picture caught the footer before its body drew.
        // A hittable button can still be disabled; wait for the real action gate.
        waitUntilEnabled(useSaved)
        picture("saved-sign-in-choice"); tapOnPhone(useSaved)
        XCTAssertTrue(cardHeading(saved).waitForAbsence(timeout: 10))
        let accepted = try await home("card-state", method: "GET")
        let savedPast = try XCTUnwrap(accepted["saved"] as? [String: Any])
        XCTAssertEqual((savedPast["ending"] as? [String: Any])?["actionId"] as? String, "saved")
        showCard(fallback)
        // A parsed body control can exist before its document's scripts initialize.
        // The native footer's gate is the actual drawn acknowledgement for this page.
        waitUntilEnabled(app.buttons["card-action-keep"])
        let change = app.webViews.buttons["Keep the evening tide"]
        reveal(change); tapOnPhone(change)
        XCTAssertTrue(app.webViews.buttons["Evening tide saved"].waitForPresence(timeout: 10))
        // A completed page away/back witnesses receipt and restoration of the changed native draft.
        _ = try await home("show-saved-past")
        XCTAssertTrue(app.staticTexts["Past"].waitForPresence(timeout: 10)); tapOnPhone(app.buttons["put-aside-card"])
        showCard(fallback)
        let restored = app.webViews.textFields["Harbour note"]
        XCTAssertTrue(restored.waitForPresence(timeout: 10))
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "value == %@", "Evening tide"), object: restored, timeout: 10), .completed)
        // The saved fill arrives before script initialization on a remount, just as on the first mount.
        waitUntilEnabled(app.buttons["card-action-keep"])
        let stall = app.webViews.buttons["Stop the chart"]
        reveal(stall); tapOnPhone(stall)
        XCTAssertTrue(app.buttons["retry-card"].waitForPresence(timeout: 20), app.debugDescription)
        XCTAssertTrue(app.staticTexts["Choices use the last saved answers. Retry to read the card again."].exists)
        _ = try await home("capture-review-start")
        picture("saved-answer-recovery")
        let keep = app.buttons["card-action-keep"]
        reveal(keep); tapOnPhone(keep)
        XCTAssertTrue(cardHeading(fallback).waitForAbsence(timeout: 10))
        let result = try await home("card-state", method: "GET")
        let past = try XCTUnwrap(result["fallback"] as? [String: Any])
        let answers = try XCTUnwrap(past["answers"] as? [[String: Any]])
        XCTAssertEqual(answers.first?["values"] as? [String], ["Evening tide"])
        let calls = try XCTUnwrap(result["calls"] as? [[String: Any]])
        let action = try XCTUnwrap(calls.last { $0["channel"] as? String == "inf:cards:act" })
        let args = try XCTUnwrap(action["args"] as? [Any])
        XCTAssertEqual((args[4] as? [String: Any])?["reading"] as? String, "fallback")
        XCTAssertEqual((args[4] as? [String: Any])?["questionsGap"] as? String, "no-fresh-reading")
        _ = try await home("show-fallback-past")
        XCTAssertTrue(app.staticTexts["Past"].waitForPresence(timeout: 10))
        picture("saved-answer-choice")
        _ = try await home("capture-stop")
        tapOnPhone(app.buttons["put-aside-card"])
    }

    /// INF-499 #3: reading a past card gives the message its history hint, never a current-card hint.
    private func verifyPastMessageContext() async throws {
        let fixture = try await home("context-fixture")
        showCard(try XCTUnwrap(fixture["title"] as? String))
        // INF-4820: the card shows before its body draws, and the body then grows from its 48-point placeholder to its
        // drawn height and carries the reply row under it down, here about 21 points. A tap whose point XCTest read
        // before that move lands where the field was and focuses nothing, though the field read steady twice just
        // before (run 44221469079). So the field is pressed only once the body is revealed at its drawn height.
        XCTAssertTrue(app.webViews.matching(identifier: "card-body").firstMatch.waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()
        // The words left in the card's field go with its Got it to the note's author, as with any other choice.
        let words = try XCTUnwrap(fixture["noteWords"] as? String)
        let reply = app.textFields["card-reply"]
        reveal(reply); focusForPhoneTyping(reply, in: app); reply.typeText(words)
        // INF-2794: the note's own Got it reads it into the past; the corner would only put it aside.
        let gotIt = app.buttons["note-done"]
        XCTAssertTrue(gotIt.waitForPresence(timeout: 10), app.debugDescription)
        // INF-5448's plan: while the reply types, its Got it rests in view under the field (INF-3468), quiet, and a tap on it
        // only puts the keyboard down: the note stays and nothing is sent.
        if app.keyboards.firstMatch.exists {
            XCTAssertTrue(waitForPhonePress(gotIt), "Got it is not in view under the typing reply\n\(app.debugDescription)")
            picture("reply-typing-choice-quiet")
            tapOnPhone(gotIt)
            XCTAssertTrue(app.keyboards.firstMatch.waitForAbsence(timeout: 10), app.debugDescription)
            picture("reply-typing-ended")
            XCTAssertFalse(gotIt.waitForAbsence(timeout: 2), "A tap while the reply typed read the note\n\(app.debugDescription)")
            XCTAssertEqual((reply.value as? String), words, "The words stay in the field")
        }
        reveal(gotIt)
        tapOnPhone(gotIt)
        let read = try await home("context-read")
        XCTAssertEqual(read["captainLines"] as? [String], [words], "Got it carried the field's words to the note's author")
        _ = try await home("show-context-past")
        XCTAssertTrue(app.staticTexts["Past"].waitForPresence(timeout: 10))
        let input = app.textFields["message-box"]
        focusForPhoneTyping(input, in: app); input.typeText(try XCTUnwrap(fixture["text"] as? String))
        tapOnPhone(app.buttons["send-message"])
        let sent = try await home("context-sent")
        let writes = try XCTUnwrap(sent["writes"] as? [[String: Any]])
        let payload = try XCTUnwrap((writes.last?["args"] as? [[String: Any]])?.first)
        XCTAssertEqual(payload["pastCardId"] as? String, fixture["id"] as? String)
        XCTAssertNil(payload["visibleCardId"])
        XCTAssertNil(payload["taskId"])
        picture("message-about-past-card")
        tapOnPhone(app.buttons["put-aside-card"])
        XCTAssertTrue(app.staticTexts["Past"].waitForAbsence(timeout: 10), app.debugDescription)
        showCard(try XCTUnwrap(sent["title"] as? String))
        let writer = app.staticTexts["card-model"]
        XCTAssertTrue(writer.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(writer.label, try XCTUnwrap(sent["writer"] as? String))
        waitForShownBodyRevealed()
        try await appearances("firstmate-card-writer", showing: writer)
    }
}

private struct CrewOrbits {
    let orbiting: Set<String>
    let pace: PhoneOrbitPace
    /// How long the slowest orbit takes to come round once, in seconds.
    var turn: TimeInterval { 360 / (pace.planes.map { abs($0.speedDegPerSec) }.filter { $0 > 0 }.min() ?? .infinity) }
}
