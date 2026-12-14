import Foundation

/// INF-2935 (INF-2928 piece 2): the Mac's task record, read the way its record reads it - the bar (`recordBarOf`,
/// src/shared/recordBar.ts), the pill's tone and status reason (src/renderer/src/cards/recordFooter.ts, RecordCard.tsx,
/// src/shared/taskWaits.ts), the tabs (src/renderer/src/cards/taskTabs.ts), the attention sentence and closed line
/// (src/shared/recordAttention.ts), the captain's words folded under the goal (RecordHead.tsx), Drop task's question
/// (src/shared/recordDrop.ts), the Crewmate tab's state (crewmateState.ts) and the More row (the record frame's
/// `paintFacts`). PhoneRecordRulesTests replays the Mac's own readings, recorded by scripts/generate-phone-scene.ts.
public enum PhoneRecord {
    // MARK: The bar

    /// The end slot, at the bar's leading edge: Drop task in every state, or Dismiss on the first mate's question.
    public enum End: String, Sendable { case dropTask = "drop-task", stopTask = "stop-task", dismissQuestion = "dismiss-question" }
    /// The next slot, at the bar's trailing edge.
    public enum Next: String, Sendable {
        case start, tryAgain = "try-again", starting, startAgain = "start-again", `continue`, showCard = "show-card"
        case answerDone = "answer-done"
        public var label: String { PhoneRecordWords.next[rawValue] ?? rawValue }
        /// The host's move the button runs; Starting runs none and Show the card is its own.
        public var move: String? {
            switch self {
            case .start, .tryAgain: "start-task"
            case .startAgain: "start-again"
            case .continue: "continue-task"
            case .answerDone: "answer-done"
            case .starting, .showCard: nil
            }
        }
    }
    public struct Bar: Equatable, Sendable {
        public let end: End?
        public let next: Next?
        /// The next slot's Start shows disabled: something it waits on is still open.
        public let blocked: Bool
    }

    /// The record's Project fact, as the Mac's record writes it (INF-4220): the project's name, with the repository
    /// beside it in a project of several; the repository alone while the board has not named the project.
    public static func projectFact(_ task: PhoneTask, board: PhoneBoard?) -> String? {
        let project = board?.projects.first(where: { $0.id == task.projectId })
        guard let repository = task.repo?.name else { return project?.name }
        return project?.fact(repository: repository) ?? repository
    }

    /// The record's Tags fact (the Mac's `RecordTags`, without its Edit tags menu, which the phone does not offer): the
    /// tags the task carries, comma-separated, or No tags; shown once its project has tags or the task carries one.
    public static func tagsFact(_ task: PhoneTask, board: PhoneBoard?) -> String? {
        let carried = task.tags ?? []
        let projectTags = board?.projects.first(where: { $0.id == task.projectId })?.tags ?? []
        if carried.isEmpty && projectTags.isEmpty { return nil }
        return carried.isEmpty ? PhoneMessages.recordTagsNone() : carried.map(\.name).joined(separator: ", ")
    }

    /// Open work that never started: the only work Drop task drops before a start.
    static func unstartedWork(_ task: PhoneTask) -> Bool {
        task.kind == "work" && task.status == "open" && task.startedAt == nil && task.activity == nil
    }

    /// The open record's bar, or Start again on eligible dropped work; nil on a record with no buttons.
    public static func bar(_ task: PhoneTask) -> Bar? {
        let parts = task.children?.total ?? 0
        if task.status == "done" { return nil }
        if task.status == "dropped" {
            return task.kind == "work" && task.replacedBy == nil && parts == 0 ? Bar(end: nil, next: .startAgain, blocked: false) : nil
        }
        if task.answerNoteId != nil { return Bar(end: .stopTask, next: .answerDone, blocked: false) }
        let work = task.kind == "work"
        let end: End? = !work ? (task.kind == "decision" && task.waitingCardId != nil ? .dismissQuestion : nil)
            : unstartedWork(task) ? .dropTask : task.status == "active" ? .stopTask : nil
        // The bar acts on this task, never on its parts, so it reads the parent's own status (`recordBarOf`).
        let mark = PhoneTaskFacts.status(task, followParts: false).mark
        let parent = task.status == "open" && parts > 0
        // Start picks started work up from the backlog whatever it waits on: its crewmate goes on waiting.
        let backlog = task.status == "active" && task.backlogSince != nil
        let blocked = !backlog && (!task.blockedBy.isEmpty || task.flags?.blocked == true)
        let startable = backlog || (task.status == "open" && !parent && (task.startPolicy == "on-request" || blocked))
        let next: Next? = mark == "waiting"
            ? (task.waitingCardId != nil || (task.requiredAction != nil && task.requiredAction?.state != "blocked") ? .showCard : nil)
            : mark == "starting" ? .starting
            : !work ? nil
            : startable ? (task.startNotice != nil ? .tryAgain : .start)
            // A held turn crashed the app twice: Continue would replay it, as the Mac's `recordBarOf` says.
            : mark == "interrupted" && task.workPosture?.crashHeld != true ? .continue : nil
        return Bar(end: mark == "starting" ? nil : end, next: next,
                   blocked: next == .starting || ((next == .start || next == .tryAgain) && blocked))
    }

