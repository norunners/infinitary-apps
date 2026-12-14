import InfinitaryKit
import SwiftUI

/// A task record's Timeline tab on the phone (docs/ios.md, "Talk and tasks"): the Mac's `TaskTimelineView`
/// (src/renderer/src/cards/TaskTimelineView.tsx), drawn from the detail read's `time` (`PhoneTaskTime`). The whole's
/// length, the clock's two ends, then one row per lane on one shared track with its total in mono, the picked lane's
/// stretches under the lanes, and the line saying lanes can overlap. A press on a lane picks it, as resting the pointer
/// on it or focusing it does on the Mac; each lane is a button, so the keyboard reaches it too.
struct PhoneTaskTimelineView: View {
    let time: PhoneTaskTime
    @State private var picked: PhoneTaskTime.Lane?
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Large text leaves no room beside the track, so each lane's name and total sit on a line above its track.
    private var stacked: Bool { typeSize >= .xxxLarge }
    private var trackStart: CGFloat { stacked ? 4 : Self.label + PhoneTheme.space2 + 4 }
    private var trackEnd: CGFloat { stacked ? 4 : Self.total + PhoneTheme.space2 + 4 }

    var body: some View {
        let whole = time.wholeWords
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            (Text(whole.before).foregroundStyle(PhoneTheme.secondary)
                + Text(whole.length).font(PhoneFont.data).foregroundStyle(PhoneTheme.text)
                + Text(whole.after).foregroundStyle(PhoneTheme.secondary))
                .font(PhoneFont.summary).fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("task-time-whole")
            HStack {
                Text(time.moment(time.from))
                Spacer(minLength: PhoneTheme.space2)
                Text(time.end()).accessibilityIdentifier("task-time-clock-end")
            }.font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted)
                .padding(.leading, trackStart).padding(.trailing, trackEnd)
                .accessibilityHidden(true)
            VStack(spacing: 0) {
                ForEach(time.lanes, id: \.lane) { lane in row(lane) }
            }.accessibilityElement(children: .contain).accessibilityLabel(PhoneMessages.taskTimeTitle())
            if let lane = time.lanes.first(where: { $0.lane == picked }) {
                Text(time.stretches(lane)).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted)
                    .fixedSize(horizontal: false, vertical: true).padding(.leading, trackStart)
                    .accessibilityIdentifier("task-time-stretches")
            }
            Text(PhoneMessages.taskTimeOverlap()).font(PhoneFont.caption).foregroundStyle(PhoneTheme.muted)
                .fixedSize(horizontal: false, vertical: true)
        }.accessibilityElement(children: .contain).accessibilityIdentifier("task-timeline")
    }

    /// The label column and the totals column, as the Mac's grid keeps them, narrowed to a phone's width.
    private static let label: CGFloat = 116
    private static let total: CGFloat = 64

    private func row(_ lane: PhoneTaskTime.LaneRead) -> some View {
        let current = picked == lane.lane
        return Button { picked = current ? nil : lane.lane } label: {
            Group {
                if stacked {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: PhoneTheme.space2) {
                            name(lane).frame(maxWidth: .infinity, alignment: .leading)
                            total(lane)
                        }
                        track(lane)
                    }.padding(.vertical, 6)
                } else {
                    HStack(spacing: PhoneTheme.space2) {
                        name(lane).frame(width: Self.label, alignment: .leading)
                        track(lane)
                        total(lane).frame(width: Self.total, alignment: .trailing)
                    }
                }
            }.padding(.horizontal, 4).frame(minHeight: 44)
                .background(current ? PhoneTheme.raised : .clear, in: RoundedRectangle(cornerRadius: 6))
                .contentShape(Rectangle())
        }.buttonStyle(.plain)
            .accessibilityElement(children: .ignore).accessibilityLabel(PhoneTaskTime.laneRead(lane))
            // Merging the children into one element drops the Button's own trait, so VoiceOver and XCUITest would read an Other.
            .accessibilityAddTraits(current ? [.isButton, .isSelected] : .isButton).accessibilityIdentifier("task-time-lane-\(lane.lane.rawValue)")
    }

    private func name(_ lane: PhoneTaskTime.LaneRead) -> some View {
        Text(lane.lane.words).font(PhoneFont.summary).foregroundStyle(PhoneTheme.secondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func total(_ lane: PhoneTaskTime.LaneRead) -> some View {
        Text(PhoneTaskTime.length(lane.totalMs)).font(PhoneFont.data).foregroundStyle(PhoneTheme.secondary).lineLimit(1)
            .accessibilityIdentifier("task-time-total")
    }

    /// The lane's stretches as bars on the shared track, each at its place in the whole.
    private func track(_ lane: PhoneTaskTime.LaneRead) -> some View {
        GeometryReader { box in
            ZStack(alignment: .leading) {
                ForEach(lane.spans, id: \.from) { span in
                    let place = time.place(span)
                    bar(lane.lane).frame(width: max(2, place.width * box.size.width))
                        .offset(x: place.start * box.size.width)
                }
            }.frame(width: box.size.width, height: box.size.height, alignment: .leading)
        }.frame(height: 10).background(PhoneTheme.surface).clipShape(RoundedRectangle(cornerRadius: 3))
            .environment(\.layoutDirection, .leftToRight)
            .flipsForRightToLeftLayoutDirection(true)
    }

    /// Each lane's mark, the Mac's colors: Working the accent, Merging outlined in it, Nothing recorded dashed.
    @ViewBuilder private func bar(_ lane: PhoneTaskTime.Lane) -> some View {
        switch lane {
        case .working: Rectangle().fill(PhoneTheme.accent)
        case .checks: Rectangle().fill(PhoneTheme.secondary)
        case .review: Rectangle().fill(PhoneTheme.idle)
        case .waitingOnYou: Rectangle().fill(PhoneTheme.warning)
        case .waitingInLine: Rectangle().fill(PhoneTheme.muted)
        case .merging: Rectangle().fill(PhoneTheme.accentDim).overlay(Rectangle().strokeBorder(PhoneTheme.accent, lineWidth: 1))
        case .nothingRecorded: Rectangle().strokeBorder(PhoneTheme.lineStrong, style: StrokeStyle(lineWidth: 1, dash: [3, 2]))
        }
    }
}
