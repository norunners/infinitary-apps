import Foundation
import Testing
@testable import InfinitaryKit

/// INF-3830 piece 2 (done when: "each panel draws ... in the computer's order"): the phone's Panels column reads the
/// computer's rails left top to right bottom. These replay the desktop's own `arrangePanels` over the same layouts,
/// which scripts/generate-phone-scene.ts records, and check the list the column draws and the library's pins.
struct PhonePanelsTests {
    private struct Reading: Decodable {
        struct Panel: Decodable { let id: String; let preferred: PhonePanel.Placement; let order: Int }
        let name: String
        let layout: PhonePanelLayout
        let panels: [Panel]
        let column: [String]
    }

    private func readings() throws -> [Reading] {
        let url = try #require(Bundle.module.url(forResource: "PhonePanelOrder.generated", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode([Reading].self, from: Data(contentsOf: url))
    }

    @Test func theColumnReadsAsTheComputersRails() throws {
        let all = try readings()
        #expect(all.count == 6)
        for reading in all {
            let known = Set(reading.panels.map(\.id))
            let column = PhonePanelOrder.column(reading.layout, reading.panels.map {
                PhonePanelOrder.Panel(id: $0.id, preferred: $0.preferred, order: $0.order)
            }).filter(known.contains)
            #expect(column == reading.column, "\(reading.name)")
        }
    }

    /// INF-12223's phone piece, the captain's "only related panels would show": the desktop's own reading of which panels
    /// its rails keep under a project focus (`panelShowsIn` and `offForFocus`, src/shared/panelProjects.ts).
    private struct ProjectsReading: Decodable {
        struct Case: Decodable { let hidden: Bool; let projects: [String]?; let focus: String?; let shows: Bool }
        struct Panel: Decodable { let id: String; let preferred: PhonePanel.Placement; let order: Int }
        struct Column: Decodable { let focus: String?; let column: [String] }
        let rule: [Case]
        let layout: PhonePanelLayout
        let panels: [Panel]
        let columns: [Column]
    }

    private func projectsReading() throws -> ProjectsReading {
        let url = try #require(Bundle.module.url(forResource: "PhonePanelProjects.generated", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode(ProjectsReading.self, from: Data(contentsOf: url))
    }

