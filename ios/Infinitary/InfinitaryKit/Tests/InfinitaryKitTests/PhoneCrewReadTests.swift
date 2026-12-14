import Foundation
import Testing
@testable import InfinitaryKit

/// The captain's choice on the long Crewmate tab: its read each second carries lines only when the transcript changed.
/// The record names the revision it draws, and the home answers that it still stands with no lines
/// (`crewmate-transcript-held`); the shapes are the published contract's answers to `inf:tasks:crewmate`.
struct PhoneCrewReadTests {
    private func read(_ json: [String: Any]) throws -> PhoneCrewRead {
        try JSONDecoder().decode(PhoneCrewRead.self, from: JSONSerialization.data(withJSONObject: json))
    }

    @Test func anUnmovedTranscriptReadsAsStillStanding() throws {
        let answer = try read(["taskId": "t-buoys", "revision": "s1.jsonl:4|s0:0|r0|i0|open", "unchanged": true])
        guard case .unchanged = answer else { Issue.record("an unchanged answer decoded as a transcript"); return }
    }

    @Test func aMovedTranscriptReadsWholeWithItsRevision() throws {
        let answer = try read([
            "taskId": "t-buoys", "earlier": 0, "revision": "s1.jsonl:5|s0:0|r0|i0|open",
            "lines": [["id": "brief", "kind": "brief", "at": 1, "text": "Count the buoys."]],
        ])
        guard case .crew(let crew) = answer else { Issue.record("a transcript decoded as unchanged"); return }
        #expect(crew.revision == "s1.jsonl:5|s0:0|r0|i0|open")
        #expect(crew.lines.map(\.words) == ["Count the buoys."])
    }

    /// The review of the held read: a steer lost to a dropped connection, which the home never took, is taken back on
    /// the first read after reconnecting (docs/ios.md), even when that read answers that the transcript did not move.
    @Test func aLostSteerIsTakenBackOnAnUnchangedAnswer() throws {
        let held = try #require(try read([
            "taskId": "t-buoys", "earlier": 0, "revision": "s1.jsonl:5|s0:0|r0|i0|open",
            "lines": [["id": "brief", "kind": "brief", "at": 1, "text": "Count the buoys."]],
        ]).standing(holding: nil))
        var ledger = PhoneIntentLedger()
        ledger.add(.steer(task: "t-buoys", text: "Count the ones by the breakwater first.", before: PhoneIntentLedger.captainSteers(held)))
        ledger.lose(ledger.intents[0].id, welcome: 1)
        let unchanged = try read(["taskId": "t-buoys", "revision": "s1.jsonl:5|s0:0|r0|i0|open", "unchanged": true])
        let standing = try #require(unchanged.standing(holding: held))
        #expect(ledger.saw(.crew(standing), welcome: 2).count == 1)
        #expect(ledger.isEmpty)
    }

    /// The plan's transcript tails (`crewmate-transcript-tails`): a working crewmate's new line costs the phone about its
    /// own bytes, and the held transcript with the new lines applied is the whole transcript at the new revision.
    @Test func aTailAppliesToTheHeldTranscript() throws {
        let held = try #require(try read([
            "taskId": "t-buoys", "earlier": 1, "revision": "s1.jsonl:5|s0:0|r0|i0|open",
            "lines": [["id": "brief", "kind": "brief", "at": 1, "text": "Count the buoys."],
                      ["id": "said-1", "kind": "said", "at": 2, "text": "Reading the chart."],
                      ["id": "call-1", "kind": "tool", "at": 3, "name": "Read", "target": "chart.md", "reading": "Read the chart"]],
        ]).standing(holding: nil))
        // The cut moved by one and the call answered: the lines from the call on cross, after the one kept line.
        let tail = try read([
            "taskId": "t-buoys", "base": "s1.jsonl:5|s0:0|r0|i0|open", "earlier": 2, "from": 1,
            "revision": "s1.jsonl:7|s0:0|r0|i0|open",
            "lines": [["id": "call-1", "kind": "tool", "at": 3, "name": "Read", "target": "chart.md", "reading": "Read the chart",
                       "result": ["ref": "s1.jsonl#r4", "preview": "12 buoys", "lines": 1, "error": false, "pictures": []]],
                      ["id": "said-2", "kind": "said", "at": 5, "text": "Twelve buoys."]],
        ])
        let applied = try #require(tail.standing(holding: held))
        #expect(applied.earlier == 2)
        #expect(applied.revision == "s1.jsonl:7|s0:0|r0|i0|open")
        #expect(applied.lines.map(\.id) == ["said-1", "call-1", "said-2"])
        #expect(applied.lines[1].result?.preview == "12 buoys")
    }

    /// A tail for a transcript the record does not hold is not applied, so the record reads the whole one again.
    @Test func aTailOfAnotherBaseDoesNotApply() throws {
        let held = try #require(try read([
            "taskId": "t-buoys", "earlier": 0, "revision": "s1.jsonl:5|s0:0|r0|i0|open",
            "lines": [["id": "brief", "kind": "brief", "at": 1, "text": "Count the buoys."]],
        ]).standing(holding: nil))
        let tail = try read([
            "taskId": "t-buoys", "base": "s1.jsonl:4|s0:0|r0|i0|open", "earlier": 0, "from": 1,
            "revision": "s1.jsonl:6|s0:0|r0|i0|open",
            "lines": [["id": "said-1", "kind": "said", "at": 2, "text": "Reading the chart."]],
        ])
        #expect(tail.standing(holding: held) == nil)
    }
}