    // MARK: The top row

    /// The pill's tone: accent while the task waits on the captain, danger on an interruption or a failure.
    public static func pillTone(_ task: PhoneTask) -> String {
        let mark = PhoneTaskFacts.status(task).mark
        if mark == "waiting" { return "accent" }
        if mark == "interrupted" || (mark == "dropped" && task.closedReason == "failed") { return "danger" }
        return "neutral"
    }

    static var checkingWords: String { PhoneMessages.phoneRecordStartChecking() }
    static var slowStartWords: String { PhoneMessages.phoneRecordStartSlow() }

    /// The pill's word and the reason beside it: the shared status with the task's waits, then a start in flight said
    /// plainly. A failed start leaves the reason empty, since the bar says why (`startNotice`), as the Mac's
    /// `recordStartOf` does. The reason's tone is `reasonTone`'s.
    public static func status(_ task: PhoneTask, now: Double, zone: TimeZone = .current) -> PhoneTaskFacts.Status {
        let read = waitStatus(task, PhoneTaskFacts.status(task, now: now), now: now, zone: zone)
        let since = task.startAttempt?.since ?? (task.activity == "starting" ? task.startedAt : nil)
        let preparing = task.startAttempt?.phase == "preparing" || task.activity == "starting"
        let reason = task.startAttempt?.phase == "checking" ? checkingWords
            : since.map { now - $0 >= 15_000 } == true && preparing ? slowStartWords
            : task.startNotice != nil ? ""
            // The attention box says what a parent's parts wait on, so the reason stays empty beside it.
            : partsAttention(task) != nil ? "" : read.reason
        return read.with(reason: reason)
    }

    /// Why a start could not begin, which the bar says above its buttons, as the Mac's says it between Drop task and
    /// Try again; nil when no start failed.
    public static func startNotice(_ task: PhoneTask) -> String? {
        task.startNotice.map { PhoneMessages.phoneRecordStartFailed(reason: $0.reason) }
    }

    /// `plain` for a start in flight, `quiet` for every other reason.
    public static func reasonTone(_ reason: String) -> String {
        reason == checkingWords || reason == slowStartWords ? "plain" : "quiet"
    }

    /// `taskWaitStatus`: the waits the attention sentence does not own join the reason, unless a typed warning stands.
    static func waitStatus(_ task: PhoneTask, _ reading: PhoneTaskFacts.Status, now: Double, zone: TimeZone) -> PhoneTaskFacts.Status {
        guard let waits = task.waits, !waits.isEmpty, reading.mark != "done", reading.mark != "dropped" else { return reading }
        let owned = Set(attentionWaits(task).map(\.id))
        let remaining = waits.filter { !checksWait($0) && !owned.contains($0.id) }
        let reason = remaining.map { wait in
            let named = wait.kind == "decision" && reading.mark == "waiting" && !reading.reason.isEmpty
                ? PhoneTask.Wait(id: wait.id, kind: wait.kind, label: reading.reason, since: wait.since, next: wait.next) : wait
            return waitText(named, now: now, zone: zone)
        }.joined(separator: "; ")
        if reading.mark == "waiting" && remaining.contains(where: { $0.kind == "decision" }) { return reading.with(reason: reason) }
        let posture = task.workPosture?.reason
        let represented = reading.reason.isEmpty || posture == "checks" || posture == "job" || posture == "dependency"
            || (posture == "captain" && waits.contains { owned.contains($0.id) && $0.kind == "decision" })
            || posture == "timed-wait" || (posture == "access" && task.workPosture?.hold?.class == "no_headroom")
            || task.status == "open"
        let warning = reading.outOfReach || ["starting", "interrupted", "waiting"].contains(reading.mark) || task.startNotice != nil
        if !warning && represented { return reading.with(reason: reason) }
        return reason.isEmpty ? reading : reading.with(reason: [reading.reason, reason].filter { !$0.isEmpty }.joined(separator: " · "))
    }

