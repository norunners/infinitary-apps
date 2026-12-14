import InfinitaryKit
import SwiftUI
import UIKit

/// The empty card stage keeps the desktop's formations, its orbits scaled so eight crewmates fit an upright iPhone. Touch pans the scene instead of paging computers.
struct PhoneCrewScene: View {
    let session: ReadOnlySession
    /// The scroller's offset, read on input; the renderer takes it straight from the scroller, never through a body update.
    /// Home's stage keeps it, since the scene is drawn fresh each time the last card leaves (INF-7472).
    let pan: PanReading
    @Environment(PhoneMessageContext.self) private var messageContext
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase
    @Environment(\.phoneRecordInPlace) private var recordInPlace
    /// INF-2566: the scene's motion and drawing live on their own render thread; this view only hands it inputs.
    @State private var renderer = PhoneSceneRenderer()
    @State private var rosters = PhoneSceneRoster.Cache()
    @State private var visible = false
    @State private var preview: PhoneTask?
    @State private var computerPreview: String?
    @State private var previewComputer: String?
    @State private var record: PhoneTask?
    @State private var position = ScrollPosition()
    @State private var scale: CGFloat = 1
    @State private var pinch: (PhoneSceneViewport, CGPoint)?
    @GestureState private var pinching = false
    @State private var browsing = false
    @State private var selectedCrew: String?

