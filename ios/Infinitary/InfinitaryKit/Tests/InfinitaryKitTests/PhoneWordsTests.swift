import Foundation
import Testing
@testable import InfinitaryKit

/// The approved plan for the phone's languages (INF-3675, piece 1): the phone words the Mac's saved facts as the
/// desktop does. scripts/generate-messages.ts records the desktop's own `wordSaid` for every message in the catalog,
/// each blank filled apart, each plural at counts that pick different forms and group digits, a message filling
/// another's blank, and facts no catalog words; the phone words the same facts from its Apple string files.
struct PhoneWordsTests {
    private struct Case: Decodable { let said: PhoneSaid; let words: String? }

    @Test func wordsEverySavedFactAsTheDesktopDoes() throws {
        let url = try #require(Bundle.module.url(forResource: "PhoneWords.generated", withExtension: "json", subdirectory: "Fixtures"))
        let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: url))
        #expect(cases.count > 700)
        for sample in cases {
            #expect(PhoneWords.word(sample.said, locale: Locale(identifier: "en_US")) == sample.words, "\(sample.said.m)")
        }
    }

    /// INF-3675's piece 3: the phone words a feed line from the fact beside its English, names the Mac where a line in
    /// its own words says this computer, as the desktop's view of another computer does, and shows the saved English
    /// of a fact it cannot word. The lines are the Mac's own: `runsOnSaid`'s fact (src/shared/repos.ts) and a merge.
    @Test func wordsTheMacsFeedLinesNamingTheMac() async throws {
        let place = { (name: String) in ["m": name] }
        let lines: [[String: Any]] = [
            ["kind": "repo_runs_on", "at": 1, "saidHere": true,
             "text": "notes-app runs on this computer now. Its next task starts here.",
             "said": ["m": "feedRunsOnHere", "a": ["name": "notes-app", "computer": place("placeThisComputer"), "here": place("placeHere")]]],
            ["kind": "firstmate_note", "at": 2, "saidHere": true, "text": "Paused this computer's crew."],
            ["kind": "task_event", "at": 3, "taskKey": "INF-61", "text": "Merged PR #61", "said": ["m": "noSuchMessage"]],
        ]
        let frame = try JSONSerialization.data(withJSONObject: ["t": "result", "id": 4, "ok": true, "value": lines])
        let decoded = try await PhoneFrame.decode(String(decoding: frame, as: UTF8.self), reads: [4: PhoneContract.feed], home: "Studio Mac")
        #expect(try decoded.feed().map(\.text) == [
            "notes-app runs on Studio Mac now. Its next task starts on Studio Mac.",
            "Paused Studio Mac's crew.",
            "Merged PR #61",
        ])
    }

    /// INF-7694, the captain's choice to translate a program part's Premium wait: the phone reads the wait's saved fact
    /// in its own language, whatever language the Mac wrote its line in, and an older wait as the Mac wrote it.
    @Test func wordsAPremiumWaitFromItsFact() throws {
        let premium: [String: Any] = ["m": "placePremiumModelWait", "a": ["model": "openrouter/meter-1"]]
        let german = "Wartet: openrouter/meter-1, das für diese Aufgabe genannte Modell, liegt jetzt auf Premium, und Premium wurde nicht angefragt. Bestehende Arbeit bleibt, wo sie begonnen hat."
        let waits: [[String: Any]] = [
            ["line": "\(german) · Beginn der Wartezeit nicht erfasst", "said": premium],
            ["line": "\(german) · seit 29. Nov., 10:00", "since": 1_795_975_200_000, "said": premium],
            ["line": "Waiting for a computer to start it · start of wait not recorded"],
        ]
        let decoded = try JSONDecoder().decode([PhoneTask.QueueWait].self, from: JSONSerialization.data(withJSONObject: waits))
        let english = "Waiting: openrouter/meter-1, the model named for this task, is now at Premium, and premium was not asked for. Existing work stays where it started."
        #expect(decoded.map(\.line).first == "\(english) · start of wait not recorded")
        #expect(decoded[1].line.hasPrefix("\(english) · since "))
        #expect(decoded[1].since == 1_795_975_200_000)
        #expect(decoded[2].line == "Waiting for a computer to start it · start of wait not recorded")
    }

    /// INF-6917's goal: the phone's Tasks and crew summary read where a task runs in the phone's language, from the
    /// place facts the Mac sends beside its English (`TaskPlacement.taskPlace`), and an older Mac's place with no facts
    /// as the Mac wrote it. This package's tests run in English, where the facts word as the Mac's own English, so the
    /// words beside the facts here are German, as `wordsAPremiumWaitFromItsFact` does, to see which of the two it read.
    @Test func readsWhereATaskRunsFromItsFacts() throws {
        let places: [[String: Any]] = [
            ["name": "Läuft als Builder", "where": "als Builder", "reach": "out-of-reach",
             "said": ["name": ["m": "placeRunningAs", "a": ["user": "Builder"]], "where": ["m": "placeAs", "a": ["user": "Builder"]]]],
            ["name": "Mac mini", "where": "auf Mac mini", "reach": "connecting",
             "said": ["name": "Mac mini", "where": ["m": "placeOn", "a": ["computer": "Mac mini"]]]],
            ["name": "Mac mini", "where": "auf Mac mini", "reach": "out-of-reach"],
        ]
        let decoded = try JSONDecoder().decode([PhoneTask.Place].self, from: JSONSerialization.data(withJSONObject: places))
        #expect(decoded.map(\.wordedWhere) == ["as Builder", "on Mac mini", "auf Mac mini"])
        #expect(decoded.map(\.wordedName) == ["Running as Builder", "Mac mini", "Mac mini"])
        #expect(decoded.map(\.reach) == ["out-of-reach", "connecting", "out-of-reach"])
    }
}
