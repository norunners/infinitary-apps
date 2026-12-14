import CryptoKit
import InfinitaryKit
import Observation
import SwiftUI
@preconcurrency import WebKit

/// A separate, nonpersistent web process holds only its own card: the shown one or one beside it in the row. No account or
/// Mac URL enters it.
@MainActor @Observable final class CardWebHost: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    var height: CGFloat = 48
    var drawn = false
    var busy = false
    var chosen = false
    var changing: Bool { busy || chosen }
    var failure: String?
    var reading: PhoneJSON = .object(["answers": .array([])])
    var presentation: PhoneJSON?
    /// INF-3881: a part of the body, such as the map, asked to open live in a cover of its own: its index and where it stood.
    var expansion: PhoneJSON?
    /// In a cover, where its part last said it stands, which Done hands back to the card.
    private(set) var place: PhoneJSON?
    var notice: String?
    /// A field in the body holds the keyboard.
    var typing = false
    private(set) var card: PhoneCard
    private let session: ReadOnlySession
    private var view: WKWebView?
    private var assets: CardAssets?
    private var watchdog: Task<Void, Never>?
    private var collection: (id: UUID, continuation: CheckedContinuation<PhoneJSON, Error>)?
    private var collectionTimeout: Task<Void, Never>?
    private var watch = CardWatchdog()
    private var theme = "light"
    /// The color theme the body draws on `theme`, or none (docs/themes.md, "On the phone").
    private var colorTheme: PhoneDrawnTheme?
    /// The device's Text Size as a factor of the Mac's sizes (`PhoneTextSize`), which the page draws the body at.
    private var textScale = 1.0
    private(set) var revealed = false
    /// INF-3110: the card sits beside the shown one in the row, so its body is one closed element with no name, which
    /// no search reaches; WebKit ignores the hidden-children flag, so this is the only way to keep its page out.
    var aside = false { didSet { if aside != oldValue { applyReach() } } }
    /// The height the page last reported its body drew at; `height` is the frame native code asks the view for.
    private var bodyHeight: CGFloat = 48
    /// The answers the body starts with, which another screen's draft adds to until the body is born.
    @ObservationIgnored private var fill: PhoneJSON
    /// The page was handed the body, and the body was born and can take answers (INF-5445 piece 2).
    @ObservationIgnored private var mounted = false
    @ObservationIgnored private var bodyReady = false
    private let heightLag: TimeInterval
    /// INF-1524: a settle card draws its fact strip in a second, read-only host pinned above its choices, as the Mac does.
    /// INF-3881: a cover draws one part of the same body live and read-only, filling the screen (`covering`).
    enum Part { case body, facts, cover }
    private let part: Part
    private let covering: PhoneJSON?
    private let keys: [String]
    /// The body's own fact strip, once the page has split it off; nil when the card takes none.
    var facts: String?
    var onReading: ((PhoneJSON) -> Void)?
    var onDrawn: (() -> Void)?
    var onLink: ((URL) -> Void)?
    var onDraft: ((String) -> Void)?
    var onTask: ((String) -> Void)?
    /// A press on one of the body's sound clips' Listen buttons: the clip's served name, caption and length.
    var onSound: ((PhoneJSON) -> Void)?
    /// INF-3296's phone piece: a part or selected words to note, in the body view's points, which the card's popover
    /// opens on; the frame went back to how the card's notes stand; Point at ended in the body.
    var onAnnotate: ((PhoneJSON, CGRect) -> Void)?
    var onAnnotationIdle: (() -> Void)?
    var onPointExit: (() -> Void)?
    /// The body's own Enter or Shift+Enter on a question moved to another one, which the card's scroller brings into view.
    var onQuestioned: ((QuestionStep) -> Void)?
    /// The card takes notes, so the selection's menu offers Annotate.
    var annotates = false { didSet { (view as? CardBodyView)?.annotates = annotates } }
    /// INF-3460: the row keeps this body loaded while its card sits beside the shown one, and moves its one view between the
    /// edge it loads behind and the card that shows it, so a view leaving the screen never closes it; the row closes it.
    var kept = false
    /// The slots this body's one view can sit in, oldest first; the newest one made holds the view. A slot that leaves while
    /// it holds the view hands it to the newest slot still standing: the Swipe to decide deck builds a passing slot for the
    /// card that comes up as a throw lands, and the card's own pane would keep an empty slot once it went (INF-11145).
    @ObservationIgnored private var slots: [WeakSlot] = []
    func placed(_ slot: CardWebSlot) {
        slots.removeAll { $0.slot == nil || $0.slot === slot }
        slots.append(WeakSlot(slot: slot))
    }
    /// The newest slot still standing once `slot` leaves.
    func unplaced(_ slot: CardWebSlot) -> CardWebSlot? {
        slots.removeAll { $0.slot == nil || $0.slot === slot }
        return slots.last?.slot
    }
    var placedView: WKWebView? { view }

    init(card: PhoneCard, session: ReadOnlySession, fill: PhoneJSON, part: Part = .body, keys: [String] = [],
         heightLag: TimeInterval = 0, covering: PhoneJSON? = nil) {
        self.card = card; self.session = session; self.fill = fill; self.part = part; self.keys = keys
        self.heightLag = heightLag; self.covering = part == .cover ? covering : nil
        granted = Self.liveReads(card, part: part)
    }

    /// INF-5531 piece 2: the live reads and views the body's own script may subscribe to now, as the Mac grants them
    /// (docs/ui-plugins.md, "A card's reads"): the ones the card's crewmate declared, only while the card is open, and none
    /// to a past card, a fact strip or a cover, as on the Mac. An empty object grants nothing.
    static func liveReads(_ card: PhoneCard, part: Part) -> PhoneJSON {
        guard part == .body, !card.isPast, card.value["ended"] == .null else { return .object([:]) }
        var fields: [String: PhoneJSON] = [:]
        for key in ["reads", "sql"] where !card.value[key].list.isEmpty { fields[key] = .array(card.value[key].list.filter { $0.text != nil }) }
        return .object(fields)
    }
    /// What the page grants the body now, and the session's pushes it hears while it grants any.
    @ObservationIgnored private var granted: PhoneJSON
    @ObservationIgnored private var hearing: UUID?
    private var grantsReads: Bool { granted != .object([:]) }

    /// The card changed under the body, as when its author ended it: a read it no longer grants ends at once in the page,
    /// whose body keeps what it drew.
    func declare(_ next: PhoneCard) {
        let reads = Self.liveReads(next, part: part)
        guard reads != granted else { return }
        granted = reads
        hearReads()
        guard mounted, let view, let value = try? reads.foundation else { return }
        view.callAsyncJavaScript("window.phoneCard?.reads(value)", arguments: ["value": value], in: nil, in: .page, completionHandler: nil)
    }

    /// While the body may read live, the session hands the page each push and reload its reads read again on.
    private func hearReads() {
        if grantsReads, hearing == nil {
            hearing = session.hearReads(push: { [weak self] channel, payload in
                guard let self, let view = self.view, self.mounted, let value = try? payload.foundation else { return }
                view.callAsyncJavaScript("window.phoneCard?.push(channel, payload)", arguments: ["channel": channel, "payload": value],
                                         in: nil, in: .page, completionHandler: nil)
            }, resync: { [weak self] in
                guard let self, self.mounted else { return }
                self.view?.evaluateJavaScript("window.phoneCard?.resync()", completionHandler: nil)
            })
        } else if !grantsReads, let hearing {
            session.stopHearingReads(hearing); self.hearing = nil
        }
    }

    /// INF-1574: the isolated phone gate's stand-in for a loaded computer, where a retried body's drawn height reaches
    /// its native frame this many seconds after the page reports it.
    static var retriedHeightLag: TimeInterval {
        #if targetEnvironment(simulator)
        let environment = ProcessInfo.processInfo.environment
        guard environment["INFINITARY_ISOLATED_PHONE_TEST"] == "1" else { return 0 }
        return TimeInterval(environment["INFINITARY_TEST_RETRIED_CARD_LAG"] ?? "") ?? 0
        #else
        0
        #endif
    }

    /// The body's one view: made and loaded the first time, then the same view, already drawn, wherever it shows next.
    func makeView(theme: String, colorTheme: PhoneDrawnTheme?) -> WKWebView {
        if let view { updateTheme(theme, colorTheme: colorTheme); return view }
        self.theme = theme
        self.colorTheme = colorTheme
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        configuration.allowsInlineMediaPlayback = true
        let assets = CardAssets(session: session)
        self.assets = assets
        configuration.setURLSchemeHandler(assets, forURLScheme: "app-frame")
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "cardHost")
        // INF-3110: the body's own sideways controls, read in a world of their own, which the row's swipe leaves alone.
        configuration.userContentController.addUserScript(CardClaims.script)
        configuration.userContentController.add(CardClaimsReader(), contentWorld: CardClaims.world, name: CardClaims.handler)
        // INF-3468: where the body's focused text box sits, so the card keeps a margin under the whole box as it types.
        configuration.userContentController.addUserScript(CardFocus.script)
        configuration.userContentController.add(CardFocusReader(), contentWorld: CardFocus.world, name: CardFocus.handler)
        let view = CardBodyView(frame: .zero, configuration: configuration)
        view.onLayout = { [weak self] in self?.revealIfShown() }
        view.onTyping = { [weak self] typing in self?.typing = typing }
        view.onQuestionKey = { [weak self] key, shift in self?.questionKey(key, shift: shift) }
        view.annotates = annotates
        view.onAnnotateSelection = { [weak self] in self?.annotateSelection() }
        view.allowsLinkPreview = false
        view.navigationDelegate = self; view.uiDelegate = self
        view.isOpaque = false; view.backgroundColor = .clear; view.scrollView.backgroundColor = .clear
        // INF-944 items 1 and 2: the card's native scroller is the only one. The web view is always as tall as its
        // body, takes no safe-area insets of its own and cannot be zoomed, so it never scrolls inside the card.
        view.scrollView.isScrollEnabled = false
        view.scrollView.bounces = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.minimumZoomScale = 1; view.scrollView.maximumZoomScale = 1
        view.scrollView.pinchGestureRecognizer?.isEnabled = false
        view.accessibilityIdentifier = identifier
        // INF-1263 / INF-1651: until the reveal, the body is one closed accessibility element that takes no taps.
        // WebKit ignores the hidden-children flag, and hiding the frame inside the page sticks on iOS 27.0.
        view.isAccessibilityElement = true; view.isUserInteractionEnabled = false
        // INF-1337: the card's own scroller or swipe moves this whole view with the finger, which the page cannot tell.
        view.addGestureRecognizer(PressMoveWatch { [weak self] in self?.pressMoved() })
        self.view = view
        applyReach()
        // Agent HTML is assigned to an opaque iframe's srcdoc, never interpolated into this parent.
        // Its own hash policy narrows this parent's inline permission. Neither realm can use the network.
        // INF-3460: a kept body that drew while it moved between places is revealed once it reaches the window again.
        view.onWindow = { [weak self] in self?.loadOnWindow(); self?.revealIfShown() }
        page = """
        <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' app-frame://runtime; style-src 'unsafe-inline'; frame-src about:; img-src data: app-frame:; font-src app-frame:; base-uri 'none'; form-action 'none'">
        <style>html,body{margin:0;padding:0;background:transparent}iframe{width:100%;border:0}</style>
        <script src="app-frame://runtime/CardHost.generated.js"></script></head><body></body></html>
        """
        loadOnWindow()
        watch = CardWatchdog()
        watchdog = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled, let self else { return }
                // INF-804: only a shown card can stall. WebKit pauses a card behind another tab or in the background,
                // and a page still loading is WebKit starting the card's own process, which a busy device can take a while to do.
                let page = self.view
                let shown = UIApplication.shared.applicationState == .active && page?.window != nil && page?.isLoading == false
                switch self.watch.look(shown: shown) {
                case .wait: continue
                case .stalled: self.fail(); return
                case .ping(let seq):
                    page?.evaluateJavaScript("window.phoneCard?.ping(\(seq))") { [weak self] _, _ in self?.watch.pageAnswered(seq) }
                }
            }
        }
        return view
    }

    private var page: String?
    /// A body built behind another tab loads only once it is on the screen. WebKit suspends a hidden view's process, and a
    /// page that began loading there drew about half a minute after its tab showed again, its choices unusable until then.
    private func loadOnWindow() {
        guard let view, view.window != nil, let page else { return }
        self.page = nil
        view.loadHTMLString(page, baseURL: nil)
    }

    func close() {
        watchdog?.cancel(); watchdog = nil
        if let id = collection?.id { finishCollection(id, .failure(PhoneRequestError(PhoneMessages.phoneCardWebNoAnswer()))) }
        onReading = nil; onDrawn = nil; onLink = nil; onDraft = nil; onTask = nil
        onAnnotate = nil; onAnnotationIdle = nil; onPointExit = nil; onQuestioned = nil
        view?.configuration.userContentController.removeScriptMessageHandler(forName: "cardHost", contentWorld: .page)
        view?.configuration.userContentController.removeScriptMessageHandler(forName: CardClaims.handler, contentWorld: CardClaims.world)
        view?.configuration.userContentController.removeScriptMessageHandler(forName: CardFocus.handler, contentWorld: CardFocus.world)
        assets?.cancel(); assets = nil
        view?.stopLoading(); view?.navigationDelegate = nil; view?.uiDelegate = nil; view = nil
        detachDraft?(); detachDraft = nil
        if let hearing { session.stopHearingReads(hearing); self.hearing = nil }
    }

    /// INF-5445 piece 2: lets go of the card's draft when the body closes.
    @ObservationIgnored var detachDraft: (@MainActor () -> Void)?
    /// Another screen changed the card's draft: a born body takes the answers by name and reads them back, and true says
    /// so. A body not yet born starts with them, and false asks the draft to keep them for the next body too.
    func fill(_ answers: PhoneJSON) -> Bool {
        guard part == .body, !card.isPast, failure == nil else { return false }
        if !bodyReady { fill = .array(PhoneDraftSync.withDraftAnswers(fill.list, answers.list)) }
        // Before its birth the page takes the whole fill, the mount's answers with every one that arrived since.
        guard mounted, let view, let argument = try? (bodyReady ? answers : fill).foundation else { return false }
        view.callAsyncJavaScript("window.phoneCard?.fill(answers)", arguments: ["answers": argument], in: nil, in: .page, completionHandler: nil)
        return bodyReady
    }
    private func fail() { failure = PhoneMessages.phoneCardWebStopped(); close() }

    func updateTheme(_ theme: String, colorTheme: PhoneDrawnTheme?) {
        guard theme != self.theme || colorTheme != self.colorTheme else { return }
        self.theme = theme
        self.colorTheme = colorTheme
        view?.evaluateJavaScript("window.phoneCard?.theme('\(theme == "dark" ? "dark" : "light")', \(PhoneDrawnTheme.script(colorTheme)))",
                                 completionHandler: nil)
    }

    /// The finger on the body moved on the screen farther than a press may: the page leaves that press to WebKit.
    private func pressMoved() {
        guard drawn else { return }
        view?.evaluateJavaScript("window.phoneCard?.pressMoved()", completionHandler: nil)
    }

    /// The device's Text Size: a body not yet mounted takes it with its mount, and a shown one redraws at it in place.
    func updateTextScale(_ scale: Double) {
        guard scale != textScale else { return }
        textScale = scale
        view?.callAsyncJavaScript("window.phoneCard?.textScale(value)", arguments: ["value": scale], in: nil, in: .page, completionHandler: nil)
    }

    /// INF-1263 / INF-1574: the body takes taps and reaches accessibility, and the footer enables, only once
    /// the view's own layout holds the drawn height, so nothing is offered where the 48-point placeholder clipped it.
    /// A SwiftUI update that reads `drawn` runs before that layout, so it cannot be the signal. The reveal waits one
    /// main-queue turn, so no view update or layout pass changes what the footer reads.
    func revealIfShown() {
        guard isShown else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, self.isShown else { return }
            self.revealed = true
            self.view?.isUserInteractionEnabled = true
            self.applyReach()
            UIAccessibility.post(notification: .layoutChanged, argument: nil)
        }
    }
    private func applyReach() {
        guard let view else { return }
        view.accessibilityIdentifier = aside ? nil : identifier
        view.isAccessibilityElement = aside || !revealed
    }
    private var identifier: String { part == .facts ? "card-facts" : part == .cover ? "card-diagram" : "card-body" }
    private var isShown: Bool {
        guard drawn, !revealed, let view else { return false }
        // A cover's frame fills the cover, whatever height its body drew at.
        if part == .cover { return view.bounds.height > 0 }
        return abs(view.bounds.height - bodyHeight) < 0.5
    }

    func beginChange() -> Bool {
        guard !changing, session.canChange else { return false }
        busy = true
        return true
    }

    /// A failed body may use its last observed draft, never label it as a fresh reading.
    /// A timeout during this press still refuses it; only a later deliberate press takes this fallback.
    func submissionReading() async throws -> (value: PhoneJSON, fresh: Bool) {
        if failure != nil, reading["of"].numeric != nil { return (reading, false) }
        return (try await collect(), true)
    }

    func collect() async throws -> PhoneJSON {
        guard drawn, let view, failure == nil, collection == nil else { throw PhoneRequestError(PhoneMessages.phoneCardWebNotReady()) }
        return try await withCheckedThrowingContinuation { continuation in
            let id = UUID()
            collection = (id, continuation)
            // The JavaScript timeout cannot run if the web process is stalled. Native chrome must still recover.
            collectionTimeout = Task { [weak self] in
                try? await Task.sleep(for: .seconds(4))
                guard !Task.isCancelled else { return }
                self?.finishCollection(id, .failure(PhoneRequestError(PhoneMessages.phoneCardWebNoAnswer())))
            }
            view.callAsyncJavaScript("return await window.phoneCard.collect()", arguments: [:], in: nil, in: .page) { [weak self] result in
                do { self?.finishCollection(id, .success(try PhoneJSON.read(result.get()))) }
                catch { self?.finishCollection(id, .failure(PhoneRequestError(PhoneMessages.phoneCardWebNoAnswer()))) }
            }
        }
    }
    private func finishCollection(_ id: UUID, _ result: Result<PhoneJSON, Error>) {
        guard let pending = collection, pending.id == id else { return }
        collection = nil; collectionTimeout?.cancel(); collectionTimeout = nil
        pending.continuation.resume(with: result)
    }

    /// INF-3296: how the card's notes stand, for the frame to light: Point at, the queued notes and the one being
    /// written. The notes go whole to the card's own page, which hands the frame their targets and never a comment.
    /// `clearsSelection` drops the words selected in the body, as a text note just queued leaves (INF-3746).
    func annotate(mode: Bool, queued: [PhoneJSON], current: PhoneJSON?, clearsSelection: Bool = false) {
        guard drawn, failure == nil, let view else { return }
        var state: [String: PhoneJSON] = ["mode": .bool(mode), "queued": .array(queued)]
        if clearsSelection { state["clear"] = .bool(true) }
        if let current { state["current"] = current }
        guard let argument = try? PhoneJSON.object(state).foundation else { return }
        view.callAsyncJavaScript("window.phoneCard.annotate(state)", arguments: ["state": argument], in: nil, in: .page, completionHandler: nil)
    }
    /// INF-3881: where the part stood when its cover closed, so the card's own part goes there too.
    func handBack(_ place: PhoneJSON) {
        guard drawn, failure == nil, part == .body, let index = place["index"].numeric, let state = place["state"].text else { return }
        view?.callAsyncJavaScript("window.phoneCard.expanded(index, state)", arguments: ["index": index, "state": state],
                                  in: nil, in: .page, completionHandler: nil)
    }
    /// The selection menu's Annotate: the frame reads the words selected now.
    func annotateSelection() {
        guard annotates, drawn else { return }
        view?.evaluateJavaScript("window.phoneCard?.annotateSelection()", completionHandler: nil)
    }
    /// The body view's width, which a queued note's part spans when its Edit opens the editor under it.
    var width: CGFloat { view?.bounds.width ?? 1 }
    enum NoteReveal: Equatable { case revealed(top: CGFloat, height: CGFloat), missing, unavailable }
    /// Lights a note's part or words in the body and says where they sit, in the body view's points.
    func reveal(_ note: PhoneJSON) async -> NoteReveal {
        guard drawn, failure == nil, let view, let argument = try? note.foundation else { return .unavailable }
        let result = try? await view.callAsyncJavaScript("return await window.phoneCard.reveal(note)", arguments: ["note": argument],
                                                         in: nil, contentWorld: .page)
        guard let value = try? PhoneJSON.read(result as Any) else { return .unavailable }
        if value.text == "missing" { return .missing }
        guard let top = value["top"].numeric, let height = value["height"].numeric else { return .unavailable }
        return .revealed(top: top, height: height)
    }

    /// Where a step through the body's questions went, in the body view's points: the question it marked, past the last one,
    /// or nowhere when the body asks none or does not answer.
    enum QuestionStep: Equatable { case moved(top: CGFloat, height: CGFloat), end, none }
    /// A step through the body's questions (docs/keyboard.md, "Moving between a card's questions"): `unpicked` goes to the
    /// next question with no answer; `keyboard` gives the body focus so its bridge moves it to the question.
    func question(step: Int, unpicked: Bool, keyboard: Bool) async -> QuestionStep {
        guard drawn, failure == nil, let view else { return .none }
        if keyboard { _ = view.becomeFirstResponder() }
        let ask: [String: Any] = ["step": step < 0 ? -1 : 1, "unpicked": unpicked, "keyboard": keyboard]
        let result = try? await view.callAsyncJavaScript("return await window.phoneCard.question(ask)", arguments: ["ask": ask],
                                                         in: nil, contentWorld: .page)
        return Self.questionStep(try? PhoneJSON.read(result as Any))
    }
    /// A number key or Return that reached the body's view: WebKit gave it no keydown in the body, though the body's frame held
    /// the focus a question step put on a question, so the body's bridge presses it on that question's control itself.
    private func questionKey(_ key: String, shift: Bool) {
        guard drawn, failure == nil, revealed, let view else { return }
        view.callAsyncJavaScript("window.phoneCard?.questionKey(key, shift)", arguments: ["key": key, "shift": shift],
                                 in: nil, in: .page, completionHandler: nil)
    }
    /// Brings the question a step went to into the room the card's scroller shows, once the step's layout has run.
    func showQuestion(top: CGFloat, height: CGFloat, animated: Bool) {
        DispatchQueue.main.async { [weak self] in
            (self?.view as? CardBodyView)?.reveal(CGRect(x: 0, y: top, width: 1, height: max(1, height)), animated: animated)
        }
    }
    private static func questionStep(_ value: PhoneJSON?) -> QuestionStep {
        guard let value else { return .none }
        if value.text == "end" { return .end }
        guard let top = value["top"].numeric, let height = value["height"].numeric else { return .none }
        return .moved(top: top, height: height)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let effectIDs = Set(card.actions.filter { $0["effect"] != .null }.compactMap { $0["id"].text })
        let actions = card.actions.compactMap { action -> PhoneJSON? in
            guard let id = action["id"].text, !effectIDs.contains(id) else { return nil }; return .string(id)
        }
        // A cover answers nothing (it carries no actions), but its map's own buttons, Fit among them, stay pressable: a
        // read-only body locks every button in it.
        var input: PhoneJSON = .object(["body": .string(card.body), "theme": .string(theme), "colorTheme": colorTheme?.frameValue ?? .null, "textScale": .number(textScale), "language": .string(PhoneWords.language), "readOnly": .bool(part == .facts || (part == .body && card.isPast)),
            "fill": fill, "actions": .array(part != .body ? [] : actions), "width": card.value["width"] == .null ? .string("wide") : card.value["width"],
            "keys": .array(keys.map(PhoneJSON.string))])
        if part == .body, case .object(var fields) = input {
            var facts: [String: PhoneJSON] = ["actions": .array(card.actions)]
            for key in ["reviewTaskId", "risk"] where card.value[key] != .null { facts[key] = card.value[key] }
            fields["card"] = .object(facts)
            fields["marks"] = card.value["changes"]["marks"] == .null ? .array([]) : card.value["changes"]["marks"]
            input = .object(fields)
        }
        if let covering, case .object(var fields) = input {
            fields["expanded"] = .object(["index": covering["index"], "state": covering["state"]])
            input = .object(fields)
        }
        if case .object(var fields) = input, case .object(let reads) = granted, !reads.isEmpty {
            fields.merge(reads) { _, read in read }
            input = .object(fields)
        }
        hearReads()
        do {
            mounted = true
            webView.callAsyncJavaScript("await window.phoneCard.mount(input)", arguments: ["input": try input.foundation], in: nil, in: .page) { [weak self] result in
                if case .failure = result { self?.fail() }
            }
        } catch { fail() }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        // The opaque child can see WebKit's handler too. It may NEVER call the native host directly.
        guard message.frameInfo.isMainFrame, message.webView === view,
              let payload = try? PhoneJSON.read(message.body), let type = payload["type"].text else {
            // i18n-exempt: a refusal to a frame that may never call the host, not shown
            replyHandler(nil, "This frame has no native access."); return
        }
        switch type {
        case "hash":
            let scripts = payload["scripts"].list.compactMap(\.text)
            guard scripts.reduce(0, { $0 + $1.utf8.count }) <= 262_144 else { replyHandler(nil, PhoneMessages.phoneCardWebTooLarge()); return }
            replyHandler(scripts.map { "sha256-" + Data(SHA256.hash(data: Data($0.utf8))).base64EncodedString() }, nil)
        case "answers":
            reading = payload["reading"]; onReading?(reading); replyHandler(true, nil)
            // A field that grows as it types, such as a text area, keeps its caret in view.
            (view as? CardBodyView)?.queueReveal()
        case "drawn":
            let drawnHeight = max(48, min(100_000, payload["height"].numeric ?? 48))
            bodyHeight = drawnHeight
            if heightLag > 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + heightLag) { [weak self] in self?.height = drawnHeight }
            } else { height = drawnHeight }
            if !drawn { drawn = true; onDrawn?() }
            if part == .body { PhoneCardRowProbe.shared?.reported(card.id) }
            revealIfShown()
            replyHandler(true, nil)
        case "ready": watch.bodyReady(); bodyReady = true; replyHandler(true, nil)
        case "pong": watch.bodyAnswered(Int(payload["seq"].numeric ?? 0)); replyHandler(true, nil)
        case "mac-only": notice = PhoneMessages.phoneCardWebMacOnly(computer: session.mac.name); replyHandler(true, nil)
        case "mounted":
            watch.pageMounted()
            if part == .body { facts = payload["facts"].text }
            replyHandler(true, nil)
        case "link":
            // The page checked the address against the Mac's own rule; this checks the scheme once more before it leaves.
            guard let url = URL(string: payload["href"].text ?? ""), ["https", "http"].contains(url.scheme?.lowercased() ?? "") else {
                replyHandler(nil, PhoneMessages.phoneCardWebLinkRefused()); return
            }
            onLink?(url); replyHandler(true, nil)
        case "draft":
            guard let text = payload["text"].text, !text.isEmpty else { replyHandler(nil, PhoneMessages.phoneCardWebCannotDo()); return }
            onDraft?(text); replyHandler(true, nil)
        case "task":
            guard let key = payload["key"].text, keys.contains(key) else { replyHandler(nil, PhoneMessages.phoneCardWebCannotDo()); return }
            onTask?(key); replyHandler(true, nil)
        case "image", "demo", "log": presentation = payload; replyHandler(true, nil)
        case "sound":
            // The page checked the clip is one this card's body names; this checks it is a minted clip's name once more.
            guard part == .body, !card.isPast, let src = payload["src"].text,
                  src.range(of: "^app-frame://media/[A-Za-z0-9_-]{1,64}-[0-9a-f]{32}\\.(m4a|mp3|wav)$", options: .regularExpression) != nil else {
                replyHandler(nil, PhoneMessages.phoneCardWebCannotDo()); return
            }
            onSound?(payload); replyHandler(true, nil)
        case "questioned":
            if part == .body { onQuestioned?(Self.questionStep(payload["where"])) }
            replyHandler(true, nil)
        case "expand":
            // INF-3881: the part's place is its own small JSON; a card opens its cover, a cover keeps it for Done.
            guard part != .facts, let index = payload["index"].numeric, index >= 0, index == index.rounded(),
                  let state = payload["state"].text, state.utf8.count <= 4_096 else { replyHandler(nil, PhoneMessages.phoneCardWebCannotDo()); return }
            if part == .cover { place = payload } else { expansion = payload }
            replyHandler(true, nil)
        case "annotate":
            let box = payload["box"]
            guard annotates, part == .body, payload["note"]["key"].text != nil,
                  let top = box["top"].numeric, let bottom = box["bottom"].numeric,
                  let left = box["left"].numeric, let right = box["right"].numeric else {
                replyHandler(nil, PhoneMessages.phoneCardWebCannotDo()); return
            }
            onAnnotate?(payload["note"], CGRect(x: left, y: top, width: max(1, right - left), height: max(1, bottom - top)))
            replyHandler(true, nil)
        case "annotation-idle": onAnnotationIdle?(); replyHandler(true, nil)
        case "point-exit": onPointExit?(); replyHandler(true, nil)
        case "action":
            guard !card.isPast, let id = payload["id"].text,
                  card.actions.contains(where: { $0["id"].text == id }),
                  !card.actions.contains(where: { $0["id"].text == id && $0["effect"] != .null }) else {
                replyHandler(nil, PhoneMessages.phoneCardWebFooterOnly()); return
            }
            guard beginChange() else {
                let words = session.changeRefusal ?? PhoneMessages.phoneCardWebChoiceInProgress()
                notice = words; replyHandler(nil, words); return
            }
            Task {
                defer { busy = false }
                do {
                    // INF-2553: a body choice leaves the stage at the tap, as a footer choice does.
                    let result = try await session.change(.choose(card: card.id, lifecycle: card.lifecycleID, offer: card.offerID), .act,
                        [.string(card.id), .string(id), .string("frame"), payload["value"], card.submission()])
                    chosen = true
                    replyHandler(try result.foundation, nil)
                } catch {
                    // The session's own notice says why a change was taken back; the page still hears the refusal.
                    replyHandler(nil, error.localizedDescription)
                }
            }
        case "ask":
            // INF-5531 piece 2: one of the live reads the open card declared, asked as a panel's page asks it, on a read's
            // channel alone: never a change, a panel's store, files or background work. The page holds the grant.
            guard grantsReads, let name = payload["channel"].text, let channel = PhonePanelRequest(rawValue: name),
                  PhonePanelRequest.cardReads.contains(channel) else {
                replyHandler(nil, PhoneMessages.phoneCardWebCannotDo()); return
            }
            let args = payload["args"].list
            Task {
                do { replyHandler(try await session.panelAsk(channel, args).foundation, nil) }
                catch { replyHandler(nil, error.localizedDescription) }
            }
        case "data":
            // A data file the card's body names, its text from the Mac's copy (docs/card-authoring.md, "Data by reference").
            guard let name = payload["name"].text,
                  name.range(of: "^[A-Za-z0-9_-]{1,64}-[0-9a-f]{32}\\.json$", options: .regularExpression) != nil else {
                replyHandler(nil, PhoneMessages.phoneCardWebNoDataFile()); return
            }
            Task {
                do {
                    let file = try await session.read(.data, [.string(name)])
                    guard let text = file["data"].text else { replyHandler(nil, PhoneMessages.phoneCardWebDataUnreadable()); return }
                    replyHandler(text, nil)
                } catch {
                    replyHandler(nil, error.localizedDescription)
                }
            }
        default: replyHandler(nil, PhoneMessages.phoneCardWebCannotDo())
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url?.absoluteString ?? ""
        // Only the initial parent and its one srcdoc child. Even a meta refresh cannot leave the page.
        decisionHandler((url == "about:blank" || url == "about:srcdoc") && navigationAction.navigationType == .other ? .allow : .cancel)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail() }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) { decisionHandler(.deny) }
}