    var body: some View {
        let roster = rosters.read(board: session.board, presence: session.computers, homeName: session.mac.name,
                                  inReach: session.contact == "in-reach", generation: session.sceneGeneration, revision: session.workRevision,
                                  grouping: session.crewGrouping, focus: session.projectFocus)
        let still = reduceMotion || phase != .active || !messageContext.cardsVisible || !visible || record != nil
        GeometryReader { geometry in
            let viewport = PhoneSceneViewport(scene: CGSize(width: roster.width, height: roster.height),
                                              home: CGPoint(x: roster.homeX, y: roster.height / 2),
                                              size: geometry.size, generation: roster.generation, scale: scale)
            ScrollView([.horizontal, .vertical]) {
                PhoneSceneControls(roster: roster, crew: renderer.crew, state: session.firstmateBusy ? .working : .idle, observed: session.firstmateObserved,
                                   offset: viewport.offset, scale: viewport.scale, preview: $preview, computerPreview: $computerPreview,
                                   previewComputer: $previewComputer, selection: selectedCrew, magnifying: pinching)
                    .frame(width: viewport.content.width, height: viewport.content.height)
            }
            .simultaneousGesture(MagnifyGesture()
                .updating($pinching) { _, active, _ in active = true }
                .onChanged { value in
                    if pinch == nil { pinch = (viewport, pan.point) }
                    guard let (start, point) = pinch else { return }
                    let anchor = CGPoint(x: value.startAnchor.x * start.size.width, y: value.startAnchor.y * start.size.height)
                    let (next, offset) = start.zooming(value.magnification, point: point, at: anchor)
                    setZoom(next, at: offset)
                })
            .onChange(of: pinching) { _, active in if !active { pinch = nil } }
            .scrollPosition($position).defaultScrollAnchor(.topLeading)
            // The captain pans the scene by touch; scroll bars at its edges say nothing (INF-1328).
            .scrollIndicators(.hidden)
            .onScrollGeometryChange(for: CGPoint.self) { $0.contentOffset } action: { old, point in
                // A fresh scroller reports its zero once as it appears, before the scene's opening placement; that is no
                // place the captain left, so only a move is read (INF-7472).
                guard point != old, pan.viewport?.scale == viewport.scale else { return }
                pan.point = point; pan.viewport = viewport; renderer.pan(to: point)
            }
            // INF-3462, the captain's "never clipped": the scroller takes touch in the middle space only, and Home draws
            // the scene under everything else across its whole window (`PhoneSceneBackdrop`), lined up with this frame.
            .anchorPreference(key: PhoneSceneBackdrop.Key.self, value: .bounds) { stage in
                PhoneSceneBackdrop(stage: stage, renderer: renderer, roster: roster, state: session.firstmateBusy ? .working : .idle,
                                   fold: CharacterFold(folding: session.firstmateFolding, starts: session.firstmateFoldStarts), still: still,
                                   running: !still && preview == nil, offset: viewport.offset, scale: viewport.scale, selection: selectedCrew,
                                   bracketed: preview.map { ($0.id, previewComputer ?? roster.groupID($0)) },
                                   lit: PhoneFocusLight.project(held: session.projectFocus, rested: rested(roster)
                                       .map { roster.byProject ? PhoneSceneRoster.computerID($0) : $0.projectId }),
                                   litComputer: roster.byProject && rested(roster) != nil)
            }
            .overlay {
                RoundedRectangle(cornerRadius: PhoneTheme.controlRadius)
                    .stroke(browsing ? PhoneTheme.accent : .clear, lineWidth: 1.5)
                    .allowsHitTesting(false).accessibilityHidden(true)
            }
            .background { keyboardCommands(roster: roster, viewport: viewport) }
            .accessibilityLabel(PhoneMessages.phoneSceneLabel())
            .accessibilityValue(browsing ? PhoneMessages.phoneSceneBrowsing() : PhoneMessages.phoneSceneNotBrowsing())
            .accessibilityHint(PhoneMessages.phoneSceneHint())
            .accessibilityIdentifier("crew-scene")
            .onAppear { place(viewport.placing(pan.point, readIn: pan.viewport), in: viewport) }
            // A fresh scene's opening scroll has not landed yet when the message area resizes the stage, so the place comes
            // from the place the scene last read or asked for and its own viewport, never from the new scroller's zero (INF-7472).
            .onChange(of: viewport) { old, new in
                let next = new.placing(pan.point, readIn: pan.viewport)
                if next != pan.point || old.scale != new.scale { position.scrollTo(point: next) }
                pan.point = next; pan.viewport = new; renderer.pan(to: next)
                if old.generation != new.generation { scale = 1; pinch = nil; preview = nil; computerPreview = nil; previewComputer = nil; stopBrowsing() }
            }
            .onChange(of: roster.sequence) { _, _ in
                if let selectedCrew, !keyboardTargets(roster: roster).contains(where: { $0.id == selectedCrew }) { self.selectedCrew = nil }
                // An open summary follows its task's newest row while the task is on the board, whatever its state, since
                // a key in the summary can show a task that has no glyph.
                if let selected = preview { preview = roster.allTasks.first { $0.id == selected.id } }
                if let id = computerPreview, !roster.computers.contains(where: { $0.id == id }) { computerPreview = nil }
            }
            .overlay(alignment: .bottom) {
                if let id = computerPreview, let computer = roster.computers.first(where: { $0.id == id }) {
                    ScrollView { computerCard(computer) }.defaultScrollAnchor(.bottom, for: .alignment).frame(maxWidth: 364, maxHeight: max(44, geometry.size.height - 2 * PhoneTheme.space3))
                        .padding(PhoneTheme.space3)
                }
            }
        }
        .onAppear { visible = true; syncClock() }
        .onDisappear { visible = false; stopBrowsing(); syncClock(); CharacterCues.left(renderer.character) }
        .onChange(of: phase) { _, _ in if phase != .active { stopBrowsing() }; syncClock() }
        .onChange(of: reduceMotion) { _, _ in syncClock() }
        .onChange(of: messageContext.cardsVisible) { _, _ in if !messageContext.cardsVisible { stopBrowsing() }; syncClock() }
        .onChange(of: record?.id) { _, _ in if record != nil { stopBrowsing() }; syncClock() }
        .onChange(of: preview?.id) { _, _ in if preview != nil { stopBrowsing() }; syncClock() }
        .onChange(of: computerPreview) { _, _ in if computerPreview != nil { stopBrowsing() } }
        .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)) { _ in stopBrowsing() }
        .onReceive(NotificationCenter.default.publisher(for: UITextView.textDidBeginEditingNotification)) { _ in stopBrowsing() }
        // INF-1926: a crewmate's summary is the system's standard sheet; Open task swaps it for the task record.
        .sheet(item: sheet, onDismiss: { if record == nil && !messageContext.recordInPlace { messageContext.taskID = nil } }) { shown in
            switch shown {
            case .summary(let task):
                PhoneCrewSummary(session: session, task: task, tasks: roster.allTasks,
                                 show: { task in preview = task; previewComputer = roster.groupID(task) },
                                 open: { task in
                                     // INF-1208's direction C: on a foldable's pages the record opens in the Tasks
                                     // panel's place, as a panel's own press opens it, never as a sheet over both pages.
                                     if recordInPlace {
                                         preview = nil; previewComputer = nil
                                         messageContext.pointTask = .init(id: task.id, record: true)
                                     } else {
                                         record = task; preview = nil; messageContext.taskID = task.id
                                     }
                                 },
                                 close: { preview = nil; previewComputer = nil })
                    .presentationDetents([.medium, .large]).presentationDragIndicator(.visible).phoneSheetSurface()
                    .tint(PhoneTheme.accent)
            case .record(let task):
                NavigationStack {
                    PhoneTaskRecord(session: session, initial: task, leave: { record = nil })
                        .toolbar { ToolbarItem(placement: .cancellationAction) { PhoneRecordLeaveButton(record: $record) } }
                }.font(PhoneFont.body).tint(PhoneTheme.accent)
            }
        }
    }
    /// Asks the scroller for `point` and keeps it as the scene's place in `viewport` until the scroller reads where it landed.
    private func place(_ point: CGPoint, in viewport: PhoneSceneViewport) {
        position.scrollTo(point: point); pan.point = point; pan.viewport = viewport
    }

    private func setZoom(_ viewport: PhoneSceneViewport, at point: CGPoint) {
        guard viewport.scale != pan.viewport?.scale || point != pan.point else { return }
        scale = viewport.scale
        place(point, in: viewport)
        renderer.pan(to: point)
    }

    private enum Sheet: Identifiable {
        /// One summary sheet whichever task it shows, so a running part or a blocker replaces the words in place. It carries
        /// its task, so the sheet keeps its words while it slides away after the preview has closed.
        case summary(PhoneTask)
        case record(PhoneTask)
        var id: String {
            switch self {
            case .summary: "summary"
            case .record(let task): "record-" + task.id
            }
        }
    }
    private var sheet: Binding<Sheet?> {
        Binding(get: { record.map(Sheet.record) ?? preview.map(Sheet.summary) },
                set: { if $0 == nil { record = nil; preview = nil; previewComputer = nil } })
    }
    @ViewBuilder private func keyboardCommands(roster: PhoneSceneRoster, viewport: PhoneSceneViewport) -> some View {
        if visible && messageContext.cardsVisible && phase == .active && record == nil && preview == nil && computerPreview == nil {
            Button(PhoneMessages.phoneSceneBrowse()) {
                // Dismissing an already active scene responder leaves browsing on without its priority keys.
                if !browsing { dismissPhoneKeyboard() }
                browsing = true
                selectedCrew = nil
            }
            .keyboardShortcut("c", modifiers: [.command, .shift]).hidden()
            // Unmodified keys reach the app only as priority commands of the current first responder.
            // The scene holds that ownership only while browsing and releases it with every stop.
            PhoneBrowsingKeys(active: browsing, onZoom: { key in
                switch key {
                case .zoomIn: zoom(1.25, viewport: viewport)
                case .zoomOut: zoom(0.8, viewport: viewport)
                case .reset:
                    let (full, _) = viewport.zooming(1 / viewport.scale, point: pan.point, at: .zero)
                    setZoom(full, at: full.centered)
                }
            }) { key in
                switch key {
                case .left: panBy(x: -44, y: 0, viewport: viewport)
                case .right: panBy(x: 44, y: 0, viewport: viewport)
                case .up: panBy(x: 0, y: -44, viewport: viewport)
                case .down: panBy(x: 0, y: 44, viewport: viewport)
                case .next: browseNext(roster: roster, viewport: viewport)
                case .open: openSelected(roster: roster)
                case .stop: stopBrowsing()
                }
            }.frame(width: 0, height: 0).accessibilityHidden(true)
            .onChange(of: browsing, initial: true) { _, on in messageContext.crewBrowsing = on }
            .onDisappear { messageContext.crewBrowsing = false }
        }
    }
    // INF-1066 / INF-1147: app-owned browsing, never UIKit's unreliable scene focus.
    // Read the drawing owner's current positions only on input; the shell still observes no display tick.
    private struct KeyboardTarget {
        let id: String, task: PhoneTask, computer: String, point: CGPoint
    }
    /// The crewmate whose summary is open, or that crew browsing selects: its light replaces the held focus's.
    private func rested(_ roster: PhoneSceneRoster) -> PhoneTask? { preview ?? selectedCrew.flatMap { roster.task(selected: $0) } }
    private func keyboardTargets(roster: PhoneSceneRoster) -> [KeyboardTarget] {
        let glyphs = renderer.crew.current.glyphs.filter { roster.order[$0.task.id] != nil }.map {
            KeyboardTarget(id: $0.task.id, task: $0.task, computer: $0.group, point: $0.point)
        }
        let marks = renderer.crew.current.marks.filter { mark in
            roster.computers.contains { $0.id == mark.computerID && $0.programs.contains { $0.id == mark.task.id } }
        }.map { KeyboardTarget(id: $0.id, task: $0.task, computer: $0.computerID, point: $0.point) }
        return (glyphs + marks).sorted {
            let left = roster.order[$0.task.id] ?? roster.tasks.count, right = roster.order[$1.task.id] ?? roster.tasks.count
            return left == right ? $0.id < $1.id : left < right
        }
    }
    private func zoom(_ factor: CGFloat, viewport: PhoneSceneViewport) {
        let middle = CGPoint(x: viewport.size.width / 2, y: viewport.size.height / 2)
        let (next, offset) = viewport.zooming(factor, point: pan.point, at: middle)
        setZoom(next, at: offset)
    }
    private func panBy(x: CGFloat, y: CGFloat, viewport: PhoneSceneViewport) {
        position.scrollTo(point: viewport.clamped(CGPoint(x: pan.point.x + x, y: pan.point.y + y)))
    }
    private func browseNext(roster: PhoneSceneRoster, viewport: PhoneSceneViewport) {
        let targets = keyboardTargets(roster: roster)
        guard !targets.isEmpty else { selectedCrew = nil; return }
        let index = selectedCrew.flatMap { selected in targets.firstIndex { $0.id == selected } }
        let target = targets[((index ?? -1) + 1) % targets.count]
        selectedCrew = target.id
        position.scrollTo(point: viewport.clamped(CGPoint(x: target.point.x * viewport.scale + viewport.offset.width - viewport.size.width / 2,
                                                         y: target.point.y * viewport.scale + viewport.offset.height - viewport.size.height / 2)))
    }
    private func openSelected(roster: PhoneSceneRoster) {
        guard let target = keyboardTargets(roster: roster).first(where: { $0.id == selectedCrew }) else { return }
        preview = target.task; previewComputer = target.computer; computerPreview = nil
    }
    private func stopBrowsing() { browsing = false; selectedCrew = nil }
    private func syncClock() {
        // The captain's pick: the scene stands still where it is while a summary is open, so its brackets stay put.
        let running = visible && messageContext.cardsVisible && record == nil && preview == nil && !reduceMotion && phase == .active
        if running { CharacterCues.shown.add(renderer.character); CharacterCues.crews.add(renderer.crew) }
        else {
            CharacterCues.shown.remove(renderer.character); CharacterCues.crews.remove(renderer.crew)
            renderer.character.discardReactions(); renderer.crew.discardEffects()
        }
    }
    private func computerCard(_ computer: PhoneSceneRoster.Computer) -> some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            HStack {
                Text(computer.name).font(PhoneFont.headline)
                Spacer()
                Button { computerPreview = nil } label: { Image(systemName: "xmark").frame(width: 44, height: 44) }
                    .accessibilityLabel(PhoneMessages.phoneSceneCloseComputerPreview())
            }
            if !computer.reachable { Text(PhoneMessages.phoneSceneActivityUnknown()).foregroundStyle(PhoneTheme.secondary) }
            ForEach(computer.tasks) { task in
                Button { preview = task; previewComputer = computer.id; computerPreview = nil } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(task.key).font(PhoneFont.mono).foregroundStyle(PhoneTheme.secondary)
                        Text(task.title).font(PhoneFont.body).foregroundStyle(PhoneTheme.text)
                        Text(PhoneSceneRoster.words(task, computer: computer)).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }.buttonStyle(.plain)
            }
        }.padding(PhoneTheme.space3).background(PhoneTheme.panel, in: RoundedRectangle(cornerRadius: PhoneTheme.cardRadius))
            .overlay(RoundedRectangle(cornerRadius: PhoneTheme.cardRadius).stroke(PhoneTheme.line))
            .accessibilityElement(children: .contain).accessibilityIdentifier("crew-computer-preview")
    }
}

