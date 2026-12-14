import Foundation

/// INF-5408: one finger's way across a card swipe, read from every sample its touch carried. The app can hear a swipe
/// late: a busy main thread hands it the whole swipe in one event, and a system that hands the touch over late begins the
/// pan after the finger has moved. Neither when the app heard a move nor where the pan began says when the finger moved or
/// how far it went; the samples' own places and times do.
public struct PhoneTouchTrail: Equatable, Sendable {
    /// One place the finger was, in points, at the touch's own time, in seconds.
    public struct Sample: Equatable, Sendable {
        public let x: Double
        public let y: Double
        public let time: Double

        public init(x: Double, y: Double, time: Double) {
            self.x = x; self.y = y; self.time = time
        }
    }

    public let landing: Sample
    /// How far the finger goes from where it landed before it counts as moving; a tremble within it is still a rest.
    public let decide: Double
    /// The first sample at least `decide` from the landing.
    public private(set) var passed: Sample?
    public private(set) var latest: Sample

    public init(landing: Sample, decide: Double) {
        self.landing = landing
        self.decide = decide
        latest = landing
    }

    /// Takes the samples one event carried, oldest first.
    public mutating func follow(_ samples: [Sample]) {
        for sample in samples {
            if passed == nil && hypot(sample.x - landing.x, sample.y - landing.y) >= decide { passed = sample }
            latest = sample
        }
    }

    /// How long the finger rested where it landed before it moved past `decide`, or, while it has not, how long it has
    /// rested so far.
    public var rested: Double { (passed ?? latest).time - landing.time }

    /// How far the finger is from where it landed.
    public var travel: (x: Double, y: Double) { (latest.x - landing.x, latest.y - landing.y) }

    /// How far the finger has gone past its first `decide` points, which decide the gesture and move nothing: the travel
    /// less `decide` points toward the sample that first passed them, and nothing until one has. It is how far UIKit's
    /// pan translation reads when the app hears each move on time, as it counts from the point its pan began, `decide`
    /// points out; it keeps that reading when the app hears the moves late.
    public var drag: (x: Double, y: Double) {
        guard let passed else { return (0, 0) }
        let reach = hypot(passed.x - landing.x, passed.y - landing.y)
        guard reach > 0 else { return travel }
        return (travel.x - decide * (passed.x - landing.x) / reach, travel.y - decide * (passed.y - landing.y) / reach)
    }
}