/// The card body's own layout is when its drawn height becomes the geometry taps and accessibility use.
final class CardBodyView: WKWebView {
    var onLayout: (() -> Void)?
    override func layoutSubviews() { super.layoutSubviews(); onLayout?() }
    /// A number key 1 to 9, Return or Shift-Return that reached this view, for a question's keys (docs/ios.md).
    var onQuestionKey: ((String, Bool) -> Void)?
    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        for press in presses {
            guard let key = press.key else { continue }
            let flags = key.modifierFlags.subtracting([.alphaShift, .numericPad])
            if key.keyCode == .keyboardReturnOrEnter || key.keyCode == .keypadEnter, flags.isSubset(of: .shift) {
                onQuestionKey?("Enter", flags.contains(.shift))
            } else if flags.isEmpty, key.charactersIgnoringModifiers.count == 1, let digit = key.charactersIgnoringModifiers.first,
                      ("1"..."9").contains(digit) {
                onQuestionKey?(String(digit), false)
            }
        }
        super.pressesBegan(presses, with: event)
    }
    /// INF-3296's phone piece: selected words in a card that takes notes offer Annotate beside Copy in their menu.
    var annotates = false
    var onAnnotateSelection: (() -> Void)?
    override func buildMenu(with builder: UIMenuBuilder) {
        super.buildMenu(with: builder)
        guard annotates, let onAnnotateSelection else { return }
        let annotate = UIAction(title: PhoneCardWords.annotate, image: UIImage(systemName: "text.bubble")) { _ in onAnnotateSelection() }
        builder.insertSibling(UIMenu(options: .displayInline, children: [annotate]), afterMenu: .standardEdit)
    }
    var onWindow: (() -> Void)?
    override func didMoveToWindow() {
        super.didMoveToWindow()
        watchTyping(window != nil)
        onWindow?()
    }
    /// INF-3427, the captain: "when i tap on a textbox inside of a card body, the keyboard pops up, and the textbox would
    /// no longer be in the viewport.. it gets scrolled away. so i can't see what i type". WebKit reveals a focused field by
    /// moving the page inside the web view's own scroll view, which never scrolls (INF-944), so the page slid away from
    /// where the card's scroller draws it; and nothing moved the card's scroller to the field. The web view's page now
    /// stays at its top, and the card's scroller brings the caret's line, with room around it, into the room it shows.
    private var offsetWatch: NSKeyValueObservation?
    /// INF-3468: the card's content runs the margin further once the keyboard has made it overflow, after the first
    /// reveal ran, so a grown content size reveals the typing box again.
    private var contentWatch: NSKeyValueObservation?
    private weak var watchedScroller: UIScrollView?
    private var keyboardWatch: [NSObjectProtocol] = []
    private var revealQueued = false
    private func watchTyping(_ on: Bool) {
        keyboardWatch.forEach(NotificationCenter.default.removeObserver)
        keyboardWatch = []
        guard on else { readTyping(hides: true); keyboardFrame = nil; return }
        if offsetWatch == nil {
            offsetWatch = scrollView.observe(\.contentOffset) { [weak self] scroll, _ in
                MainActor.assumeIsolated {
                    guard scroll.contentOffset != .zero else { return }
                    // WebKit asked to reveal what takes the keyboard: the card's own scroller does that instead.
                    scroll.contentOffset = .zero
                    self?.queueReveal()
                }
            }
        }
        for name in [UIResponder.keyboardDidShowNotification, UIResponder.keyboardDidChangeFrameNotification] {
            keyboardWatch.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
                let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
                MainActor.assumeIsolated { self?.keyboardFrame = end; self?.queueReveal() }
            })
        }
        for name in [UIResponder.keyboardWillShowNotification, UIResponder.keyboardWillChangeFrameNotification,
                     UIResponder.keyboardWillHideNotification] {
            let hides = name == UIResponder.keyboardWillHideNotification
            keyboardWatch.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.readTyping(hides: hides) }
            })
        }
    }
    /// Whether a field in the body holds the keyboard, which on a phone on its side asks the message box to step aside
    /// for it, as a card's reply does (INF-2568).
    var onTyping: ((Bool) -> Void)?
    private var typing = false
    private func readTyping(hides: Bool) {
        if hides { keyboardFrame = nil }
        let now = !hides && window != nil && phoneFirstResponder() != nil
        guard now != typing else { return }
        typing = now
        onTyping?(now)
    }
    /// After the layout the keyboard brought, such as the stage shortening and the frame reshaping, has run.
    func queueReveal() {
        guard !revealQueued else { return }
        revealQueued = true
        DispatchQueue.main.async { [weak self] in self?.revealQueued = false; self?.revealTyping() }
    }
    /// Scrolls the card to the caret of the body's field that holds the keyboard; a keyboard raised by anything else,
    /// or a body beside the shown card, leaves it alone.
    /// The keyboard's last frame on the screen, its accessory bar included: on an iPhone, WebKit's own bar with a form's
    /// previous, next and Done stands above the keys, and the card's scroller does not count it as the keyboard's.
    private var keyboardFrame: CGRect?
    /// INF-3468: the body's focused text box, in the view's points, as its frame last reported it; nil while none has
    /// the focus.
    var focusedBox: CGRect? {
        didSet { if focusedBox != oldValue && typing { queueReveal() } }
    }
    private func revealTyping() {
        guard let window, let typing = phoneFirstResponder() as? UITextInput,
              let range = typing.selectedTextRange, let scroller = enclosingScroller() else { return }
        let caret = typing.caretRect(for: range.end)
        guard !caret.isNull, !caret.isInfinite, caret.height > 0 else { return }
        let line = (typing.textInputView ?? self).convert(caret, to: window)
        // The room the scroller shows, in the window: inside its insets, such as the bar's, and above the keyboard.
        let frame = scroller.convert(scroller.bounds, to: window)
        let inset = scroller.adjustedContentInset
        var top = frame.minY + inset.top, foot = frame.maxY - inset.bottom
        if let keyboardFrame {
            let keys = window.convert(keyboardFrame, from: window.screen.coordinateSpace)
            if keys.minY < window.bounds.maxY - 1 { foot = min(foot, keys.minY) }
        }
        top = max(top, window.bounds.minY)
        var move: CGFloat = 0
        // INF-3468, the captain: "have a little margin between the focused textbox and the bottom edge of the card". The
        // whole box comes into view with the margin under it, when the box holds the caret and fits with its margin.
        let box = focusedBox.map { convert($0, to: window) }
        if let box, box.minY - 1 <= line.midY, line.midY <= box.maxY + 1, box.height + PhoneTyping.margin <= foot - top {
            if box.maxY + PhoneTyping.margin > foot { move = box.maxY + PhoneTyping.margin - foot }
            if box.minY - move < top { move = box.minY - top }
        } else {
            // The field's own padding and edge lie around its caret's line; where the room is short, the line comes first.
            let margin = min(PhoneTheme.space4, max(0, (foot - top - line.height) / 2))
            if line.maxY + margin > foot { move = line.maxY + margin - foot }
            if line.minY - margin - move < top { move = line.minY - margin - top }
        }
        if watchedScroller !== scroller {
            watchedScroller = scroller
            contentWatch = scroller.observe(\.contentSize, options: [.old, .new]) { [weak self] _, change in
                MainActor.assumeIsolated {
                    guard let self, self.typing, change.oldValue != change.newValue else { return }
                    self.queueReveal()
                }
            }
        }
        guard abs(move) > 0.5 else { return }
        let lowest = max(-inset.top, scroller.contentSize.height + inset.bottom - scroller.bounds.height)
        let y = min(max(scroller.contentOffset.y + move, -inset.top), lowest)
        scroller.setContentOffset(CGPoint(x: scroller.contentOffset.x, y: y), animated: true)
    }
    /// A place in the body, in the view's points, comes to the middle of the room the card's scroller shows, or to its
    /// top when it is taller than the room. The scroller is moved directly, as for the caret above, within the content
    /// it really holds: a SwiftUI scroll to a marker in the body stopped short of a question near a long body's end.
    func reveal(_ place: CGRect, animated: Bool) {
        guard let window, let scroller = enclosingScroller() else { return }
        let box = convert(place, to: window)
        let frame = scroller.convert(scroller.bounds, to: window)
        let inset = scroller.adjustedContentInset
        let top = max(frame.minY + inset.top, window.bounds.minY)
        var foot = frame.maxY - inset.bottom
        if let keyboardFrame {
            let keys = window.convert(keyboardFrame, from: window.screen.coordinateSpace)
            if keys.minY < window.bounds.maxY - 1 { foot = min(foot, keys.minY) }
        }
        guard foot > top else { return }
        let move = box.height <= foot - top ? box.midY - (top + foot) / 2 : box.minY - top
        let lowest = max(-inset.top, scroller.contentSize.height + inset.bottom - scroller.bounds.height)
        let y = min(max(scroller.contentOffset.y + move, -inset.top), lowest)
        guard abs(y - scroller.contentOffset.y) > 0.5 else { return }
        scroller.setContentOffset(CGPoint(x: scroller.contentOffset.x, y: y), animated: animated)
    }
    private func enclosingScroller() -> UIScrollView? {
        var parent = superview
        while let view = parent { if let scroller = view as? UIScrollView { return scroller }; parent = view.superview }
        return nil
    }
    /// INF-3110: where the body's own sideways controls sit, in the view's points, as its frame last reported them.
    var claimed: [CGRect] = []
    func claims(_ point: CGPoint) -> Bool { claimed.contains { $0.contains(point) } }
}