    /// Every case of hidden, a panel's projects (none for All projects, one, two, or an archived project's) and the focus
    /// (All projects or one of three projects) reads as the desktop's rule reads it.
    @Test func aPanelShowsUnderAFocusAsOnTheComputer() throws {
        let rule = try projectsReading().rule
        #expect(rule.count == 40)
        for reading in rule {
            #expect(PhonePanelOrder.showsIn(hidden: reading.hidden, projects: reading.projects, focus: reading.focus) == reading.shows,
                    "hidden \(reading.hidden), projects \(reading.projects ?? []), focus \(reading.focus ?? "All projects")")
        }
    }

    /// One layout of the computer's, with its panels' projects, read as the column under each focus: a panel set to other
    /// projects leaves, a panel on All projects stays, a hidden panel stays out, and the rest keep the rails' order.
    @Test func theColumnUnderAFocusReadsAsTheComputersRails() throws {
        let reading = try projectsReading()
        #expect(reading.columns.count == 4)
        let listed = PhoneJSON.object(["extensions": .array(try reading.panels.map { entry in
            guard case .object(var fields) = try panel(entry.id, order: entry.order) else { throw PhonePanelFailure.unreadable }
            fields["placement"] = .object(["x": .string(entry.preferred.x), "y": .string(entry.preferred.y)])
            return .object(fields)
        })])
        let shown = PhonePanelOrder.shown(PhonePanelList.decode(listed), layout: reading.layout)
        for column in reading.columns {
            #expect(PhonePanelOrder.inFocus(shown, layout: reading.layout, focus: column.focus).map(\.id) == column.column,
                    "focus \(column.focus ?? "All projects")")
        }
    }

    private func panel(_ id: String, present: Bool = true, built: Bool = true, by: String? = nil, order: Int = 100) throws -> PhoneJSON {
        try PhoneJSON.read([
            "id": id, "source": by == nil ? "personal" : "installed", "by": by ?? NSNull(), "title": id.capitalized,
            "placement": ["x": "left", "y": "top"], "order": order, "size": "content", "present": present, "ownPresence": false,
            "moves": false, "running": false, "reads": ["tasks.board"], "sql": [], "panel": NSNull(),
            "frame": built ? ["version": "0123456789abcdef"] : NSNull(), "cardViews": [], "cards": [:], "header": [], "commands": [],
            "server": NSNull(), "error": NSNull(),
        ] as [String: Any])
    }

    @Test func theColumnDrawsWhatARailWouldDraw() throws {
        let snapshot = PhoneJSON.object(["extensions": .array([
            try panel("tokens", order: 2), try panel("absent", present: false), try panel("broken", built: false),
            try panel("hidden"), try panel("reviews", by: "Review Desk", order: 1), .object(["id": .string("unreadable")]),
        ])])
        let layout = PhonePanelLayout(hiddenPanels: ["hidden": true])
        let shown = PhonePanelOrder.shown(PhonePanelList.decode(snapshot), layout: layout)
        #expect(shown.map(\.id) == ["reviews", "tokens"])
        // The captain, on the panel status mark: remove the "yours" label; only an added panel names its maker.
        #expect(shown.map(\.owner) == ["Review Desk", nil])
        #expect(shown.map(\.filesSource) == ["installed", "yours"])
    }

    /// The captain's own panel as the computer lists it with everything its status mark can say, in the desktop's words
    /// (`PersonalExtensionView`): the mark reads stopped work first, then failing reads, a call waiting on them, paused
    /// work and a call they turned down, as the desktop's `panelStatusSections` orders them.
    @Test func theStatusMarkSaysTheMostUrgentFirst() throws {
        let entry = try PhoneJSON.read([
            "id": "tokens", "source": "personal", "by": NSNull(), "title": "Tokens",
            "placement": ["x": "left", "y": "top"], "order": 100, "size": "content", "present": true, "ownPresence": false,
            "moves": false, "running": false, "reads": [], "sql": [], "panel": NSNull(),
            "frame": ["version": "0123456789abcdef"], "cardViews": [], "cards": [:], "header": [], "commands": [],
            "server": NSNull(), "error": NSNull(),
            "integrationAsks": [
                ["integration": "int-1", "place": "GitHub", "action": "list_pulls", "label": "Read from GitHub", "state": "declined"],
                ["integration": "int-2", "place": "Linear", "action": "issues", "label": "Read issues", "state": "asking"],
            ],
            "paused": ["api": 1, "serves": [2], "asked": false],
            "failing": [[
                "read": ["kind": "background", "task": "usage"], "since": "2026-11-24T09:00:00.000Z", "tries": 6,
                "answer": "Error: 429 Too Many Requests: rate limit reached for this hour", "asked": false,
            ]],
            "stopped": ["reason": "unresponsive", "at": "2026-11-24T10:00:00.000Z", "version": "abc"],
        ] as [String: Any])
        let decoded = try #require(PhonePanelList.decode(.object(["extensions": .array([entry])])).first)
        #expect(decoded.statusSections.map(\.key) == ["stopped", "failing", "asking", "paused", "declined"])
        #expect(decoded.statusSections.map(\.tone) == ["warn", "warn", "captain", "idle", "idle"])
        guard case .failing(let rows) = decoded.statusSections[1] else { Issue.record("no failing section"); return }
        #expect(rows.first?.read.task == "usage")
        #expect(rows.first?.tries == 6)
        // A panel the computer says nothing about draws no mark.
        #expect(try #require(PhonePanelList.decode(.object(["extensions": .array([try panel("quiet")])])).first).statusSections.isEmpty)
    }

    /// The desktop's `framedCode` shows paused only while no task builds the panel; the phone holds it back the same way.
    @Test func aPausedPanelATaskIsBuildingShowsNoPausedSection() throws {
        guard case .object(var entry) = try panel("building") else { Issue.record("no panel"); return }
        entry["paused"] = try PhoneJSON.read(["api": 1, "serves": [2], "asked": false] as [String: Any])
        entry["running"] = .bool(true)
        let building = try #require(PhonePanelList.decode(.object(["extensions": .array([.object(entry)])])).first)
        #expect(building.statusSections.isEmpty)
        entry["running"] = .bool(false)
        let idle = try #require(PhonePanelList.decode(.object(["extensions": .array([.object(entry)])])).first)
        #expect(idle.statusSections.map(\.key) == ["paused"])
    }

    @Test func aLibraryFileThatFailsItsPinIsRefused() throws {
        let good = Data("export const a = 1;".utf8)
        let answer = { (pin: String) in PhoneJSON.object(["version": .string("1.0.0"), "files": .array([.object([
            "path": .string("boot.mjs"), "integrity": .string(pin), "data": .string(good.base64EncodedString()),
        ])])]) }
        let library = try PhonePanelLibrary.read(answer(PhonePanelFile.pin(good)), version: "1.0.0")
        #expect(library.files["boot.mjs"]?.data == good)
        #expect(throws: PhonePanelFailure.integrity) { try PhonePanelLibrary.read(answer(PhonePanelFile.pin(Data("other".utf8))), version: "1.0.0") }
        #expect(throws: PhonePanelFailure.notServed) { try PhonePanelLibrary.read(.null, version: "1.0.0") }

        let caches = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: caches) }
        try library.save(in: caches)
        #expect(PhonePanelLibrary.load(from: caches, version: "1.0.0")?.files == library.files)
        let kept = PhonePanelLibrary.folder(in: caches, version: "1.0.0").appendingPathComponent("0.bin")
        try Data("tampered".utf8).write(to: kept)
        #expect(PhonePanelLibrary.load(from: caches, version: "1.0.0") == nil)
    }

    /// One entry of `inf:plugins:app-panels` as the computer answers it: no source, maker or presence of its own.
    private func appPanel(_ id: String, title: String, order: Int, actions: [String]? = nil) throws -> PhoneJSON {
        var fields: [String: Any] = [
            "id": id, "title": title, "placement": ["x": "right", "y": "top"], "order": order, "size": "content",
            "ownPresence": id != "activity", "moves": false, "reads": ["tasks.board"], "sql": [], "cardViews": [],
            "cards": [:], "header": [], "frame": ["version": "89abcdef01234567"],
        ]
        if let actions { fields["actions"] = actions }
        return try PhoneJSON.read(fields)
    }

    /// Intent: part 2 of the approved plan for the Batches panel's controls on the phone (the captain asked why the
    /// Batches panel on their phone shows no Start or Pause buttons): the phone reads each panel's granted settings from
    /// both lists, hands a page only those that live with the first mate, and none from a computer that does not take a
    /// panel's change from a view, from one whose list names no grant, or while this phone may only read.
    @Test func aPanelsPageIsHandedOnlyTheSharedSettingsItWasGranted() throws {
        // The Batches panel's manifest grants these two; theme is a window's own and start-at-login the computer's own.
        let granted = ["project-batch-control", "project-batch-answer", "theme", "start-at-login"]
        let app = PhoneAppPanelList.decode(.object(["panels": .array([
            try appPanel("batches-panel", title: "Batches", order: 50, actions: granted),
        ])]))
        let batches = try #require(app.first)
        #expect(batches.actions == granted)
        #expect(batches.grantedChanges(on: true) == ["project-batch-control", "project-batch-answer"])
        #expect(batches.grantedChanges(on: false) == [])

        var listed = try panel("look")
        if case .object(var fields) = listed { fields["actions"] = .array(granted.map(PhoneJSON.string)); listed = .object(fields) }
        let personal = try #require(PhonePanelList.decode(.object(["extensions": .array([listed])])).first)
        #expect(personal.grantedChanges(on: true) == ["project-batch-control", "project-batch-answer"])

        // An older computer lists no grant: its panels draw without a single setting to change.
        let older = try #require(PhoneAppPanelList.decode(.object(["panels": .array([
            try appPanel("batches-panel", title: "Batches", order: 50),
        ])])).first)
        #expect(older.actions == nil)
        #expect(older.grantedChanges(on: true) == [])
    }

    /// The captain, on INF-6295: show the built-in panels on the Panels tab "unless there's a dedicated native tab for
    /// it (tasks, activities)".
    @Test func theAppsOwnPanelsJoinTheColumnButTheOnesDrawnAsTabs() throws {
        let answer = PhoneJSON.object(["panels": .array([
            try appPanel("activity", title: "Activity", order: 10), try appPanel("now", title: "Tasks", order: 20),
            try appPanel("automation", title: "Automation", order: 40), try appPanel("batches-panel", title: "Batches", order: 50),
            try appPanel("tokens", title: "Tokens", order: 60),
        ])])
        let personal = PhonePanelList.decode(.object(["extensions": .array([try panel("tokens")])]))
        let app = PhoneAppPanelList.decode(answer, besides: personal)
        #expect(app.map(\.id) == ["automation", "batches-panel"])
        #expect(app.allSatisfy { $0.isApp && $0.owner == nil && $0.filesSource == "app" && $0.present })
    }

    @Test func anAppPanelsFilesAreCheckedAgainstTheirPinsWhenReadAndWhenKept() throws {
        let panel = Data("export default () => null;".utf8), cards = Data("export default {};".utf8)
        let answer = { (cardsPin: String) in PhoneJSON.object(["builtFor": .string("1.0.0"), "files": .array([
            .object(["path": .string("panel.mjs"), "integrity": .string(PhonePanelFile.pin(panel)), "data": .string(panel.base64EncodedString())]),
            .object(["path": .string("cards.mjs"), "integrity": .string(cardsPin), "data": .string(cards.base64EncodedString())]),
        ])]) }
        let files = try PhonePanelFiles.readPinned(answer(PhonePanelFile.pin(cards)))
        #expect(files.builtFor == "1.0.0")
        #expect(files.files["cards.mjs"]?.data == cards)
        #expect(throws: PhonePanelFailure.integrity) { try PhonePanelFiles.readPinned(answer(PhonePanelFile.pin(panel))) }
        #expect(throws: PhonePanelFailure.notServed) { try PhonePanelFiles.readPinned(.null) }

        // Kept on the device by panel and version, and refused when a kept file no longer matches its pin.
        let caches = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: caches) }
        let folder = PhonePanelFiles.folder(in: caches, app: "knowledge", version: "89abcdef01234567")
        try files.save(in: folder)
        let kept = try #require(PhonePanelFiles.load(from: folder))
        #expect(kept.builtFor == "1.0.0")
        #expect(kept.files == files.files)
        let cardsFile = try #require(FileManager.default.contentsOfDirectory(atPath: folder.path).sorted().first { $0.hasSuffix(".bin") })
        try Data("tampered".utf8).write(to: folder.appendingPathComponent(cardsFile))
        #expect(PhonePanelFiles.load(from: folder) == nil)
    }
}