    static func checksWait(_ wait: PhoneTask.Wait) -> Bool { wait.kind == "checks" || wait.kind == "run" }

    /// The waits the attention sentence says: all but checks, and a decision whose card is up, once the box shows.
    public static func attentionWaits(_ task: PhoneTask) -> [PhoneTask.Wait] {
        let waits = (task.waits ?? []).filter { !checksWait($0) && ($0.kind != "decision" || task.waitingCardId == nil) }
        let box = task.hold != nil || task.queueWait != nil || !task.blockedBy.isEmpty || task.activity == "interrupted"
            || waits.contains { $0.kind != "job" }
        return box ? waits : []
    }

    /// `taskWaitText`: the wait's name, its next event at the local clock, and when the wait was recorded. A wait with
    /// no next event says nothing of time, except background work, which says when it started, and a task wait's bare key reads Waiting on it.
    public static func waitText(_ wait: PhoneTask.Wait, now: Double, zone: TimeZone = .current) -> String {
        let label = wait.kind == "dependency" ? PhoneMessages.taskWaitOn(on: wait.label) : wait.label
        guard let next = wait.next else {
            guard let since = wait.since else { return label }
            let time = clock(since, now: now, zone: zone)
            // A known start, never a future event: background work has no end to name.
            return wait.kind == "job"
                ? PhoneMessages.taskWaitBackgroundRunningSince(time: time)
                : PhoneMessages.phoneRecordWaitLabelRecorded(label: label, time: time)
        }
        let time = clock(next.at, now: now, zone: zone)
        let event = next.at <= now ? waitDue(next.kind, time: time) : waitNext(next.kind, time: time)
        return wait.since.map { PhoneMessages.phoneRecordWaitLineRecorded(event: event, label: label, time: clock($0, now: now, zone: zone)) }
            ?? PhoneMessages.phoneRecordWaitLine(event: event, label: label)
    }

    static func waitNext(_ kind: String, time: String) -> String {
        switch kind {
        case "next-read": PhoneMessages.phoneRecordWaitNextRead(time: time)
        case "check-back": PhoneMessages.phoneRecordWaitNextCheckBack(time: time)
        case "reset": PhoneMessages.phoneRecordWaitNextReset(time: time)
        case "start": PhoneMessages.phoneRecordWaitNextStart(time: time)
        default: PhoneMessages.phoneRecordWaitNextOther(event: kind, time: time)
        }
    }

    static func waitDue(_ kind: String, time: String) -> String {
        switch kind {
        case "next-read": PhoneMessages.phoneRecordWaitDueRead(time: time)
        case "check-back": PhoneMessages.phoneRecordWaitDueCheckBack(time: time)
        case "reset": PhoneMessages.phoneRecordWaitDueReset(time: time)
        case "start": PhoneMessages.phoneRecordWaitDueStart(time: time)
        default: PhoneMessages.phoneRecordWaitDueOther(event: kind, time: time)
        }
    }

    /// The time of day with its zone, and the date in front when it is not today, as the Mac's clock writes it.
    static func clock(_ at: Double, now: Double, zone: TimeZone) -> String { PhoneFormats.clock(at, now: now, zone: zone) }

    // MARK: The tabs

    public enum Tab: Hashable, Sendable {
        case info, timeline, cards(Int), files(Int), activity, crewmate
        public var label: String {
            switch self {
            case .info: PhoneRecordWords.info
            case .timeline: PhoneMessages.taskTabTimeline()
            case .cards: PhoneRecordWords.cards
            case .files: PhoneMessages.taskTabFiles()
            case .activity: PhoneRecordWords.activity
            case .crewmate: PhoneRecordWords.crewmate
            }
        }
        public var id: String {
            switch self {
            case .info: "info"
            case .timeline: "timeline"
            case .cards: "cards"
            case .files: "files"
            case .activity: "activity"
            case .crewmate: "crewmate"
            }
        }
        /// The number beside a tab's name: Cards' and Files'.
        public var count: Int? {
            switch self {
            case .cards(let count), .files(let count): count
            default: nil
            }
        }
    }