/// INF-3460: the place a body's view shows. A kept body moves its one view from the edge it loaded behind into the card
/// that shows it, so the view sits in a slot of its own, which a slot going away lets go only while it still holds it.
final class CardWebSlot: UIView {
    let host: CardWebHost
    init(host: CardWebHost, view: WKWebView) {
        self.host = host
        super.init(frame: .zero)
        host.placed(self)
        take(view)
    }
    @available(*, unavailable) required init?(coder: NSCoder) { nil }
    /// A body that drew before its view reached this place at its drawn height has no layout of its own left to reveal it.
    override func layoutSubviews() { super.layoutSubviews(); host.revealIfShown() }
    func take(_ view: WKWebView) {
        view.frame = bounds; view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(view)
        setNeedsLayout()
    }
}

struct WeakSlot { weak var slot: CardWebSlot? }

struct CardWebView: UIViewRepresentable {
    let host: CardWebHost
    @Environment(\.colorScheme) private var scheme
    @Environment(\.phoneColorTheme) private var colorTheme
    @Environment(\.dynamicTypeSize) private var typeSize
    func makeUIView(context: Context) -> CardWebSlot {
        host.updateTextScale(PhoneTextSize.scale(for: typeSize))
        return CardWebSlot(host: host, view: host.makeView(theme: scheme == .dark ? "dark" : "light",
                                                           colorTheme: PhoneDrawnTheme.shown(colorTheme, dark: scheme == .dark)))
    }
    func updateUIView(_ slot: CardWebSlot, context: Context) {
        host.updateTheme(scheme == .dark ? "dark" : "light", colorTheme: PhoneDrawnTheme.shown(colorTheme, dark: scheme == .dark))
        host.updateTextScale(PhoneTextSize.scale(for: typeSize))
        host.revealIfShown()
    }
    static func dismantleUIView(_ slot: CardWebSlot, coordinator: ()) {
        let held = !slot.subviews.isEmpty
        for view in slot.subviews { view.removeFromSuperview() }
        let heir = slot.host.unplaced(slot)
        if held, let heir, let view = slot.host.placedView { heir.take(view) }
        if !slot.host.kept { slot.host.close() }
    }
}

