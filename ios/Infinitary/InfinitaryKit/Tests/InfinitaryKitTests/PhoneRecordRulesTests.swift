import Foundation
import Testing
@testable import InfinitaryKit

/// INF-2935 (INF-2928 piece 2, the captain's direction A): the phone's task record follows the Mac's. These replay the
/// desktop record's own reading of one task in each state it draws (`recordBarOf`, `recordPillToneOf`, the record's
/// status reason and why a start could not begin from `recordStartOf`, `taskTabsOf`, `recordAttentionOf`,
/// `recordClosedLineOf`, the fold under the goal, Drop task's question and `crewStateOf`), which
/// scripts/generate-phone-scene.ts records, so the phone's record says and offers what the Mac's does for the same task.
struct PhoneRecordRulesTests {
    private struct Fixture: Decodable { let now: Double; let cases: [Case] }
    private struct Case: Decodable {
        let name: String
        let row: PhoneTask
        let live: PhoneCrewLive?
        let bar: Bar?
        let pillTone: String
        let status: Status
        let notice: String?
        let tabs: [Tab]
        let files: Files
        let crew: String
        let attention: Attention?
        let closed: String?
        let fold: String?
        let asks: [String]
        let drop: Drop?
    }
    private struct Bar: Decodable { let end: String?; let next: String?; let blocked: Bool }
    private struct Status: Decodable { let mark: String; let word: String; let reason: String }
    private struct Tab: Decodable { let kind: String; let label: String; let count: Int? }
    /// `taskFilesOf`'s list: each item by its identity, a file by its id and the rest by their served copy, beside the
    /// card that names it.
    private struct Files: Decodable { let files: [Item]; let pictures: [Item]; let recordings: [Item]; let sounds: [Item]; let count: Int }
    private struct Item: Decodable, Equatable { var id: String? = nil; var src: String? = nil; let card: String }
    private struct Attention: Decodable { let title: String; let guidance: String; let urgent: Bool; let danger: Bool }
    private struct Drop: Decodable { let refusal: String?; let question: String? }

    private func fixture() throws -> Fixture {
        let url = try #require(Bundle.module.url(forResource: "PhoneTaskRecord.generated", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
    }

