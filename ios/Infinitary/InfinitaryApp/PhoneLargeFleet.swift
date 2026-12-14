import Foundation
import CoreGraphics

/// The large fleet's galaxy, the twin of the desktop's (orbitalPlanes.ts LARGE_FLEET, largeFleet.ts; docs/crew-orbits.md,
/// "The large fleet"): past 48 crew each formation's two orbits blend into the two arms of one spiral on one gentler
/// tilt, turning together, with faint star dust along the arms. Distances are the desktop's scene px.
enum PhoneLargeFleet {
    static var tuning: CharacterCatalog.LargeFleet { CharacterCatalog.shared.largeFleet }

    /// Whether a formation holding `count` crew, none leaving, takes the galaxy.
    static func large(_ count: Int) -> Bool { count > tuning.threshold }

    /// An arm's length measured in `armSteps` steps from its start, as the desktop's GALAXY_ARM.
    static let lengths: [Double] = {
        let t = tuning, steps = t.armSteps, sweep = t.sweepTurns * 2 * .pi, dr = t.outerRadiusPx - t.innerRadiusPx
        var lengths = [0.0]
        for i in 1...steps {
            let r = t.innerRadiusPx + dr * (Double(i) - 0.5) / Double(steps)
            lengths.append(lengths[i - 1] + hypot(dr / Double(steps), r * sweep / Double(steps)))
        }
        return lengths
    }()
    static var length: Double { lengths[lengths.count - 1] }

    /// The share of the way round an arm, 0 at its start, at the share `along` of its length: crew sit evenly along an
    /// arm, not evenly round it.
    static func turnAt(_ along: Double) -> Double {
        let steps = tuning.armSteps, want = max(0, min(1, along)) * length
        var lo = 0, hi = steps
        while hi - lo > 1 {
            let mid = (lo + hi) >> 1
            if lengths[mid] < want { lo = mid } else { hi = mid }
        }
        let span = lengths[hi] - lengths[lo]
        return (Double(lo) + (want - lengths[lo]) / (span == 0 ? 1 : span)) / Double(steps)
    }

    /// How far the galaxy has turned after `seconds` of its formation's clock, rad.
    static func phase(_ seconds: Double) -> Double { -seconds * tuning.speedDegPerSec * .pi / 180 }

    /// The point at `angle` and radius `r` on the galaxy's plane, z toward the camera; `flatten` opens it toward
    /// face-on as the tunnel warp does.
    static func onGalaxy(angle: Double, r: Double, flatten: Double = 0) -> (x: Double, y: Double, z: Double) {
        let t = tuning, incline = t.tiltDeg * .pi / 180 * (1 - flatten)
        let u = r * cos(angle), v = r * sin(angle) * cos(incline)
        return (u * cos(t.node) - v * sin(t.node), u * sin(t.node) + v * cos(t.node), r * sin(angle) * sin(incline))
    }

    /// On arm `arm` at the share `along` of its length, turned `turn` rad further.
    static func point(arm: Int, along: Double, turn: Double, flatten: Double = 0) -> (x: Double, y: Double, z: Double) {
        let t = tuning, u = turnAt(along)
        let angle = t.armStarts[arm % t.armStarts.count] + u * t.sweepTurns * 2 * .pi + turn
        return onGalaxy(angle: angle, r: t.innerRadiusPx + (t.outerRadiusPx - t.innerRadiusPx) * u, flatten: flatten)
    }

    /// Where a seat draws in the galaxy: on the arm of `plane`, between two while it moves orbit, and its depth from z
    /// as the desktop's is.
    static func scene(plane: Double, along: Double, turn: Double, flatten: Double = 0) -> (x: Double, y: Double, depth: Double) {
        let arms = CharacterCatalog.shared.planes.count
        let lower = max(0, min(arms - 1, Int(plane.rounded(.down)))), upper = min(arms - 1, lower + 1)
        let between = max(0, min(1, plane - Double(lower)))
        let a = point(arm: lower, along: along, turn: turn, flatten: flatten)
        let b = between == 0 ? a : point(arm: upper, along: along, turn: turn, flatten: flatten)
        let z = a.z + (b.z - a.z) * between
        return (a.x + (b.x - a.x) * between, a.y + (b.y - a.y) * between, 0.5 + z / 512)
    }

    /// The share of its glyph a crewmate draws at in the galaxy: whole while its stretch of arm, foreshortened by the
    /// tilt, holds `roomGlyphs` glyphs, less as the arms fill, never under `minGlyphShare`.
    static func glyphShare(seats: Int, share: Double, glyphPx: Double, blend: Double) -> Double {
        guard blend > 0 else { return 1 }
        let t = tuning, room = length / Double(max(1, seats)) * share * cos(t.tiltDeg * .pi / 180)
        let full = max(t.minGlyphShare, min(1, room / (glyphPx * t.roomGlyphs)))
        return 1 + (full - 1) * min(1, blend)
    }