/// INF-3468: the body's focused text box, read in a content world of its own from every frame of the card's page, as
/// `CardClaims` reads its sideways controls, invisible to the body's own scripts. A box is an input that takes typed
/// words, a text area or an editable element; anything else that holds the focus reports none.
@MainActor enum CardFocus {
    static let world = WKContentWorld.world(name: "card-focus")
    static let handler = "cardFocus"

    static let script = WKUserScript(source: """
    (() => {
      if (window === window.top) return;
      const unTyped = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"]);
      const typed = (element) => !!element && (element.localName === "textarea" || element.isContentEditable
        || (element.localName === "input" && !unTyped.has(element.type)));
      let queued = false, last = "";
      const measure = () => {
        queued = false;
        const element = document.activeElement;
        let box = null;
        if (typed(element)) {
          const rect = element.getBoundingClientRect();
          // Rounded outward, so the box's reported foot is never above the edge the screen draws, which the margin is under.
          if (rect.width > 0 && rect.height > 0) {
            const left = Math.floor(rect.left), top = Math.floor(rect.top);
            box = [left, top, Math.ceil(rect.right) - left, Math.ceil(rect.bottom) - top];
          }
        }
        const said = JSON.stringify(box);
        if (said === last) return;
        last = said;
        try { window.webkit.messageHandlers.\(handler).postMessage(box ?? []); } catch {}
      };
      const queue = () => { if (!queued) { queued = true; requestAnimationFrame(measure); } };
      addEventListener("focusin", queue, true);
      addEventListener("focusout", queue, true);
      addEventListener("input", queue, true);
      new ResizeObserver(queue).observe(document.documentElement);
    })();
    """, injectionTime: .atDocumentEnd, forMainFrameOnly: false, in: world)
}