    /// Info, then Timeline once the record has an Activity line and the computer sent where its time went, Cards with
    /// its count once the task showed one, Files with its count once a card held a file, picture, recording or sound
    /// clip, Activity once it has a line, Crewmate once a crewmate ran it; none while there is only Info. The captain
    /// placed Files on INF-9315: "Info, Cards, Files, Activity, Crewmate, Browser", and Timeline next to Info on the
    /// plan for outside request #457. A computer on an older app sends no time, so its records show no Timeline.
    public static func tabs(_ task: PhoneTask) -> [Tab] {
        var tabs: [Tab] = [.info]
        let activity = !(task.activityLog ?? []).isEmpty
        if activity && task.timeRead != nil { tabs.append(.timeline) }
        if let count = task.cards?.count, count > 0 { tabs.append(.cards(count)) }
        if case let count = PhoneTaskFiles.list(task.cards ?? []).count, count > 0 { tabs.append(.files(count)) }
        if activity { tabs.append(.activity) }
        if task.startedAt != nil { tabs.append(.crewmate) }
        return tabs.count > 1 ? tabs : []
    }

    // MARK: Info's head

    public struct Attention: Equatable, Sendable {
        public let title: String
        public let guidance: String
        /// Drawn first, above the filing's Why.
        public let urgent: Bool
        /// A failure or an interruption.
        public let danger: Bool
    }

    public static func attention(_ task: PhoneTask, now: Double, zone: TimeZone = .current) -> Attention? {
        let live = task.status != "done" && task.status != "dropped"
        var title = "", guidance = "", urgent = false, danger = false
        // As the Mac's `recordAttentionOf`: a lane held after the app stopped under
        // its turn twice was left interrupted by the second stop, and the hold says why.
        let crashHeld = live && task.workPosture?.crashHeld == true
        if task.closedReason == "failed" || (live && task.activity == "interrupted" && !crashHeld) {
            title = task.closedReason == "failed" ? PhoneMessages.phoneRecordAttentionFailed() : PhoneMessages.phoneRecordAttentionInterrupted()
            guidance = task.problem ?? PhoneMessages.phoneRecordAttentionInterruptedGuidance()
            urgent = true
            danger = true
        } else if let parent = partsAttention(task) {
            (title, guidance) = parent
        } else if let wait = task.queueWait {
            title = wait.line
            guidance = task.hold?.text ?? ""
            urgent = task.flags?.blocked == true
        } else if live && !task.blockedBy.isEmpty {
            title = PhoneMessages.phoneRecordAttentionWaitingOn(keys: task.blockedBy.joined(separator: ", "))
            guidance = PhoneMessages.phoneRecordAttentionBlockedGuidance()
            urgent = true
        } else if live && task.waitingCardId != nil {
            // The status says a decision waits, and the bar has Show the card.
        } else if task.status == "open" && task.flags?.blocked == true {
            title = PhoneMessages.phoneRecordAttentionDependencyDropped()
            guidance = PhoneMessages.phoneRecordAttentionDependencyDroppedGuidance()
        } else if crashHeld {
            title = PhoneMessages.taskPostureCrashHeld()
            guidance = PhoneMessages.taskRecordCrashHeldGuidance()
            urgent = true
        } else if live && task.workPosture?.state == "active" {
            // Checks, jobs and replies still move without the captain.
        } else if live, let hold = task.hold {
            title = hold.title
            guidance = hold.text
        } else if live && (task.flags?.needsYou == true || task.flags?.held == true || task.captainWait == true) {
            title = PhoneMessages.phoneRecordAttentionPaused()
            guidance = task.outcomeSummary.flatMap { $0.isEmpty ? nil : $0 } ?? PhoneMessages.phoneRecordAttentionPausedGuidance()
        } else if task.status == "open", let children = task.children, children.total > 0 {
            title = PhoneMessages.phoneRecordPartsDo(count: children.total)
            guidance = PhoneMessages.phoneRecordPartsProgress(closed: String(children.closed), open: String(children.total - children.closed))
        }
        let waits = attentionWaits(task)
        if !waits.isEmpty {
            let words = waits.map { waitText($0, now: now, zone: zone) }.joined(separator: "; ")
            if danger { guidance = "\(guidance) \(words)" } else {
                title = words
                if waits.contains(where: { $0.kind == "start" }) { guidance = PhoneMessages.phoneRecordAttentionStartTime() }
            }
        }
        return title.isEmpty ? nil : Attention(title: title, guidance: guidance, urgent: urgent, danger: danger)
    }