/// The scene's controls in the scroller's content: the first mate's accessibility, each crewmate's touch square and the
/// other computers' names. None of it observes a display tick; the drawing is `PhoneSceneSurface`'s, on its own thread.
struct PhoneSceneControls: View {
    let roster: PhoneSceneRoster
    let crew: PhoneSceneMotion
    let state: PhoneCharacter.State
    let observed: Bool
    let offset: CGSize
    let scale: CGFloat
    @Binding var preview: PhoneTask?
    @Binding var computerPreview: String?
    @Binding var previewComputer: String?
    var selection: String? = nil
    var magnifying = false

    var body: some View {
        ZStack(alignment: .topLeading) {
            PhoneSceneTouches(crew: crew, roster: roster, offset: offset, scale: scale, selection: selection) { task, computer in
                preview = task; previewComputer = computer; computerPreview = nil
            }
            Color.clear.frame(width: 280 * scale, height: 280 * scale)
                .accessibilityElement(children: .ignore).accessibilityLabel(PhoneMessages.phoneCharacterFirstMate())
                .accessibilityValue(observed ? state.rawValue : PhoneMessages.phoneSceneActivityUnknown()).accessibilityIdentifier("phone-character")
                .position(x: roster.homeX * scale + offset.width, y: roster.height / 2 * scale + offset.height)
                .allowsHitTesting(false)
            if roster.computers.count > 1 {
                // An unnamed group, the first mate's ring with no project of its own, shows no name to press.
                ForEach(roster.computers.filter { !$0.name.isEmpty }) { computer in
                    VStack(spacing: 2) {
                        Button { preview = nil; computerPreview = computer.id } label: {
                            // A gap between letters must not pass the tap to the crew touch layer behind the name.
                            Text(computer.name).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                                .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        // A finger can land on this button before the stage recognizes a two-finger pinch.
                        .disabled(magnifying)
                        .accessibilityIdentifier("crew-computer-" + computer.id)
                        if !computer.reachable { Text(PhoneMessages.phoneSceneActivityUnknown()).font(PhoneFont.caption).foregroundStyle(PhoneTheme.muted) }
                    }.position(x: computer.x * scale + offset.width, y: (roster.height / 2 + computer.radius + 24) * scale + offset.height)
                }
            }
        }
    }
}

/// INF-1066: each crewmate answers touch across its 44-point square, except where another crewmate's center is nearer,
/// so overlapping squares never let a neighbor take a tap aimed at a crewmate's own center.
struct PhoneTouchCell: Shape {
    let center: CGPoint
    let neighbors: [CGPoint]

