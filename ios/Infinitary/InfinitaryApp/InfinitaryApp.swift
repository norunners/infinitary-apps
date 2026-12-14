import InfinitaryKit
import SwiftUI

@main struct InfinitaryApp: App {
    // INF-4794: the delegate owns the model, so iOS's push address, grants and notification taps reach it.
    @UIApplicationDelegateAdaptor private var delegate: PhoneAppDelegate
    private var model: PhoneModel { delegate.model }
    @State private var appearance: PhoneAppearance
    @Environment(\.scenePhase) private var phase

    init() {
        #if targetEnvironment(simulator)
        // The rest part's Secrets journey asks the disposable simulator for a damaged approval record at launch.
        let environment = ProcessInfo.processInfo.environment
        if environment["INFINITARY_ISOLATED_PHONE_TEST"] == "1", environment["INFINITARY_DAMAGED_APPROVAL"] == "1" {
            ApprovalKey.damageForPhoneCheck()
        }
        // The join part's Appearance steps ask a simulator with no fold to show Split at the fold, as an open Duo would.
        if environment["INFINITARY_ISOLATED_PHONE_TEST"] == "1", environment["INFINITARY_FOLD_SEEN"] == "1" {
            PhoneFoldSplit.saveFoldSeen()
        }
        // The iPad's Pencil steps start as if a Pencil had been seen and is expected, since a simulator has none.
        if environment["INFINITARY_ISOLATED_PHONE_TEST"] == "1", environment["INFINITARY_PENCIL_SEEN"] == "1" {
            PhonePencilTop.savePencilSeen()
        }
        #endif
        _appearance = State(initialValue: PhoneAppearance())
        // A card file's copy lives only while its viewer shows it; one the app was closed over goes here.
        PhoneCardFileStore.shared.sweep()
    }

    var body: some Scene {
        WindowGroup {
            PhoneView(model: model)
                // This device's own Theme (PhoneAppearance), set on the window so every sheet and the keyboard follow it.
                .background(PhoneWindowLook(look: appearance.look, ownThemes: appearance.ownThemes))
                .environment(appearance)
                .font(PhoneFont.body)
                .tint(PhoneTheme.accent)
                .foregroundStyle(PhoneTheme.text)
                .onChange(of: phase, initial: true) { _, phase in
                    if phase == .active { model.active(true) }
                    else if phase == .background { model.active(false) }
                }
                // INF-7417: a widget's tap names a place in the app; any other link proposes a computer to join.
                .onOpenURL { url in
                    if let link = PhoneGlanceLink(url) { model.open(link) } else { model.propose(url.absoluteString) }
                }
                // Yours: the own themes each computer last sent, kept by this device's Theme under the computer's pin.
                .onChange(of: model.connection?.ownThemes) { _, themes in
                    if let themes, let pin = model.connection?.mac.pin { appearance.heard(themes, from: pin) }
                }
                .onChange(of: model.keptPins) { _, pins in if let pins { appearance.kept(pins) } }
        }
        .commands {
            CommandGroup(after: .textEditing) {
                Button(PhoneMessages.phoneAppHideKeyboard(), action: dismissPhoneKeyboard).keyboardShortcut("k", modifiers: [.command, .shift])
            }
            PhoneFilterCommands()
        }
    }
}

@MainActor func dismissPhoneKeyboard() {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}