    /// `partsAttentionOf`: what an unstarted parent waits on, from what its open parts are doing, most pressing first;
    /// nil on any other task, on a parent a blocker holds, and from an older Mac that sends no parts.
    static func partsAttention(_ task: PhoneTask) -> (String, String)? {
        // Only a parent that never runs itself: a program runs while open, and a when-ready parent starts later.
        guard task.status == "open", task.startPolicy == "on-request", task.program != true,
              task.blockedBy.isEmpty, task.flags?.blocked != true else { return nil }
        let parts = task.parts ?? []
        let open = parts.filter { $0.status == "open" || $0.status == "active" }
        if open.isEmpty { return nil }
        let marks = open.map { PhoneTaskFacts.status($0).mark }
        if open.count == 1, let part = open.first, let mark = marks.first {
            let key = part.key.isEmpty ? part.id : part.key
            switch mark {
            case "backlog": return (PhoneMessages.recordPartsLastBacklog(), PhoneMessages.recordPartsLastBacklogGuidance(key: key))
            case "waiting": return (PhoneMessages.recordPartsLastWaiting(), PhoneMessages.recordPartsLastWaitingGuidance(key: key))
            case "interrupted": return (PhoneMessages.recordPartsLast(), PhoneMessages.recordPartsLastInterrupted(key: key))
            case "working": return (PhoneMessages.recordPartsLast(), PhoneMessages.recordPartsLastWorking(key: key))
            case "starting": return (PhoneMessages.recordPartsLast(), PhoneMessages.recordPartsLastStarting(key: key))
            case "idle": return (PhoneMessages.recordPartsLast(), PhoneMessages.recordPartsLastIdle(key: key))
            case "queued": return (PhoneMessages.recordPartsLast(), PhoneMessages.recordPartsLastQueued(key: key))
            default: return nil
            }
        }
        let said: [(String, (Int) -> String)] = [
            ("waiting", { PhoneMessages.recordPartsCountWaiting(count: $0) }),
            ("interrupted", { PhoneMessages.recordPartsCountInterrupted(count: $0) }),
            ("working", { PhoneMessages.recordPartsCountWorking(count: $0) }),
            ("starting", { PhoneMessages.recordPartsCountStarting(count: $0) }),
            ("idle", { PhoneMessages.recordPartsCountIdle(count: $0) }),
            ("queued", { PhoneMessages.recordPartsCountQueued(count: $0) }),
            ("backlog", { PhoneMessages.recordPartsCountBacklog(count: $0) }),
        ]
        let counts = said.compactMap { mark, words in
            let count = marks.filter { $0 == mark }.count
            return count > 0 ? words(count) : nil
        }
        return (PhoneMessages.recordPartsOpen(open: open.count.formatted(.number.locale(PhoneFormats.locale)), total: parts.count),
                PhoneMessages.recordPartsOpenGuidance(counts: PhoneFormats.list(counts)))
    }

    static var closeWords: [String: String] {
        ["landed": PhoneMessages.phoneRecordClosedMerged(), "merged": PhoneMessages.phoneRecordClosedMerged(),
         "released": PhoneMessages.phoneRecordClosedReleased(), "answered": PhoneMessages.phoneRecordClosedAnswered(),
         "settled": PhoneMessages.phoneRecordClosedClosed(), "finished": PhoneMessages.phoneRecordClosedFinished(),
         "cancelled": PhoneMessages.phoneRecordClosedDropped(), "discarded": PhoneMessages.phoneRecordClosedDiscarded(),
         "failed": PhoneMessages.phoneRecordClosedFailed(), "superseded": PhoneMessages.phoneRecordClosedSuperseded()]
    }

    /// How a closed task closed: a merge with its change and checks, work another task carries on, or the word it
    /// closed with and its note, each with the age of `at` said as a time past.
    public struct ClosedLine: Equatable, Sendable {
        public enum Lead: Equatable, Sendable {
            case merged(pullRequest: Bool, checksPassed: Bool)
            case carried(note: String)
            case closed(word: String, note: String?)
        }
        public let lead: Lead
        public let at: Double?
        public let change: PhoneTaskFacts.Change?
        public func words(now: Double) -> String {
            let age = at.map { PhoneTaskFacts.checksFinishedAgo($0, now: now) } ?? ""
            switch lead {
            case .merged(let pullRequest, let checksPassed):
                let merged = change.map { change in
                    pullRequest ? PhoneMessages.phoneRecordClosedMergedPullRequest(age: age, label: change.label ?? "")
                        : PhoneMessages.phoneRecordClosedMergedBranch(age: age, label: change.label ?? "")
                } ?? PhoneMessages.phoneRecordClosedMergedAt(age: age)
                return checksPassed ? "\(merged) \(PhoneMessages.phoneRecordClosedChecksPassed())" : merged
            case .carried(let note): return PhoneMessages.phoneRecordClosedCarried(age: age, note: note)
            case .closed(let word, let note):
                return note.map { PhoneMessages.phoneRecordClosedWithNote(age: age, note: $0, status: word) }
                    ?? PhoneMessages.phoneRecordClosedAt(age: age, status: word)
            }
        }
    }

