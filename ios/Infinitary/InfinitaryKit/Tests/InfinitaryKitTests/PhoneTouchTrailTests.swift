import Foundation
import Testing
@testable import InfinitaryKit

/// INF-5408's goal: the card row's pan reads its rest from the touch sample that first passed 10 points and its travel
/// from where the finger landed, so a swipe the app hears late, all at once after a busy main thread or after the system
/// handed the touch over late, still reads the rest and the way the finger went. The row follows the travel less those
/// first 10 points, which move nothing (`PhoneCardRowMotion.decide`). The swipes are four an iPhone
/// simulator's card row heard (`Fixtures/PhoneCardRowSwipes.json`), event by event: x in window points at the touch's own
/// time in seconds. The log kept no y, and XCTest drew each swipe at one height, so y stays where the finger landed.
@Suite struct PhoneTouchTrailTests {
    private struct Swipe {
        let name: String
        let landing: PhoneTouchTrail.Sample
        let samples: [PhoneTouchTrail.Sample]
    }

    /// Worked out by hand from each swipe's samples: which sample is the first 10 points or more from the landing, its
    /// time less the landing's, the last sample's x less the landing's, and that less 10 points the way the finger went.
    private let expected: [String: (passed: Int, rested: Double, travel: Double, drag: Double, splits: Int)] = [
        // 205.3 at 247.9739, 13.7 points from 219.0 at 247.9572; ends at 37.0. Every split of 11 samples.
        "fast swipe": (0, 0.0167, -182.0, -172.0, 1024),
        // 192.7 at 254.1486; 204.7 before it is 9.6 points from 214.3 at 254.0486; ends at 41.7. Every split of 15.
        "press and fast drag, main thread held": (1, 0.1, -172.6, -162.6, 16384),
        // 200.7 at 394.9308; 204.7 before it is 9.6 points from 214.3 at 394.7975; ends at 50.7. The app heard all 38
        // samples in one event 0.7 s after the landing, which the row once read as a rest that selects text (INF-5406).
        // Every split of 38 samples into at most four events.
        "slow drag, main thread held": (3, 0.1333, -163.6, -153.6, 8474),
        // 144.0 at 449.8529, 13.3 points from 130.7 at 449.7196; ends at 344.7. Every split of 53 into at most four.
        "slow drag": (3, 0.1333, 214.0, 204.0, 23479),
    ]

    private func swipes() throws -> [Swipe] {
        let url = try #require(Bundle.module.url(forResource: "PhoneCardRowSwipes", withExtension: "json", subdirectory: "Fixtures"))
        let file = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let list = try #require(file["swipes"] as? [[String: Any]])
        return try list.map { swipe in
            let landing = try #require(swipe["landing"] as? [Double])
            let events = try #require(swipe["events"] as? [[[Double]]])
            return Swipe(name: try #require(swipe["name"] as? String),
                         landing: PhoneTouchTrail.Sample(x: landing[0], y: 0, time: landing[1]),
                         samples: events.joined().map { PhoneTouchTrail.Sample(x: $0[0], y: 0, time: $0[1]) })
        }
    }

    /// Each way `count` samples can arrive in order as events, by where each event but the last ends: every way, or with
    /// `cuts` only those of at most that many ends.
    private func splits(of count: Int, cuts: Int? = nil) -> [[Int]] {
        var all: [[Int]] = [[]]
        for end in 1..<count {
            all += all.filter { ends in cuts.map { ends.count < $0 } ?? true }.map { $0 + [end] }
        }
        return all
    }

    /// Formal verification, a bounded check run on the real trail: every way the app could hear each recorded swipe,
    /// its samples split into events in order - every split of the two fast swipes, and every split of the two slow
    /// drags into at most four events, 49,361 in all. After each event, as the pan may begin at any of them, the travel
    /// is the newest sample's place less the landing's; once the first sample past 10 points has come the rest is that
    /// sample's time less the landing's and the row's drag is the travel less 10 points the way that sample went, and
    /// before then the rest is the time the finger has rested so far and the drag is nothing.
    @Test func restAndTravelAreTheFingersHoweverItsSamplesArrive() throws {
        let swipes = try swipes()
        #expect(Set(swipes.map(\.name)) == Set(expected.keys))
        for swipe in swipes {
            let want = try #require(expected[swipe.name])
            let ways = splits(of: swipe.samples.count, cuts: swipe.samples.count > 16 ? 3 : nil)
            #expect(ways.count == want.splits, "\(swipe.name)")
            var wrong: [String] = []
            for ends in ways {
                // The row's 10 points (PhoneCardRowMotion.decide).
                var trail = PhoneTouchTrail(landing: swipe.landing, decide: 10)
                var from = 0
                for end in ends + [swipe.samples.count] {
                    trail.follow(Array(swipe.samples[from..<end]))
                    let newest = swipe.samples[end - 1]
                    let passed = end > want.passed
                    let rest = passed ? want.rested : newest.time - swipe.landing.time
                    let way: Double = swipe.samples[want.passed].x < swipe.landing.x ? -1 : 1
                    let drag = passed ? newest.x - swipe.landing.x - 10 * way : 0
                    if abs(trail.travel.x - (newest.x - swipe.landing.x)) >= 1e-9 || trail.travel.y != 0
                        || abs(trail.rested - rest) >= 1e-9 || abs(trail.drag.x - drag) >= 1e-9 || trail.drag.y != 0 {
                        wrong.append("events ending \(ends): after the one ending \(end), travel \(trail.travel), "
                            + "rest \(trail.rested), drag \(trail.drag)")
                    }
                    from = end
                }
                if abs(trail.travel.x - want.travel) >= 1e-9 || abs(trail.drag.x - want.drag) >= 1e-9 {
                    wrong.append("events ending \(ends): travel \(trail.travel), drag \(trail.drag)")
                }
            }
            #expect(wrong.isEmpty, "\(swipe.name), \(wrong.count) wrong readings, first \(wrong.prefix(3))")
        }
    }
}