struct PhoneView: View {
    @Bindable var model: PhoneModel
    @State private var scanning = false
    @State private var pasting = false
    @State private var addressing = false
    @State private var linkText = ""
    /// INF-5265: the way in Your computer's Add another computer picked, opened once Settings has closed.
    @State private var addWay: PhoneAddWay?
    /// Settings while it shows, and where it was last asked to show: a panel's `point.openSettings` names a place,
    /// Settings' own button none, and Command-I and the reach line Your computer (`openSettings`).
    @State private var settings: PhoneSettingsOpening?
    @State private var filtering = false
    @State private var keyboardVisible = false
    /// The first screen's get-Infinitary link or sample row, while a keyboard rings it; nowhere until a key is pressed.
    @State private var firstScreenRing: String?
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            Group {
                if model.removed {
                    // INF-589 item 11: Removed takes the first screen's shape, with one Join again, fitted and centered (INF-1312).
                    firstScreen(PhoneMessages.phoneJoinRemovedTitle(),
                        PhoneMessages.phoneJoinRemovedLine()) {
                        Button(PhoneMessages.phoneJoinAgain()) { model.dismissRemoved() }
                            .buttonStyle(PhoneChoiceStyle(.primary)).accessibilityIdentifier("join-again")
                    }
                } else if let session = model.shown {
                    connected(session)
                } else {
                    joinScreen
                }
            }
            .background(PhoneTheme.background)
            // INF-1208's direction C: the one-row bar on a foldable too, in place of iOS 27.1's rail (`PhoneOneRowBar`).
            .phoneOneRowBar()
            .navigationTitle("Infinitary")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // INF-1062, the captain's one-row bar: Settings at the left, the strip in the middle (PhoneWorkspace),
                // Filter at the right (INF-2820 piece 2). While the keyboard is open, Done takes Settings' place.
                // INF-1517: the one-icon buttons take the system's own 44-point circle, with no wider frame of ours.
                if keyboardVisible {
                    ToolbarItem(placement: .topBarLeading) {
                        Button(PhoneMessages.phoneCommonDone(), action: dismissPhoneKeyboard)
                            .frame(minWidth: 44, minHeight: 44)
                            .keyboardShortcut("k", modifiers: [.command, .shift])
                            .accessibilityIdentifier("dismiss-phone-keyboard")
                    }
                } else if model.shown != nil, !model.removed {
                    ToolbarItem(placement: .topBarLeading) {
                        // INF-2820 piece 2: with the computer button gone, Settings' value gives the computer shown and
                        // the reach line's words, which keep the time it went out of reach that the button gave VoiceOver.
                        Button { openSettings() } label: { PhoneSymbol.settings.image }
                            .accessibilityLabel(PhoneMessages.phoneCommonSettings())
                            .accessibilityValue(model.shown.map { PhoneMessages.phoneSettingsComputerSummary(computer: $0.mac.name, reach: $0.reachLine) } ?? "")
                            .accessibilityIdentifier("phone-settings")
                            .keyboardShortcut(",", modifiers: .command)
                    }
                }
                if model.shown == nil || model.removed {
                    ToolbarItem(placement: .principal) { Text("Infinitary").font(PhoneFont.headline).accessibilityAddTraits(.isHeader) }
                }
                // INF-2820 piece 2, the captain's "Filter button": Filter takes the computer button's place, which Your
                // computer in Settings replaced (piece 1); with one project or none to pick the slot stays empty.
                if let session = model.shown, !model.removed, session.projectFilterShown {
                    ToolbarItem(placement: .topBarTrailing) {
                        PhoneFilterButton(session: session) { filtering = true }
                    }
                }
            }
            .background {
                // Command-I still opens Settings at Your computer, with no button of its own in the bar.
                if model.shown != nil, !model.removed {
                    Button(PhoneMessages.phoneAppYourComputer()) { openSettings(.computer) }
                        .keyboardShortcut("i", modifiers: .command).hidden()
                }
            }
            .focusedSceneValue(\.phoneProjectFilter, model.shown.flatMap { session in
                model.removed ? nil : PhoneProjectFilterActions(offered: session.projectFilterShown, focused: session.projectFocus != nil,
                                                               open: { filtering = true }, clear: { session.savedProjectFocus = nil })
            })
            .sheet(isPresented: $filtering) {
                if let session = model.shown { PhoneFilterSheet(session: session) }
            }
            .sheet(item: $settings, onDismiss: openAddWay) { opening in
                if let session = model.shown {
                    PhoneSettingsSheet(session: session, request: opening.request, model: model,
                                       leave: { named in Task { await model.leave(named) } },
                                       forget: { pin in model.forgetMac(pin) }, add: { way in addWay = way })
                        .environment(model.secrets).environment(model.google).environment(model.settings).environment(model.pushes)
                }
            }
            .onPhoneKeyboard { up in keyboardVisible = up }
            .onChange(of: model.shown == nil || model.removed) { _, unavailable in
                if unavailable { settings = nil }
            }
            .safeAreaInset(edge: .bottom) {
                if let problem = model.problem {
                    VStack(spacing: PhoneTheme.space2) {
                        Text(problem).font(PhoneFont.callout).foregroundStyle(PhoneTheme.warning)
                            .accessibilityIdentifier("problem")
                        if model.canOfferTailscaleForJoin {
                            Button(PhoneMessages.phoneTailscaleTurnOnForJoin()) {
                                model.turnOnTailscaleForFailedJoin()
                            }
                            .buttonStyle(PhoneChoiceStyle(.primary))
                            .accessibilityIdentifier("join-turn-on-tailscale")
                            .phoneStop(Self.turnOnTailscaleStop, PhoneStopRing(at: firstScreenRing), outset: 4)
                        }
                    }
                    .padding().frame(maxWidth: .infinity).background(PhoneTheme.surface)
                }
            }
            .sheet(item: Binding(
                get: { model.tailscaleJoinSignInURL.map(TailscaleSignInURL.init(url:)) },
                set: { if $0 == nil { model.tailscaleJoinSignInURL = nil } }
            ), onDismiss: {
                Task { await model.dismissTailscaleJoinSignIn() }
            }) { item in
                TailscaleSafariSheet(url: item.url)
            }
            .sheet(isPresented: $scanning) {
                NavigationStack {
                    CodeScanner(scanned: { value in scanning = false; model.propose(value) },
                                failed: { words in scanning = false; model.problem = words })
                        .phoneTitle(PhoneMessages.phoneJoinScanTitle())
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button(PhoneMessages.phoneCommonCancel()) { scanning = false } } }
                }
            }
            .sheet(isPresented: $pasting) {
                NavigationStack {
                    ScrollView {
                        VStack(alignment: .leading, spacing: PhoneTheme.space4) {
                            Text(PhoneMessages.phoneJoinPasteHelp())
                                .font(PhoneFont.callout).foregroundStyle(PhoneTheme.secondary)
                            TextField(PhoneMessages.phoneJoinPasteField(), text: $linkText, axis: .vertical)
                                .textFieldStyle(.phone)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                                .privacySensitive().accessibilityIdentifier("join-link")
                            // INF-1312: one row, Paste at the leading edge and Continue fitted at the trailing edge.
                            PhoneChoiceRow {
                                PasteButton(payloadType: String.self) { strings in linkText = strings.first ?? "" }
                                    .layoutValue(key: PhoneChoiceRow.Leading.self, value: true)
                                Button(PhoneMessages.phoneCommonContinue()) {
                                    let text = linkText; linkText = ""; pasting = false; model.propose(text)
                                }.buttonStyle(PhoneChoiceStyle(.primary))
                                    .disabled(linkText.isEmpty).accessibilityIdentifier("read-link")
                            }
                        }.padding(PhoneTheme.space5).frame(maxWidth: 468).frame(maxWidth: .infinity)
                    }
                    .phoneTitle(PhoneMessages.phoneJoinPasteTitle())
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button(PhoneMessages.phoneCommonCancel()) { linkText = ""; pasting = false } } }
                }.phoneSheetSurface()
            }
            .sheet(isPresented: Binding(get: { addressing || model.addressJoin != nil },
                                        set: { if !$0 { model.cancelAddressJoin(); addressing = false } })) {
                PhoneAddressSheet(model: model, close: { addressing = false })
            }
            // Once the computer answers its link, the sheet closes and the phone joins with it.
            .onChange(of: model.busy) { _, busy in if busy { addressing = false } }
            // An alert keeps Cancel beside Join; the link may come from a scan, a paste or another app, with no button to anchor to.
            .alert(joinWords.title, isPresented: Binding(
                get: { model.proposal != nil && !model.busy },
                set: { if !$0 && !model.busy { model.proposal = nil } }
            )) {
                Button(joinWords.button) { model.join() }.accessibilityIdentifier("confirm-join")
                Button(PhoneMessages.phoneCommonCancel(), role: .cancel) { model.proposal = nil }
            } message: {
                Text(PhoneMessages.phoneJoinConfirmLine())
            }

        }
    }

    /// Shows Settings where it is asked to, or moves the open sheet there in place. A new item would have a new id, and
    /// SwiftUI dismisses the open sheet and presents another for it: a tap during that slide is lost, as in a join
    /// part's timeout where one Command-Comma reached this twice while the app was busy.
    private func openSettings(_ place: PhoneSettingsRequest.Where = .list) {
        if settings == nil { settings = PhoneSettingsOpening(request: PhoneSettingsRequest(place: place)) }
        else { settings?.ask(place) }
    }

    /// Opens the way in picked under Add another computer, once Settings has gone.
    private func openAddWay() {
        guard let way = addWay else { return }
        addWay = nil
        switch way {
        case .scan: scanning = true
        case .paste: pasting = true
        case .address: addressing = true
        }
    }

    private var joinWords: (title: String, button: String) {
        guard let computer = model.proposal?.computer else {
            return (PhoneMessages.phoneJoinConfirmTitle(), PhoneMessages.phoneJoinConfirm())
        }
        return (PhoneMessages.phoneJoinConfirmTitleNamed(computer: computer), PhoneMessages.phoneJoinConfirmNamed(computer: computer))
    }

    /// The first screen's shape, as the Mac's first launch: the first mate above a heading and the line under it, then its controls.
    private func firstScreen(_ heading: String, _ line: String, @ViewBuilder controls: () -> some View) -> some View {
        ScrollView {
            VStack(spacing: PhoneTheme.space5) {
                PhoneCharacter().frame(width: 150, height: 150)
                VStack(spacing: PhoneTheme.space3) {
                    Text(heading).font(PhoneFont.display).foregroundStyle(PhoneTheme.text)
                    Text(line).font(PhoneFont.callout).foregroundStyle(PhoneTheme.secondary)
                }.multilineTextAlignment(.center)
                controls()
            }.padding(PhoneTheme.space5).frame(maxWidth: 468)
                .frame(maxWidth: .infinity)
        }
    }

    // INF-589 item 13: a welcome, in the Mac's first-launch words, rather than a sentence that reads as a fault.
    private var joinScreen: some View {
        firstScreen(PhoneMessages.phoneJoinWelcomeTitle(), PhoneMessages.phoneJoinWelcomeLine()) {
            // Without Infinitary on a computer there is nothing to join, so the screen says so, and where to get it, first.
            VStack(spacing: PhoneTheme.space2) {
                Text(PhoneMessages.phoneJoinNeedsComputer()).foregroundStyle(PhoneTheme.secondary)
                if let downloads = URL(string: PhoneContract.downloadsPage) {
                    Link(PhoneMessages.phoneJoinGetInfinitary(), destination: downloads)
                        .foregroundStyle(PhoneTheme.accent).frame(minHeight: 44).accessibilityIdentifier("get-infinitary")
                        .phoneStop(Self.getInfinitaryStop, PhoneStopRing(at: firstScreenRing), outset: 4)
                }
            }.font(PhoneFont.caption).multilineTextAlignment(.center)
            if model.busy { ProgressView(PhoneMessages.phoneJoinJoining()).accessibilityIdentifier("joining") }
            // INF-1312: the three ways in are rows in one list, each with its symbol and one line of guidance.
            PhoneList {
                Button { scanning = true } label: {
                    PhoneRow(symbol: .scan, title: PhoneMessages.phoneJoinScanTitle(), line: PhoneMessages.phoneJoinScanLine(), chevron: true)
                }.accessibilityIdentifier("scan-code")
                Button { pasting = true } label: {
                    PhoneRow(symbol: .link, title: PhoneMessages.phoneJoinPasteTitle(), line: PhoneMessages.phoneJoinPasteLine(), chevron: true)
                }.accessibilityIdentifier("paste-link")
                // INF-1183: a computer away from this network, reached by the address its person signs in with.
                Button { addressing = true } label: {
                    PhoneRow(symbol: .at, title: PhoneMessages.phoneJoinAddressTitle(), line: PhoneMessages.phoneJoinAddressLine(), chevron: true)
                }.accessibilityIdentifier("join-by-address")
            }.buttonStyle(PhoneRowStyle()).disabled(model.busy)
            // The sample: made-up work the app's own views draw, to look around before any computer is joined.
            PhoneList {
                Button { model.openSample() } label: {
                    PhoneRow(symbol: .cards, title: PhoneMessages.phoneSampleOpenTitle(), line: PhoneMessages.phoneSampleOpenLine(), chevron: true)
                }.accessibilityIdentifier("open-sample")
                    .phoneStop(Self.openSampleStop, PhoneStopRing(at: firstScreenRing))
            }.buttonStyle(PhoneRowStyle()).disabled(model.busy)
            // Nearby is one plain line: the way to find a computer, or each computer announcing Infinitary.
            VStack(spacing: 0) {
                if model.nearby.macs.isEmpty {
                    Text(model.nearby.problem ?? PhoneMessages.phoneJoinNearbyEmpty())
                        .font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary).multilineTextAlignment(.center)
                }
                ForEach(model.nearby.macs) { mac in
                    Button { scanning = true } label: {
                        HStack(spacing: PhoneTheme.space2) {
                            Circle().fill(PhoneTheme.accent).frame(width: 6, height: 6)
                            Text(mac.name).foregroundStyle(PhoneTheme.text)
                            Text(PhoneMessages.phoneJoinNearbyScan()).foregroundStyle(PhoneTheme.secondary)
                        }.font(PhoneFont.callout).frame(minHeight: 44).contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityLabel(PhoneMessages.phoneJoinNearbyScanLabel(computer: mac.name))
                }
            }.disabled(model.busy)
        }
        // SwiftUI focus never takes Tab here, so the scene's native keyboard owner walks the link and the sample row, as a
        // Settings page walks its stops: Tab or Down puts the ring on the first, then moves it, and Return or Space presses.
        .background {
            PhoneBrowsingKeys(active: !model.busy, returnOpens: true, keys: [.up, .down, .next, .open, .stop],
                              yieldsToPresentations: true) { key in
                let stops = [Self.getInfinitaryStop, Self.openSampleStop]
                    + (model.canOfferTailscaleForJoin ? [Self.turnOnTailscaleStop] : [])
                let at = firstScreenRing.flatMap { stops.firstIndex(of: $0) }
                switch key {
                case .up: firstScreenRing = stops[max((at ?? 1) - 1, 0)]
                case .down: firstScreenRing = stops[at.map { min($0 + 1, stops.count - 1) } ?? 0]
                case .next: firstScreenRing = stops[at.map { ($0 + 1) % stops.count } ?? 0]
                case .open: pressFirstScreen(firstScreenRing)
                case .stop: firstScreenRing = nil
                case .left, .right: break
                }
            }.frame(width: 0, height: 0).accessibilityHidden(true)
        }
    }

    private static let getInfinitaryStop = "get-infinitary" // i18n-exempt: a keyboard stop's name, not shown
    private static let openSampleStop = "open-sample" // i18n-exempt: a keyboard stop's name, not shown
    private static let turnOnTailscaleStop = "turn-on-tailscale" // i18n-exempt: a keyboard stop's name, not shown

    private func pressFirstScreen(_ stop: String?) {
        switch stop {
        case Self.getInfinitaryStop: if let downloads = URL(string: PhoneContract.downloadsPage) { openURL(downloads) }
        case Self.openSampleStop: model.openSample()
        case Self.turnOnTailscaleStop: model.turnOnTailscaleForFailedJoin()
        default: break
        }
    }

    // INF-589 item 11: out of reach is said once, by the reach line under the bar; no strip repeats it.
    private func connected(_ session: ReadOnlySession) -> some View {
        // The sample hands no computer this phone's notifications, so every push site reads none for it.
        let pushes = session.isSample ? nil : model.pushes
        let tailscaleOffer: (@MainActor () -> Void)? = model.canOfferTailscaleForJoin ? { @MainActor in model.turnOnTailscaleForFailedJoin() } : nil
        let tailscaleRing = Binding<Bool>(
            get: { firstScreenRing == Self.turnOnTailscaleStop },
            set: { on in
                if on { firstScreenRing = Self.turnOnTailscaleStop }
                else if firstScreenRing == Self.turnOnTailscaleStop { firstScreenRing = nil }
            }
        )
        let workspace = PhoneWorkspace(session: session,
            tasks: PhoneTasks(session: session), composer: MessageComposer(session: session))
            .environment(\.phoneTailscaleJoinOffer, tailscaleOffer)
            .environment(\.phoneTailscaleJoinRing, tailscaleRing)
        return workspace
            .environment(model.secrets)
            .environment(\.phoneOpenSettings) { place in openSettings(.place(place)) }
            .environment(\.phoneOpenComputer) { openSettings(.computer) }
            .environment(\.phoneOpenFilter) { filtering = true }
            .environment(\.phoneSentSession, session)
            .environment(\.phoneGlanceOpening, model.glanceOpening)
            .environment(\.phonePushAsking, pushes?.asking == true)
            // The sample's made-up work never reaches the Home Screen widgets, which keep saying no computer is joined.
            .background { if !session.isSample { PhoneGlanceWatch(session: session, writer: model.glance) } }
            .environment(\.phoneLeaveSample) { model.leaveSample() }
            .id(session.mac.deviceID)
            // INF-589 item 12: a soft tap when the computer comes back after it was lost.
            .sensoryFeedback(.phone, trigger: session.returns)
            .modifier(PhonePushAsk(pushes: pushes, computer: session.mac.name))
            // INF-4794: a notification for a card that left the stage goes too, and one for a card seen anywhere.
            .onChange(of: session.cards.filter { !session.hasSeen($0) }.map(\.id)) {
                guard session.contact == "in-reach", let pushes else { return }
                Task { await pushes.clear(stage: session.cards, seen: session.hasSeen, computer: session.mac.pin) }
            }
    }

}

/// One showing of Settings, and where it was last asked to show; asking again keeps the showing and its id.
struct PhoneSettingsOpening: Identifiable {
    let id = UUID()
    private(set) var request: PhoneSettingsRequest

    mutating func ask(_ place: PhoneSettingsRequest.Where) {
        request = PhoneSettingsRequest(place: place, number: request.number + 1)
    }
}

/// Where Settings is asked to show: its list, a panel's place, or Your computer.
struct PhoneSettingsRequest: Equatable {
    enum Where: Equatable { case list, place(PhoneSettingsPlace), computer }
    let place: Where
    /// Counts the asks of one showing, so asking again for the place last asked still moves the sheet back there, as
    /// Command-Comma from a page under the list does after an earlier Command-Comma.
    var number = 0
}