    public static func closedLine(_ task: PhoneTask) -> ClosedLine? {
        guard task.status == "done" || task.status == "dropped" else { return nil }
        let at = task.closing?.at ?? task.closedAt
        if task.closedReason == "landed" || task.closedReason == "merged" {
            let facts = task.delivery
            let number = facts?.prNumber.flatMap { $0 == 0 ? nil : $0 }
            let label = facts?.changeLabel ?? number.map { "#\($0)" }
            let pullRequest = number != nil || label?.hasPrefix("#") == true
            // i18n-exempt: the change's kind, not shown; the closed line words it
            let noun = pullRequest ? "pull request" : "branch"
            return ClosedLine(lead: .merged(pullRequest: pullRequest, checksPassed: facts?.ci == "green"), at: at,
                              change: label.map { PhoneTaskFacts.Change(noun: noun, label: $0, url: facts?.prUrl) })
        }
        // Work another task carries on closed done: its words say where that work stands.
        if task.status == "done" && task.closedReason == "superseded", let note = task.closing?.note, !note.isEmpty {
            return ClosedLine(lead: .carried(note: note), at: at, change: nil)
        }
        let word = task.closedReason.map { closeWords[$0] ?? $0 }
            ?? (task.status == "done" ? PhoneMessages.phoneRecordClosedDone() : PhoneMessages.phoneRecordClosedDropped())
        let note = task.closing?.note.flatMap { $0.isEmpty ? nil : $0 }
        return ClosedLine(lead: .closed(word: word, note: note), at: at, change: nil)
    }

    /// The captain's messages on the task besides the words that started it.
    public static func asks(_ task: PhoneTask) -> [PhoneTask.Ask] {
        let words = task.intent?.userWords ?? ""
        return (task.asks ?? []).filter { $0.text != words }
    }

    /// The fold under the goal, named by what it holds with how many of the captain's messages are in it.
    public static func wordsFoldName(_ task: PhoneTask) -> String? {
        let words = task.intent?.userWords ?? ""
        let count = asks(task).count + (words.isEmpty ? 0 : 1)
        let filed = task.filing != nil && task.status != "open"
        let unplanned = task.skippedPlanBecause.map { !$0.isEmpty } ?? false
        switch (filed, unplanned, count > 0) {
        case (true, true, true): return PhoneMessages.phoneRecordFoldFiledPlanMessages(count: count)
        case (true, true, false): return PhoneMessages.phoneRecordFoldFiledPlan()
        case (true, false, true): return PhoneMessages.phoneRecordFoldFiledMessages(count: count)
        case (true, false, false): return PhoneMessages.phoneRecordFoldFiled()
        case (false, true, true): return PhoneMessages.phoneRecordFoldPlanMessages(count: count)
        case (false, true, false): return PhoneMessages.phoneRecordFoldPlan()
        case (false, false, true): return PhoneMessages.phoneRecordFoldMessages(count: count)
        case (false, false, false): return nil
        }
    }

    // MARK: The facts

    static var deliveryNames: [String: String] {
        ["direct-pr": PhoneMessages.phoneRecordDeliveryPullRequest(), "queue-pr": PhoneMessages.phoneRecordDeliveryBatched(),
         "local-only": PhoneMessages.phoneRecordDeliveryLocal(), "in-place": PhoneMessages.phoneRecordDeliveryInPlace()]
    }

    /// The Delivery cell (RecordCard's `deliveryWordsOf`): how the work reaches the project and the care it takes.
    public static func deliveryWords(_ task: PhoneTask) -> String {
        let mode = task.policies?.delivery.value ?? task.delivery?.mode
        let care = task.policies?.rigor.value ?? task.rigor
        return [mode.map { deliveryNames[$0] ?? $0 }, care.map { PhoneMessages.phoneRecordDeliveryRigor(care: PhoneRecordWords.care[$0] ?? $0) }]
            .compactMap(\.self).joined(separator: " · ")
    }

    public struct Fact: Equatable, Sendable {
        public let id: String
        public let term: String
        public let value: String
        /// Where a policy came from: This task, Parent task or Project setting.
        public let source: String?
    }

    public struct More: Equatable, Sendable {
        public let facts: [Fact]
        public let helper: String
        /// What the closed row holds, named beside it.
        public let preview: String
    }