@MainActor final class CardFocusReader: NSObject, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard !message.frameInfo.isMainFrame, let body = message.webView as? CardBodyView,
              let box = message.body as? [NSNumber] else { return }
        body.focusedBox = box.count == 4
            ? CGRect(x: box[0].doubleValue, y: box[1].doubleValue, width: box[2].doubleValue, height: box[3].doubleValue) : nil
    }
}

/// INF-804 / INF-1338: whether a shown card's body stopped answering. The host looks every two seconds and pings;
/// three looks in a row that heard nothing since the one before are a stall.
struct CardWatchdog {
    enum Look: Equatable { case wait, ping(Int), stalled }
    private var sent = 0
    private var heard = 0
    private var answered = 0
    private var missed = 0
    private var born = false
    private var running = false

    mutating func look(shown: Bool) -> Look {
        guard shown else { missed = 0; return .wait }
        // INF-2076: a loaded page that has run nothing yet is WebKit still starting it, as a page still loading is. On a
        // busy iPad the page waited 7.9 seconds for WebKit's own GPU process before it ran the card's mount or a ping.
        if running {
            // A stall is a card that answered nothing since the last look; a slow answer is still an answer.
            if heard >= sent || heard > answered { missed = 0 } else { missed += 1 }
            answered = heard
            if missed >= 3 { return .stalled }
        }
        sent += 1
        return .ping(sent)
    }