    func path(in rect: CGRect) -> Path {
        var polygon = [CGPoint(x: rect.minX, y: rect.minY), CGPoint(x: rect.maxX, y: rect.minY),
                       CGPoint(x: rect.maxX, y: rect.maxY), CGPoint(x: rect.minX, y: rect.maxY)]
        let mid = CGPoint(x: rect.midX, y: rect.midY)
        for other in neighbors {
            let n = CGVector(dx: other.x - center.x, dy: other.y - center.y)
            let reach = n.dx * n.dx + n.dy * n.dy
            if reach == 0 || reach > 2 * rect.width * rect.width { continue }
            // Keep the half nearer this center: (p - mid) · n <= |n|² / 2.
            let side = { (p: CGPoint) in (p.x - mid.x) * n.dx + (p.y - mid.y) * n.dy - reach / 2 }
            var kept: [CGPoint] = []
            for (i, a) in polygon.enumerated() {
                let b = polygon[(i + 1) % polygon.count], sa = side(a), sb = side(b)
                if sa <= 0 { kept.append(a) }
                if (sa < 0) != (sb < 0) && sa != sb {
                    let t = sa / (sa - sb)
                    kept.append(CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t))
                }
            }
            polygon = kept
        }
        var path = Path()
        if !polygon.isEmpty { path.addLines(polygon); path.closeSubpath() }
        return path
    }
}