    static var modeWords: [String: String] {
        ["direct-pr": PhoneMessages.phoneRecordModePullRequest(), "queue-pr": PhoneMessages.phoneRecordModeBatched(),
         "local-only": PhoneMessages.phoneRecordModeLocal(), "in-place": PhoneMessages.phoneRecordModeInPlace()]
    }

    /// The record's one closed More row: the crewmate, the branch and the task's policies with where each came from.
    public static func more(_ task: PhoneTask) -> More? {
        var facts: [Fact] = []
        func fact(_ id: String, _ term: String, _ value: String, _ source: String? = nil) {
            facts.append(Fact(id: id, term: term, value: value, source: source.map { PhoneRecordWords.policySource[$0] ?? $0 }))
        }
        if task.deliverable == "operation" {
            fact("deliverable", PhoneMessages.phoneRecordFactResult(), PhoneMessages.phoneRecordFactOperation())
        }
        if let assignee = task.assignee {
            fact("crewmate", PhoneMessages.phoneRecordFactCrewmate(),
                 task.modelLabel.map { PhoneMessages.phoneRecordFactCrewmateOn(crewmate: assignee, model: $0) } ?? assignee)
        }
        if let branch = task.repo?.branch, !branch.isEmpty { fact("branch", PhoneMessages.phoneRecordFactBranch(), branch) }
        if let into = task.repo?.into, !into.isEmpty { fact("into", PhoneMessages.recordFactGoesInto(), into) }
        let lands = (task.delivery?.mode.map { [modeWords[$0] ?? $0] } ?? [])
            + (task.delivery?.landedMode != nil ? [PhoneMessages.phoneRecordLandsMerged()] : [])
            + (task.rigor.map { [PhoneMessages.phoneRecordLandsRigor(care: PhoneRecordWords.care[$0] ?? $0)] } ?? [])
        if let policies = task.policies {
            fact("delivery", PhoneMessages.phoneRecordFactDelivery(),
                 PhoneRecordWords.policyDelivery[policies.delivery.value] ?? policies.delivery.value, policies.delivery.source)
            fact("merging", PhoneMessages.phoneRecordFactMerging(),
                 policies.autonomy.value ? PhoneRecordWords.policyMergesOn : PhoneRecordWords.policyMergesOff, policies.autonomy.source)
            fact("care", PhoneMessages.phoneRecordFactRigor(), PhoneRecordWords.care[policies.rigor.value] ?? policies.rigor.value,
                 policies.rigor.source)
        } else if !lands.isEmpty { fact("delivery", PhoneMessages.phoneRecordFactDelivery(), lands.joined(separator: " · ")) }
        if let runsOn = task.runsOn {
            fact("runs-on", PhoneMessages.phoneRecordFactRunsOn(), runsOn.label, runsOn.source)
            if let reason = runsOn.reason { fact("computer-choice", PhoneMessages.phoneRecordFactComputerChoice(), reason) }
        }
        let closed = task.status == "done" || task.status == "dropped"
        var helper: [String] = []
        if let policies = task.policies, let requested = policies.rigor.requested, requested != policies.rigor.value {
            helper.append(PhoneRecordWords.policyCareBound)
        }
        if closed && task.policies != nil { helper.append(PhoneMessages.phoneRecordMoreClosedHelper()) }
        if !closed && (task.policies != nil || task.runsOn != nil) { helper.append(PhoneRecordWords.policyHelper) }
        guard !facts.isEmpty else { return nil }
        let preview = [task.repo?.branch.flatMap { $0.isEmpty ? nil : PhoneMessages.phoneRecordMorePreviewBranch() },
                       task.runsOn?.reason != nil ? PhoneMessages.phoneRecordMorePreviewComputerChoice() : nil,
                       task.policies != nil || !lands.isEmpty ? PhoneMessages.phoneRecordMorePreviewDelivery() : nil]
            .compactMap(\.self).joined(separator: " · ")
        return More(facts: facts, helper: helper.joined(separator: " "), preview: preview)
    }

    // MARK: Drop task

    /// What pressing Drop task says first instead of asking: the record changed since it was read.
    public static func dropRefusal(_ task: PhoneTask, end: End) -> String? {
        guard end == .dropTask else { return nil }
        return task.dropEffects == nil ? PhoneRecordWords.dropReviewStale : nil
    }