    /// The page ran the card's mount, which tells the host before it builds the body, so from here a card that stops
    /// answering is the card's own, a body whose script loops as it loads included.
    mutating func pageMounted() { running = true }

    /// Until the body's frame can answer, the card's page answers each ping for it. A body still loading on a busy device
    /// is never counted, and one that wedges as it loads stops its page answering too, since the frame runs on its page's thread.
    mutating func pageAnswered(_ seq: Int) { running = true; if !born { heard = max(heard, seq) } }

    /// The body's bridge is listening. Its first word answers every ping before it; from here only its own pongs count.
    mutating func bodyReady() { running = true; born = true; heard = sent }

    mutating func bodyAnswered(_ seq: Int) { heard = max(heard, seq) }
}

/// A closed file-name namespace, served from the bundle or pinned connection, never a path or URL fetch.
@MainActor final class CardAssets: NSObject, WKURLSchemeHandler {
    private let session: ReadOnlySession
    private var tasks: [ObjectIdentifier: Task<Void, Never>] = [:]
    private var cache: [String: (Data, String)] = [:]
    init(session: ReadOnlySession) { self.session = session }
    func cancel() { for task in tasks.values { task.cancel() }; tasks.removeAll(); cache.removeAll() }
    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        tasks.removeValue(forKey: ObjectIdentifier(urlSchemeTask))?.cancel()
    }
    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let key = ObjectIdentifier(urlSchemeTask)
        tasks[key] = Task {
            do {
                guard let url = urlSchemeTask.request.url, urlSchemeTask.request.httpMethod == "GET" else { throw PhoneError.invalidReply }
                let (data, type) = try await load(url)
                guard !Task.isCancelled, tasks[key] != nil else { return }
                let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
                    "Content-Type": type, "Content-Length": String(data.count), "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff",
                ])!
                urlSchemeTask.didReceive(response); urlSchemeTask.didReceive(data); urlSchemeTask.didFinish()
            } catch {
                if !Task.isCancelled, tasks[key] != nil { urlSchemeTask.didFailWithError(error) }
            }
            tasks.removeValue(forKey: key)
        }
    }
    func load(_ url: URL) async throws -> (Data, String) {
        if let cached = cache[url.absoluteString] { return cached }
        guard url.scheme == "app-frame", url.user == nil, url.password == nil, url.port == nil,
              url.query == nil, url.fragment == nil, url.pathComponents.count == 2 else { throw PhoneError.invalidReply }
        let name = url.lastPathComponent
        let result: (Data, String)
        if url.host == "runtime", name == "CardHost.generated.js" {
            guard let file = Bundle.main.url(forResource: "CardHost.generated", withExtension: "js") else { throw PhoneError.invalidReply }
            result = (try Data(contentsOf: file), "text/javascript")
        } else if url.host == "fonts", name.range(of: "^[a-z0-9-]+\\.woff2$", options: .regularExpression) != nil {
            guard let file = Bundle.main.url(forResource: String(name.dropLast(6)), withExtension: "woff2") else { throw PhoneError.invalidReply }
            result = (try Data(contentsOf: file), "font/woff2")
        } else {
            let kind: PhoneCardRequest
            let extensions: String
            switch url.host {
            case "images": kind = .picture; extensions = "png|jpg|webp"
            case "typefaces": kind = .typeface; extensions = "woff2|woff|ttf|otf"
            // A demo recording, or a card's sound clip (docs/card-authoring.md "Sound clips").
            case "media": kind = .media; extensions = "mp4|gif|m4a|mp3|wav"
            // INF-3887: a proof log is named by its own SHA-256, so its name carries 64 hex digits.
            case "logs": kind = .log; extensions = "txt|log|json"
            default: throw PhoneError.invalidReply
            }
            let digits = kind == .log ? 64 : 32
            guard name.range(of: "^[A-Za-z0-9_-]{1,64}-[0-9a-f]{\(digits)}\\.(\(extensions))$", options: .regularExpression) != nil else { throw PhoneError.invalidReply }
            var bytes = Data()
            var contentType = ""
            if kind == .media {
                var size = 1
                while bytes.count < size {
                    try Task.checkCancellation()
                    let part = try await session.read(.media, [.string(name), .number(Double(bytes.count)), .number(1_048_576)])
                    guard let total = part["size"].numeric, total > 0, total <= 16 * 1024 * 1024,
                          let data = Data(base64Encoded: part["data"].text ?? ""), !data.isEmpty else { throw PhoneError.invalidReply }
                    if bytes.count > 0 && size != Int(total) { throw PhoneError.invalidReply }
                    size = Int(total); bytes.append(data); contentType = part["contentType"].text ?? ""
                    guard bytes.count <= size else { throw PhoneError.invalidReply }
                }
            } else {
                let file = try await session.read(kind, [.string(name)])
                guard let data = Data(base64Encoded: file["data"].text ?? ""), data.count <= 8 * 1024 * 1024 else { throw PhoneError.invalidReply }
                bytes = data; contentType = file["contentType"].text ?? ""
            }
            result = (bytes, contentType)
        }
        if cache.values.reduce(0, { $0 + $1.0.count }) + result.0.count <= 32 * 1024 * 1024 { cache[url.absoluteString] = result }
        return result
    }
}