/// INF-1066: SwiftUI shortcuts for unmodified arrows, Tab and Space lose to the system's focus and text handling.
/// While browsing, a scene-owned responder takes first-responder status and offers them as priority key commands;
/// it resigns as soon as browsing stops, so previews, records, editing, leaving and backgrounding get the keys back.
struct PhoneBrowsingKeys: UIViewRepresentable {
    enum Key: CaseIterable { case left, right, up, down, next, open, stop }
    enum ZoomKey: String, CaseIterable { case zoomIn = "+", zoomOut = "-", reset = "0" }
    let active: Bool
    /// A section list opens with Return too; scene browsing keeps its existing Space-only activation.
    var returnOpens = false
    var keys = Key.allCases
    var yieldsToPresentations = false
    var yieldsToTextInput = false
    /// Return alone, for a list where Space and Return do different things, as a bring card's tick rows do; in place of
    /// `returnOpens`.
    var onReturn: (() -> Void)?
    var onZoom: ((ZoomKey) -> Void)?
    let handle: (Key) -> Void

    func makeUIView(context: Context) -> Responder { Responder() }
    func updateUIView(_ view: Responder, context: Context) {
        view.handle = handle
        view.returnOpens = returnOpens
        view.onReturn = onReturn
        view.onZoom = onZoom
        view.keys = keys
        view.yieldsToPresentations = yieldsToPresentations
        view.yieldsToTextInput = yieldsToTextInput
        view.active = active
        view.sync()
    }
    static func dismantleUIView(_ view: Responder, coordinator: ()) {
        view.active = false
        view.sync()
    }

