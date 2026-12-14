import Foundation
import Testing
@testable import InfinitaryKit

/// INF-10660's approved bookmark: it slides out from behind the card's trailing edge with 14 points kept under the
/// card, and its outer end stays 10 points inside the stage measured through the lean, so the label never leaves the
/// screen during a throw (the captain: the stamp "get[s] hidden off screen very quickly").
@Suite struct PhoneSwipeBookmarkTests {
    /// Where a point of the card lands on screen once the card leans `degrees` about a foot's centre: the screen's
    /// y grows downward, so a positive angle turns the card clockwise, as SwiftUI's `rotationEffect` does.
    private func turned(_ x: Double, _ y: Double, aboutX fx: Double, _ fy: Double, degrees: Double) -> (x: Double, y: Double) {
        let a = degrees * .pi / 180
        let dx = x - fx, dy = y - fy
        return (fx + dx * cos(a) - dy * sin(a), fy + dx * sin(a) + dy * cos(a))
    }

    /// Formal verification, a bounded check of two rules over every pose the deck gives a card: dragged to 1.6 times
    /// the decide line each way in 2-point steps, and flown off at the throw's lean, on stage widths of the iPhone SE,
    /// iPhone 17 Pro and Pro Max and the 11- and 13-inch iPads upright, for cards 180 to 700 points tall and labels
    /// from "Undo" to a long button name.
    /// Rule 1: at least 14 points of the bookmark stay under the card.
    /// Rule 2: whenever any of it shows, both outer corners of its tail stay at least 10 points inside the stage, and
    /// it shows as far as that allows.
    @Test func bookmarkStaysTuckedAndOnScreenThroughEveryPose() {
        let margin = PhoneSwipeBookmark.marginPt, tuck = PhoneSwipeBookmark.tuckPt
        var checked = 0
        for stage in [375.0, 402, 440, 834, 1032] {
            let cardMinX = 16.0, cardWidth = stage - 32
            let line = PhoneSwipeDecideMotion.decideDistance(cardWidth: cardWidth)
            let fly = 1.5 * max(cardWidth, 320)
            for cardHeight in [180.0, 292, 346, 438, 700] {
                for width in [80.0, 140, 236, 360] {
                    for direction in [1.0, -1.0] {
                        var poses: [(offset: Double, lean: Double)] = stride(from: 0.0, through: 1.6 * line, by: 2).map { travel in
                            let offset = direction * travel
                            return (offset, PhoneSwipeDecideMotion.leanDeg * max(-1.4, min(1.4, offset / line)))
                        }
                        poses += stride(from: 0.0, through: 1.0, by: 0.05).map { share in
                            (direction * (line + (fly - line) * share), direction * PhoneSwipeDecideMotion.leanDeg * 1.8 * share)
                        }
                        for pose in poses {
                            let slide = PhoneSwipeBookmark.slide(width: width, direction: direction, offset: pose.offset,
                                                                 leanDeg: pose.lean, cardMinX: cardMinX, cardWidth: cardWidth,
                                                                 cardHeight: cardHeight, stageWidth: stage)
                            let at = "stage \(stage) card \(cardHeight) label \(width) offset \(pose.offset) lean \(pose.lean)"
                            #expect(slide >= 0, "\(at)")
                            #expect(width - slide >= tuck - 1e-9, "Rule 1, \(at): \(width - slide) under the card")

                            // The card's own corners before it leans: its foot at y = 0, its top at -cardHeight.
                            let left = cardMinX + pose.offset, right = left + cardWidth
                            // PhoneCardDeckPlace offsets the card before it leans, and SwiftUI's rotationEffect turns
                            // about the unmoved frame's foot.
                            let footX = cardMinX + cardWidth / 2
                            let outerX = direction > 0 ? left - slide : right + slide
                            let corners = [-cardHeight + PhoneSwipeBookmark.topPt,
                                           -cardHeight + PhoneSwipeBookmark.topPt + PhoneSwipeBookmark.heightPt]
                                .map { turned(outerX, $0, aboutX: footX, 0, degrees: pose.lean).x }
                            let inside = corners.map { direction > 0 ? $0 : stage - $0 }.min() ?? 0
                            if slide > 0 {
                                #expect(inside >= margin - 1e-6, "Rule 2, \(at): outer corner \(inside) from the stage's edge")
                            }
                            let full = abs(slide - (width - tuck)) < 1e-6
                            let atMargin = abs(inside - margin) < 1e-6
                            let hidden = slide == 0 && inside <= margin + 1e-6
                            #expect(full || atMargin || hidden, "Rule 2, \(at): slid \(slide), \(inside) from the edge")
                            checked += 1
                        }
                    }
                }
            }
        }
        #expect(checked > 20_000)
    }
}
