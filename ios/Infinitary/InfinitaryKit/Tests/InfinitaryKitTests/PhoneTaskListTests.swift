import Foundation
import Testing
@testable import InfinitaryKit

/// INF-2928 piece 1, the captain's direction A: the phone's Tasks list reads as the Mac's Tasks panel. These replay the
/// desktop panel's own reading of one board (`rowsOf`, `earlierRowsOf`, `wordOf`, `trailingOf` and the folding
/// headers' counts), which scripts/generate-phone-scene.ts records, so the phone's groups, order, depth, words and
/// trailing words are the Mac's for the same rows. INF-6620 piece 5: its search's tag row and a pressed tag are the
/// Mac's too (`tagChipsOf`, `carriesTag`). INF-2820 piece 2: a project focus narrows every group and the tag row as the
/// Mac's Filter does (`NowFilter.projectId`).
struct PhoneTaskListTests {
    private struct Fixture: Decodable { let readings: [Reading] }
    private struct Reading: Decodable {
        let name: String
        let query: String
        /// The tag chip the reading presses, which the Mac lets go of while no tag row shows.
        let tag: String?
        /// The project the reading focuses on, nil for All projects.
        let project: String?
        let now: Double
        let board: PhoneBoard
        let earlier: [PhoneTask]
        let chips: [Chip]
        let sections: [Section]
    }
    private struct Chip: Decodable { let id: String?; let name: String; let count: Int? }
    private struct Section: Decodable {
        let section: String
        let folds: Bool
        let count: Int
        let newWords: String?
        let failedWords: String?
        let rows: [Row]
    }
    private struct Row: Decodable {
        let key: String
        let depth: Int
        /// Where the row rests at Working's end, nil for every other row (INF-7344).
        let rest: String?
        let word: String
        let trailing: Trailing
        let wait: String?
        let home: String?
        let mark: String
        let reason: String
        /// The priority mark's level, absent where the row draws none.
        let priority: String?
    }
    private struct Trailing: Decodable {
        let outOfReach: Bool; let connecting: Bool; let reach: String
    }

    private func readings() throws -> [Reading] {
        let url = try #require(Bundle.module.url(forResource: "PhoneTaskList.generated", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url)).readings
    }

    @Test func theListReadsAsTheMacsTasksPanel() throws {
        let all = try readings()
        #expect(all.count == 13)
        for reading in all {
            let list = PhoneTaskList(board: reading.board, cards: [], query: reading.query, tag: reading.tag, earlier: reading.earlier,
                                     project: reading.project)
            #expect(list.tagChips == reading.chips.map { PhoneTaskList.TagChip(id: $0.id, name: $0.name, count: $0.count) },
                    "\(reading.name): the tag row")
            #expect(list.parts.map(\.section.id) == reading.sections.map(\.section),
                    "\(reading.name): the groups that show")
            for (part, expected) in zip(list.parts, reading.sections) {
                #expect(part.section.folds == expected.folds, "\(reading.name) \(expected.section): whether it folds")
                #expect(part.count == expected.count, "\(reading.name) \(expected.section): its count")
                #expect((part.new > 0 ? PhoneTaskRowWords.newCount(part.new) : nil) == expected.newWords)
                #expect((part.section == .group(.backlog) && part.failed > 0 ? PhoneTaskRowWords.failedCount(part.failed) : nil)
                        == expected.failedWords)
                #expect(part.rows.map(\.task.key) == expected.rows.map(\.key), "\(reading.name) \(expected.section): the order")
                for (row, want) in zip(part.rows, expected.rows) {
                    #expect(row.depth == want.depth, "\(want.key): its depth")
                    #expect(row.rest?.rawValue == want.rest, "\(want.key): where it rests")
                    #expect(PhoneTaskList.word(row.task) == want.word, "\(want.key): its word")
                    let trailing = list.trailing(of: row.task)
                    #expect(trailing == PhoneTaskList.Trailing(outOfReach: want.trailing.outOfReach,
                                                               connecting: want.trailing.connecting, reach: want.trailing.reach),
                            "\(want.key): its trailing words")
                    #expect(part.waitLine(of: row.task) == want.wait, "\(want.key): its wait line")
                    // A pinned row keeps what its home gives it, a backlog row's Start among them (INF-3127).
                    #expect(part.home(of: row.task)?.rawValue == want.home, "\(want.key): its home")
                    let status = PhoneTaskFacts.status(row.task, now: reading.now)
                    #expect(status.mark == want.mark, "\(want.key): its mark")
                    #expect(status.reason == want.reason, "\(want.key): its reason")
                    #expect(PhoneTaskList.priority(row.task)?.rawValue == want.priority, "\(want.key): its priority mark")
                }
            }
        }
    }

    /// INF-7344: each rest's sub-line sits above its first row in Working, waiting on others before put off by you, as
    /// the Mac's `restStartsOf` places it.
    @Test func eachRestsSublineSitsAboveItsFirstRow() throws {
        let reading = try #require(try readings().first { $0.name == "tasks resting at Working's end" })
        let list = PhoneTaskList(board: reading.board, cards: [])
        let working = try #require(list.parts.first { $0.section == .group(.working) })
        let starts = working.rows.compactMap { row in working.restStart(of: row).map { (row.task.key, $0) } }
        #expect(starts.map(\.0) == ["INF-2950", "INF-2951"])
        #expect(starts.map(\.1) == [.others, .you])
    }
}