    final class Responder: UIView {
        var handle: (Key) -> Void = { _ in }
        var active = false
        var returnOpens = false
        var onReturn: (() -> Void)?
        var onZoom: ((ZoomKey) -> Void)?
        var keys = Key.allCases
        var yieldsToPresentations = false
        var yieldsToTextInput = false
        private var takesKeys: Bool {
            guard active else { return false }
            if yieldsToTextInput, let window, Self.hasTextFirstResponder(window) { return false }
            guard yieldsToPresentations else { return true }
            guard let window, window.isKeyWindow, let root = window.rootViewController else { return false }
            return !Self.hasPresentation(root)
        }
        private static func hasTextFirstResponder(_ view: UIView) -> Bool {
            if view.isFirstResponder, view is UITextInput { return true }
            return view.subviews.contains { hasTextFirstResponder($0) }
        }
        // A card or sidebar can present from a child controller, not just the window root.
        private static func hasPresentation(_ controller: UIViewController) -> Bool {
            controller.presentedViewController != nil || controller.children.contains { hasPresentation($0) }
        }
        // UIKit can restore the active responder after a sheet; sync still never claims it behind one.
        override var canBecomeFirstResponder: Bool { active }
        override func didMoveToWindow() { super.didMoveToWindow(); sync() }
        func sync() {
            if takesKeys, window != nil, !isFirstResponder { becomeFirstResponder() }
            else if !active, isFirstResponder { resignFirstResponder() }
        }
        override var keyCommands: [UIKeyCommand]? {
            guard takesKeys else { return nil }
            var commands = keys.map { key in
                let input: String
                switch key {
                case .left: input = UIKeyCommand.inputLeftArrow
                case .right: input = UIKeyCommand.inputRightArrow
                case .up: input = UIKeyCommand.inputUpArrow
                case .down: input = UIKeyCommand.inputDownArrow
                case .next: input = "\t"
                case .open: input = " "
                case .stop: input = UIKeyCommand.inputEscape
                }
                let command = UIKeyCommand(input: input, modifierFlags: [], action: #selector(press(_:)))
                command.wantsPriorityOverSystemBehavior = true
                return command
            }
            if onZoom != nil {
                for key in ZoomKey.allCases {
                    let command = UIKeyCommand(input: key.rawValue, modifierFlags: [], action: #selector(press(_:)))
                    command.wantsPriorityOverSystemBehavior = true
                    commands.append(command)
                }
                let shiftedPlus = UIKeyCommand(input: "=", modifierFlags: .shift, action: #selector(press(_:)))
                shiftedPlus.wantsPriorityOverSystemBehavior = true
                commands.append(shiftedPlus)
            }
            if returnOpens || onReturn != nil {
                let command = UIKeyCommand(input: "\r", modifierFlags: [], action: #selector(press(_:)))
                command.wantsPriorityOverSystemBehavior = true
                commands.append(command)
            }
            return commands
        }
        @objc private func press(_ command: UIKeyCommand) {
            // A previously registered command can arrive after a sheet takes the window.
            guard takesKeys else { return }
            if command.input == "\r", let onReturn { onReturn(); return }
            if let input = command.input, let onZoom, let key = ZoomKey(rawValue: input == "=" ? "+" : input) {
                onZoom(key); return
            }
            let key: Key?
            switch command.input {
            case UIKeyCommand.inputLeftArrow: key = .left
            case UIKeyCommand.inputRightArrow: key = .right
            case UIKeyCommand.inputUpArrow: key = .up
            case UIKeyCommand.inputDownArrow: key = .down
            case "\t": key = .next
            case " ", "\r": key = .open
            case UIKeyCommand.inputEscape: key = .stop
            default: key = nil
            }
            if let key { handle(key) }
        }
    }
}

/// The scene's place: the scroller's latest offset, or the one the scene last asked for until the scroller reads it,
/// with the viewport that place is in. Kept outside SwiftUI's observation so a pan never re-runs the scene's body. No
/// viewport means no place yet.
final class PanReading {
    var point = CGPoint.zero
    var viewport: PhoneSceneViewport?
}