    @Test func theRecordReadsAsTheMacsRecord() throws {
        let recorded = try fixture()
        #expect(recorded.cases.count > 30)
        for reading in recorded.cases {
            let task = reading.row
            let name = reading.name
            let bar = PhoneRecord.bar(task)
            #expect(bar?.end?.rawValue == reading.bar?.end, "\(name): the bar's end")
            #expect(bar?.next?.rawValue == reading.bar?.next, "\(name): the bar's next step")
            #expect(bar?.blocked == reading.bar?.blocked, "\(name): whether the next step waits")
            #expect(PhoneRecord.pillTone(task) == reading.pillTone, "\(name): the pill's tone")
            let status = PhoneRecord.status(task, now: recorded.now)
            #expect(status.mark == reading.status.mark && status.word == reading.status.word, "\(name): the pill")
            #expect(status.reason == reading.status.reason, "\(name): the reason beside the pill")
            #expect(PhoneRecord.startNotice(task) == reading.notice, "\(name): why the start could not begin, in the bar")
            let tabs = PhoneRecord.tabs(task)
            #expect(tabs.map(\.id) == reading.tabs.map(\.kind), "\(name): the tabs")
            #expect(tabs.map(\.label) == reading.tabs.map(\.label), "\(name): the tabs' words")
            for (tab, want) in zip(tabs, reading.tabs) where want.count != nil {
                #expect(tab.count == want.count, "\(name): the \(want.label) tab's count")
            }
            // INF-9315's plan, part files-place-phone: the Files tab lists what the Mac's does, in its order, each item
            // named by the card the Mac names, and groups it by card newest first.
            let list = PhoneTaskFiles.list(task.cards ?? [])
            #expect(list.files.map { Item(id: $0.item.id, card: $0.card.id) } == reading.files.files, "\(name): the Files tab's files")
            #expect(list.pictures.map { Item(src: $0.item.src, card: $0.card.id) } == reading.files.pictures, "\(name): its pictures")
            #expect(list.recordings.map { Item(src: $0.item.src, card: $0.card.id) } == reading.files.recordings, "\(name): its recordings")
            #expect(list.sounds.map { Item(src: $0.item.src, card: $0.card.id) } == reading.files.sounds, "\(name): its sound clips")
            #expect(list.count == reading.files.count, "\(name): how many it lists")
            let named = Set((reading.files.files + reading.files.pictures + reading.files.recordings + reading.files.sounds).map(\.card))
            let groups = PhoneTaskFiles.groups(list, cards: task.cards ?? [])
            #expect(groups.map(\.card.id) == (task.cards ?? []).map(\.id).filter(named.contains), "\(name): its groups, newest card first")
            expectViewerPlaces(list, groups, name)
            #expect(PhoneRecord.crewState(task, live: reading.live).rawValue == reading.crew, "\(name): the crewmate's state")
            let attention = PhoneRecord.attention(task, now: recorded.now)
            #expect(attention?.title == reading.attention?.title, "\(name): what needs attention")
            #expect(attention?.guidance == reading.attention?.guidance, "\(name): its guidance")
            #expect(attention?.urgent == reading.attention?.urgent && attention?.danger == reading.attention?.danger,
                    "\(name): where it sits and its tone")
            #expect(PhoneRecord.closedLine(task)?.words(now: recorded.now) == reading.closed, "\(name): how it closed")
            #expect(PhoneRecord.wordsFoldName(task) == reading.fold, "\(name): the fold under the goal")
            #expect(PhoneRecord.asks(task).map(\.id) == reading.asks, "\(name): the captain's later messages")
            if let end = bar?.end, end != .dismissQuestion {
                let refusal = PhoneRecord.dropRefusal(task, end: end)
                #expect(refusal == reading.drop?.refusal, "\(name): why it cannot be dropped")
                #expect((refusal == nil ? PhoneRecord.dropQuestion(task, end: end) : nil) == reading.drop?.question,
                        "\(name): Drop task's question")
            } else {
                #expect(reading.drop == nil, "\(name): no Drop task")
            }
        }
    }

    /// INF-9315's plan, part files-place-phone: the Files tab lists the same items as the Mac's in every case up to its
    /// bound, which scripts/generate-phone-scene.ts enumerates from the Mac's `taskFilesOf`: a newer and an older card,
    /// each holding at most two items of a pool where items share content in each way the list folds them.
    @Test func theFilesTabListsWhatTheMacsDoesInEveryCaseUpToItsBound() throws {
        let url = try #require(Bundle.module.url(forResource: "PhoneTaskRecord.generated", withExtension: "json", subdirectory: "Fixtures"))
        let recorded = try JSONDecoder().decode(BoundFixture.self, from: Data(contentsOf: url)).filesBound
        #expect(recorded.cases.count == 56 * 56, "every pair of holdings: none, one or two of the ten pool items")
        for line in recorded.cases {
            let reading = line.split(separator: "|", omittingEmptySubsequences: false).map(String.init)
            let held = reading[0].split(separator: "/", omittingEmptySubsequences: false)
                .map { $0.split(separator: ",").compactMap { Int($0) } }
            let cards = try zip(["card-n", "card-o"], held).map { id, places in
                var row: [String: PhoneJSON] = ["id": .string(id), "kind": .string("note"), "title": .string(id), "state": .string("open"),
                                                "at": .number(0)]
                for place in places {
                    let item = recorded.pool[place]
                    row[item.kind] = .array((row[item.kind]?.list ?? []) + [item.item])
                }
                return try JSONDecoder().decode(PhoneTask.CardRow.self, from: JSONEncoder().encode(PhoneJSON.object(row)))
            }
            let list = PhoneTaskFiles.list(cards)
            func words(_ items: [(identity: String, card: String)]) -> String {
                items.map { entry in
                    "\(recorded.pool.firstIndex { $0.item["id"].text == entry.identity || $0.item["src"].text == entry.identity } ?? -1)"
                        + (entry.card == "card-n" ? "n" : "o")
                }.joined(separator: " ")
            }
            let name = reading[0]
            #expect(words(list.files.map { ($0.item.id, $0.card.id) }) == reading[1], "\(name): the files")
            #expect(words(list.pictures.map { ($0.item.src, $0.card.id) }) == reading[2], "\(name): the pictures")
            #expect(words(list.recordings.map { ($0.item.src, $0.card.id) }) == reading[3], "\(name): the recordings")
            #expect(words(list.sounds.map { ($0.item.src, $0.card.id) }) == reading[4], "\(name): the sound clips")
            #expect("\(list.count)" == reading[5], "\(name): how many it lists")
            expectViewerPlaces(list, PhoneTaskFiles.groups(list, cards: cards), name)
        }
    }

    private struct BoundFixture: Decodable { let filesBound: Bound }
    /// The pool and each case as one line, "newer/older|files|pictures|recordings|sounds|count" (scripts/generate-phone-scene.ts).
    private struct Bound: Decodable { let pool: [PoolItem]; let cases: [String] }
    private struct PoolItem: Decodable { let kind: String; let item: PhoneJSON }

    /// The viewer opens at a pressed picture's place in the whole list's pictures, which every group's picture names:
    /// the same picture, from that group's card.
    private func expectViewerPlaces(_ list: PhoneTaskFiles.List, _ groups: [PhoneTaskFiles.Group], _ name: String) {
        for group in groups {
            for entry in group.pictures {
                let listed = list.pictures.indices.contains(entry.index) ? list.pictures[entry.index] : nil
                #expect(listed?.item == entry.picture && listed?.card.id == group.card.id,
                        "\(name): the viewer opens at \(entry.picture.src) from \(group.card.id)")
            }
        }
    }

    private struct TimelineFixture: Decodable { let timeline: Timeline }
    /// Each length beside the Mac's words for it, and each lane beside its name (`timeWords`, `laneWords`).
    private struct Timeline: Decodable { let lengths: [[PhoneJSON]]; let lanes: [[String]] }

    /// The plan for outside request #457, part time-on-phones: the Timeline tab says each length and lane in the Mac's
    /// words, and draws every lane the computer sent, in the Mac's order, with its stretches and total as sent.
    @Test func theTimelineTabSaysWhatTheMacsSays() throws {
        let url = try #require(Bundle.module.url(forResource: "PhoneTaskRecord.generated", withExtension: "json", subdirectory: "Fixtures"))
        let data = try Data(contentsOf: url)
        let words = try JSONDecoder().decode(TimelineFixture.self, from: data).timeline
        let english = Locale(identifier: "en_US")
        #expect(words.lengths.count == 10)
        for pair in words.lengths {
            let ms = try #require(pair.first?.numeric)
            #expect(PhoneTaskTime.length(ms, locale: english) == pair.last?.text, "\(ms) ms")
        }
        #expect(PhoneTaskTime.Lane.allCases.map(\.rawValue) == words.lanes.map { $0[0] }, "the lanes in the Mac's order")
        #expect(PhoneTaskTime.Lane.allCases.map(\.words) == words.lanes.map { $0[1] }, "each lane's name")

        let recorded = try fixture()
        let reading = try #require(recorded.cases.first { $0.name == "working, its time read" })
        let time = try #require(reading.row.timeRead)
        let sent = try #require(reading.row.time)
        #expect(time.lanes.map(\.lane.rawValue) == sent["lanes"].list.map { $0["lane"].text ?? "" })
        #expect(time.lanes.map(\.totalMs) == sent["lanes"].list.map { $0["totalMs"].numeric ?? -1 })
        let working = try #require(time.lanes.first { $0.lane == .working })
        #expect(working.spans.map { time.place($0).width } == [40.0 / 90], "a 40-minute turn fills 40 of the whole's 90 minutes")
        #expect(time.wholeWords.length == "1h 30m" && time.wholeWords.after == " from created to now, still open")
        #expect(PhoneTaskTime.laneRead(working) == "Working, 40m")
    }

    /// A time the phone cannot read leaves out the Timeline tab and keeps the record; a lane it does not know is left out.
    @Test func aTimeThePhoneCannotReadLeavesOutOnlyTheTab() throws {
        let url = try #require(Bundle.module.url(forResource: "PhoneTaskRecord.generated", withExtension: "json", subdirectory: "Fixtures"))
        let recorded = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let cases = try #require(recorded["cases"] as? [[String: Any]])
        let row = try #require(cases.first { $0["name"] as? String == "working, its time read" }?["row"] as? [String: Any])
        let task = { (patch: [String: Any]) throws -> PhoneTask in
            try JSONDecoder().decode(PhoneTask.self, from: JSONSerialization.data(withJSONObject: row.merging(patch) { $1 }))
        }
        let unreadable = try task(["time": ["from": "yesterday"]])
        #expect(unreadable.timeRead == nil)
        #expect(PhoneRecord.tabs(unreadable).map(\.id) == ["info", "cards", "activity", "crewmate"])
        var time = try #require(row["time"] as? [String: Any])
        let lanes = try #require(time["lanes"] as? [[String: Any]])
        time["lanes"] = lanes + [["lane": "a-lane-from-a-newer-app", "spans": [[String: Any]](), "totalMs": 0]]
        let newer = try #require(try task(["time": time]).timeRead)
        #expect(newer.lanes.map(\.lane) == PhoneTaskTime.Lane.allCases)
    }

    /// INF-4578 piece 2: a request card stays up while the captain holds its page on the computer, so its strip on the
    /// phone reads who is driving again when the Mac notes the take, though the crewmate's turn has not moved. Before,
    /// it followed the turn alone and kept saying the browser was paused for the captain's help while he held it.
    @Test func aCardsBrowserStripReadsTheRecordAgainAsTheCaptainTakesItsPage() throws {
        let url = try #require(Bundle.module.url(forResource: "PhoneTaskRecord.generated", withExtension: "json", subdirectory: "Fixtures"))
        let recorded = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let cases = try #require(recorded["cases"] as? [[String: Any]])
        let held = try #require(cases.first { $0["name"] as? String == "its browser in your hands" })
        let row = try #require(held["row"] as? [String: Any])
        let task = { (patch: [String: Any]) throws -> PhoneTask in
            try JSONDecoder().decode(PhoneTask.self, from: JSONSerialization.data(withJSONObject: row.merging(patch) { $1 }))
        }
        let updated = try #require(row["updatedAt"] as? Double)
        // Before the take: the crewmate idle, paused for the captain; the computer's note moves only `updatedAt`.
        let paused = try task(["browser": ["state": "open", "site": "localhost:5173", "control": "waiting"]])
        let taken = try task(["updatedAt": updated + 60_000])
        #expect(paused.activity == taken.activity, "the take leaves the crewmate's turn as it was")
        #expect(PhoneRecord.browserLineRead(paused) != PhoneRecord.browserLineRead(taken), "the take reads the strip again")
        // The crewmate answering a reply typed beside the page moves its turn, which reads it again too.
        let answering = try task(["updatedAt": updated + 60_000, "activity": "running"])
        #expect(PhoneRecord.browserLineRead(taken) != PhoneRecord.browserLineRead(answering))
        #expect(PhoneRecord.browserLineRead(taken) == PhoneRecord.browserLineRead(try task(["updatedAt": updated + 60_000])))
    }
}