    /// Drop task's one question: whether unfinished work is kept, then its parts, who still waits on it and what keeps
    /// working.
    public static func dropQuestion(_ task: PhoneTask, end: End) -> String {
        let effects = end == .dropTask ? task.dropEffects : nil
        return [dropLead(task.key, started: end == .stopTask), effects.flatMap { dropParts($0.parts) },
                effects.flatMap { dropWaiting($0.waiting.map(\.key)) },
                effects.flatMap { dropUnderway($0.underway.map(\.key)) }].compactMap(\.self).joined(separator: " ")
    }

    static func dropLead(_ key: String, started: Bool) -> String {
        started ? PhoneMessages.phoneRecordDropStarted(key: key) : PhoneMessages.phoneRecordDropUnstarted(key: key)
    }

    static func dropWaiting(_ keys: [String]) -> String? {
        if keys.isEmpty { return nil }
        return PhoneMessages.phoneRecordDropWaiting(count: keys.count, keys: keys.joined(separator: ", "))
    }

    static func dropUnderway(_ keys: [String]) -> String? {
        if keys.isEmpty { return nil }
        return PhoneMessages.phoneRecordDropUnderway(count: keys.count, keys: keys.joined(separator: ", "))
    }

    /// What the one drop does to open parts: they stay planned, and one that started keeps working (`dropPartsLine`).
    static func dropParts(_ parts: [PhoneTask.DropEffects.Part]) -> String? {
        if parts.isEmpty { return nil }
        let started = parts.filter { $0.started == true }.map(\.key)
        let planned = parts.filter { $0.started != true }.map(\.key)
        var lines: [String] = []
        if !planned.isEmpty {
            lines.append(PhoneMessages.phoneRecordDropPartsPlanned(count: planned.count, keys: planned.joined(separator: ", ")))
        }
        if !started.isEmpty {
            lines.append(PhoneMessages.phoneRecordDropPartsStarted(count: started.count, keys: started.joined(separator: ", ")))
        }
        return lines.joined(separator: " ")
    }

    // MARK: The Crewmate tab

    // MARK: A card's browser strip

    /// INF-4578 piece 2: when a card's browser strip reads its task's record again for who is driving. The request
    /// stays up while the captain holds its page on the computer, so the strip must follow the take and the return,
    /// which the Mac notes on the record and so moves the board row's `updatedAt`, as well as the crewmate's turn,
    /// which moves its `activity`; a row with neither moved reads nothing again.
    public static func browserLineRead(_ task: PhoneTask?) -> String {
        "\(task?.activity ?? "")|\(task?.updatedAt.map { String($0) } ?? "")"
    }

    public enum CrewState: String, Sendable { case working, paused, waiting, idle, closed }

    /// Where the crewmate stands: its turn running, the captain holding its browser, a card of its waiting on the
    /// captain, idle, or the task closed.
    public static func crewState(_ task: PhoneTask, live: PhoneCrewLive?) -> CrewState {
        if task.status == "done" || task.status == "dropped" { return .closed }
        if task.browser?.state == "open" && task.browser?.control == "captain" { return .paused }
        // A Stop the computer still holds keeps the line on Working, its button saying Stopping, as the Mac's does.
        if task.activity == "running" || task.activity == "starting" || task.activity == "stopping" || live?.since != nil { return .working }
        if task.waitingCardId != nil || task.flags?.needsYou == true || task.captainWait == true { return .waiting }
        return .idle
    }

    /// The status line's words for each state; none while the task is closed.
    public static func crewWords(_ state: CrewState) -> String? {
        switch state {
        case .working: PhoneRecordWords.crewWorking
        case .paused: PhoneRecordWords.crewPaused
        case .waiting: PhoneRecordWords.crewWaiting
        case .idle: PhoneRecordWords.crewIdle
        case .closed: nil
        }
    }

    /// How long the turn has run: `42s`, `3m 05s`, `1h 07m`.
    public static func elapsed(_ ms: Double) -> String {
        let seconds = max(0, Int((ms / 1000).rounded(.down)))
        if seconds < 60 { return PhoneMessages.phoneRecordElapsedSeconds(seconds: String(seconds)) }
        let minutes = seconds / 60
        if minutes < 60 { return PhoneMessages.phoneRecordElapsedMinutes(minutes: String(minutes), seconds: String(format: "%02d", seconds % 60)) }
        return PhoneMessages.phoneRecordElapsedHours(hours: String(minutes / 60), minutes: String(format: "%02d", minutes % 60))
    }
}

extension PhoneTaskFacts.Status {
    func with(reason: String) -> Self {
        reason == self.reason ? self
            : Self(mark: mark, word: word, reason: reason, outOfReach: outOfReach, wait: wait, since: since, waitsOn: waitsOn)
    }
}