    /// One grain of the galaxy's star dust: its arm, share of the way round it (a little past either end) and scatter.
    struct Mote { let arm: Int; let u, turn, offsetPx, sizePx, alpha, twinkle, tint: Double }
    /// The desktop's GALAXY_DUST, drawn from the same seeded sequence.
    static let motes: [Mote] = {
        let d = tuning.dust
        var seed = Double(d.seed)
        func rnd() -> Double {
            seed = (seed * 16807).truncatingRemainder(dividingBy: 2147483647)
            return (seed - 1) / 2147483646
        }
        func gauss() -> Double { (-2 * log(rnd() + 1e-9)).squareRoot() * cos(2 * .pi * rnd()) }
        return (0..<d.motes).map { i in
            let u = rnd() * 1.16 - 0.08, turn = gauss() * d.spreadRad
            let offset = gauss() * (d.spreadPx + d.spreadGrowPx * abs(u))
            let size = 0.5 + rnd(), alpha = 0.16 + rnd() * 0.4, twinkle = rnd() * 2 * .pi, tint = rnd()
            return Mote(arm: i % 2, u: u, turn: turn, offsetPx: offset, sizePx: size, alpha: alpha, twinkle: twinkle, tint: tint)
        }
    }()
    /// A grain of dust on screen: 0 tint is the accent, 1 the quiet foreground.
    struct Dust { let point: CGPoint; let size: Double; let alpha: Double; let tint: Double }
    /// The dust round `center` at `scale` screen points per scene px, `blend` of the way in, the galaxy turned
    /// `turn`; a settled frame holds the twinkle still, and a computer out of reach dims it.
    static func dust(center: CGPoint, scale: Double, blend: Double, turn: Double, now: Double, settled: Bool, light: Double) -> [Dust] {
        guard blend >= 0.01 else { return [] }
        let t = tuning, sweep = t.sweepTurns * 2 * .pi, span = t.outerRadiusPx - t.innerRadiusPx
        return motes.compactMap { mote in
            let r = t.innerRadiusPx + span * mote.u + mote.offsetPx
            guard r >= t.dust.innerCutPx else { return nil }
            let p = onGalaxy(angle: t.armStarts[mote.arm] + mote.u * sweep + turn + mote.turn, r: r)
            let twinkle = settled ? 1 : 0.75 + 0.25 * sin(now * 1.3 + mote.twinkle)
            return Dust(point: CGPoint(x: center.x + p.x * scale, y: center.y + p.y * scale),
                        size: mote.sizePx * max(0.6, scale), alpha: mote.alpha * blend * twinkle * light, tint: mote.tint)
        }
    }

    /// One formation's switch into the galaxy and back, times in seconds. The glide in waits for the crewmate over the
    /// threshold to land and plays every time; the way back is quicker, with no light; a settled frame shows the look
    /// as it will be.
    struct Switch {
        private var large = false, from = 0.0, at = -Double.infinity
        private(set) var blend = 0.0, shimmer = 0.0
        private var previous: Double?, wasReachable = false
        private(set) var time = 0.0, still = false
        var usesArms: Bool { large || blend > 0 }
        mutating func step(count: Int, landing: Bool, now clock: Double, settled: Bool, reachable: Bool = true) {
            // Pause the glide and twinkle together. Neither the first frame out of reach nor the first back
            // borrows wall time from the interval in which the computer could not be observed.
            defer { previous = clock; wasReachable = reachable }
            if let previous {
                guard reachable else { return }
                if wasReachable { time += max(0, clock - previous) }
            } else { time = clock }
            let now = time
            still = settled
            let want = PhoneLargeFleet.large(count), t = PhoneLargeFleet.tuning
            if settled {
                large = want; blend = want ? 1 : 0; from = blend; at = -.infinity; shimmer = 0
                return
            }
            if want != large && (!want || !landing) { large = want; from = blend; at = now }
            if large {
                let p = clamp01((now - at) * 1000 / t.glideInMs)
                blend = from + (1 - from) * easeInOut(p)
                shimmer = from < 1 ? t.shimmer * sin(.pi * p) : 0
            } else {
                blend = from * (1 - easeInOut(clamp01((now - at) * 1000 / t.glideOutMs)))
                shimmer = 0
            }
        }
    }

    /// Each orbit's occupants ranked along its arm in their order round the orbit, the arm starting at the same
    /// occupant as before so a re-spacing never sends one from an arm's start to its end; each eases to its rank.
    struct Arms {
        private var first: [String?] = [], cuts: [Double?] = [], shares: [String: Double] = [:]
        private var counts: [Int] = []
        mutating func seat(_ planes: [[(key: String, slot: Double)]], eased: Double) {
            counts = planes.map(\.count)
            if first.count < planes.count { first += Array(repeating: nil, count: planes.count - first.count) }
            if cuts.count < planes.count { cuts += Array(repeating: nil, count: planes.count - cuts.count) }
            let present = Set(planes.flatMap { $0.map(\.key) })
            for key in Array(shares.keys) where !present.contains(key) { shares[key] = nil }
            let tau = 2 * Double.pi
            func wrap(_ a: Double) -> Double { (a.truncatingRemainder(dividingBy: tau) + tau).truncatingRemainder(dividingBy: tau) }
            for (plane, occupants) in planes.enumerated() {
                guard !occupants.isEmpty else { first[plane] = nil; continue }
                let cut = occupants.first { $0.key == first[plane] }?.slot ?? cuts[plane] ?? CharacterCatalog.shared.planes[plane].phase
                let ordered = occupants.sorted { wrap($0.slot - cut) < wrap($1.slot - cut) }
                first[plane] = ordered[0].key; cuts[plane] = ordered[0].slot
                for (i, seat) in ordered.enumerated() {
                    let target = (Double(i) + 0.5) / Double(ordered.count)
                    if let had = shares[seat.key] { shares[seat.key] = had + (target - had) * eased } else { shares[seat.key] = target }
                }
            }
        }
        /// How far along its arm `key` sits; the middle for one never seated.
        func along(_ key: String) -> Double { shares[key] ?? 0.5 }
        func seats(_ plane: Int) -> Int { plane < counts.count ? counts[plane] : 0 }
    }
}
