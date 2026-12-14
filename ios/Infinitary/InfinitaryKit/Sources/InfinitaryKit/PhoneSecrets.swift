import Foundation
import Observation

/// What the home says of this phone's Secrets approvals (`inf:secrets:approvals`).
public struct PhoneApprovals: Decodable, Sendable, Equatable {
    public struct Enrollment: Decodable, Sendable, Equatable {
        public let label: String
        public let generation: Int
        /// The approval key the home holds for this phone, SPKI DER, base64.
        public let key: String
    }
    /// One requested secret as the use prepared it: the captain's own name for it, the environment label that
    /// tells two secrets with the same name apart, and the reference and version this use reads. Never its value.
    public struct Secret: Decodable, Sendable, Equatable {
        public let ref: String
        public let label: String
        public let version: Int
        /// The captain's own label for where it belongs, such as Staging; empty when they gave none.
        public let environment: String
        /// The name the computer's own card gives it among every saved secret: its place only when another saved
        /// secret shares its name, its reference only when both repeat. Nil from an older computer.
        public let name: String?
    }
    public struct Fact: Decodable, Sendable, Equatable { public let name: String; public let value: String }
    /// One waiting use, described as the home's approval card describes it.
    public struct Use: Decodable, Sendable, Equatable, Identifiable {
        public let request: String
        public let card: String?
        public let digest: String
        public let expires: Int64
        public let nonce: String?
        public let reason: String
        public let recipient: String
        /// The title of the task that asked; nil when no task asked, or from a computer that does not say.
        public let task: String?
        public let secrets: [Secret]
        public let facts: [Fact]
        public var id: String { request }
        /// What tells one requested secret apart, after its name: its environment when there is one, and its
        /// reference only when another secret of this use shares its name and environment. INF-1690's plan names
        /// a secret by its name and place, never by a reference or version it does not need.
        public func detail(_ secret: Secret) -> [String] {
            let twin = secrets.contains { $0.ref != secret.ref && $0.label == secret.label && $0.environment == secret.environment }
            return (secret.environment.isEmpty ? [] : [secret.environment]) + (twin ? [secret.ref] : [])
        }
        /// How the phone names a requested secret wherever it asks: as the computer's card names it, so the title,
        /// the foot and the confirmation agree; from an older computer, the name first, then what tells it apart.
        public func named(_ secret: Secret) -> String {
            if let name = secret.name { return name }
            let detail = detail(secret)
            return detail.isEmpty ? secret.label : "\(secret.label) (\(detail.joined(separator: ", ")))"
        }
        /// The sentence the system's confirmation shows, naming exactly what this Allow gives and to whom.
        public var giving: String {
            PhoneMessages.phoneSecretsGiveOnce(recipient: task ?? recipient, secrets: secrets.map(named).joined(separator: ", "))
        }
    }
    public let availability: String
    public let home: String?
    public let device: Enrollment?
    public let offered: Bool
    /// The person turned this phone's Approves secret uses switch on in Settings → Devices on the computer, so this
    /// phone offers its key now. An older home never says it.
    public let asked: Bool?
    public let waiting: [Use]
    /// One waiting bring that gives kept keys to its program: its Bring into Secrets signs as an Only this time does,
    /// and the computer then asks nothing of its own (docs/secrets.md, "Remote decisions"). Never a value.
    public struct Bring: Decodable, Sendable, Equatable {
        public let card: String
        public let pass: String
        public let request: String
        public let digest: String
        public let expires: Int64
        public let nonce: String?
        /// The program the keys go to, as the card's Runs line names it.
        public let recipient: String
        /// The kept keys it gets, by name.
        public let secrets: [String]
        /// The sentence the system's confirmation shows, naming exactly what this Bring gives and to whom.
        public var giving: String {
            PhoneMessages.phoneSecretsGiveOnce(recipient: recipient, secrets: secrets.joined(separator: ", "))
        }
    }
    /// Nil from a computer before signed brings.
    public let brings: [Bring]?
    /// While the computer cannot confirm the person, the name of each phone or Mac set up to allow there, so the phone
    /// names them instead of sending the person to that computer. Nil while it can confirm, and from an older computer.
    public let approvers: [String]?
    /// The signed formats the computer checks beside the one-use format: `PhoneDecision.rowsFormat` lets one signature
    /// allow a shared card's ticked rows, and `PhoneDecision.taskFormat` lets that signature be Allow for this task. Nil
    /// from an older computer, where this phone signs one row per press and Allow for this task stays on the computer.
    public let formats: [String]?
}

/// This phone's side of Secrets approvals: its key, its enrollment on the home and its decisions. The home
/// decides; the phone only offers its key, signs an Allow the person confirmed, or refuses.
@MainActor @Observable public final class PhoneSecrets {
    public private(set) var approvals: PhoneApprovals?
    public private(set) var key: ApprovalKey?
    /// The damaged record this phone last read in place of a key, which only `setUpAgain` replaces.
    public private(set) var damage: ApprovalKey.Damage?
    public private(set) var problem: String?
    public private(set) var busy = false
    /// The name this phone offers with its key, the same one it joined with: iPhone or iPad.
    public let label: String
    @ObservationIgnored private let session: any SecretsHome
    @ObservationIgnored private let loadKey: () throws -> ApprovalKey?
    @ObservationIgnored private let createKey: () throws -> ApprovalKey
    @ObservationIgnored private let replaceKey: (ApprovalKey.Damage) throws -> ApprovalKey
    @ObservationIgnored private var loaded = false
    @ObservationIgnored private var reading = 0
    /// The offer this phone makes by itself when the computer asks. It runs on its own, as the switch's does: the
    /// card it raises pushes a Secrets change, whose read takes over from the one which started it.
    @ObservationIgnored private(set) var asking: Task<Void, Never>?
    /// The newest read a change notice started (`changed`).
    @ObservationIgnored private(set) var rereading: Task<Void, Never>?

    public convenience init(session: ReadOnlySession, label: String, loadKey: @escaping () throws -> ApprovalKey? = ApprovalKey.load,
                            createKey: @escaping () throws -> ApprovalKey = ApprovalKey.create,
                            replaceKey: @escaping (ApprovalKey.Damage) throws -> ApprovalKey = ApprovalKey.replace) {
        self.init(home: session, label: label, loadKey: loadKey, createKey: createKey, replaceKey: replaceKey)
        session.onSecretsChanged = { [weak self] in self?.changed() }
    }

    init(home: any SecretsHome, label: String = "iPhone", loadKey: @escaping () throws -> ApprovalKey?,
         createKey: @escaping () throws -> ApprovalKey, replaceKey: @escaping (ApprovalKey.Damage) throws -> ApprovalKey) {
        self.session = home; self.label = label; self.loadKey = loadKey; self.createKey = createKey; self.replaceKey = replaceKey
    }

    public enum Standing: Equatable { case unavailable, none, damaged, offered, enrolled, replaced }
    /// Where this phone stands: enrolled only while the home holds this phone's own key, and nothing to set
    /// up until Secrets on the computer is set up and open.
    public var standing: Standing {
        guard let approvals, approvals.availability == "available" else { return .unavailable }
        if key == nil, damage != nil { return .damaged }
        if approvals.offered { return .offered }
        guard let enrolled = approvals.device else { return .none }
        return enrolled.key == key?.publicKey ? .enrolled : .replaced
    }

    /// The use a press on this card answers. A card listing several uses answers its oldest row the press did not
    /// read unticked; its Only this time signs every such row at once where the computer reads `rowsFormat`
    /// (`rows(card:answers:)`), and one per press on an older computer (docs/secrets.md, "Uses that wait together").
    public func use(card: String, answers: [PhoneJSON] = []) -> PhoneApprovals.Use? {
        approvals?.waiting.first { $0.card == card && Self.reading(answers, $0) == .ticked }
    }

    /// How a press read one row's Allow box: ticked with its one value, or with no reading of it, as from a body that
    /// draws none; unticked with none; anything else is no answer the box offers.
    enum Reading { case ticked, unticked, unreadable }
    static func reading(_ answers: [PhoneJSON], _ use: PhoneApprovals.Use) -> Reading {
        guard let box = answers.first(where: { $0["name"].text == PhoneDecision.rowField + use.request }) else { return .ticked }
        let values = box["values"].list
        if values.isEmpty { return .unticked }
        return values.count == 1 && values[0].text == PhoneDecision.rowValue ? .ticked : .unreadable
    }

    /// What one Only this time on a shared card signs where the computer reads `rowsFormat`: every row the press did
    /// not read unticked, in the card's order, and the rows it read unticked, which the computer refuses. Nil on a card
    /// of one use, from an older computer, or when a box reads as no answer it offers.
    public func rows(card: String, answers: [PhoneJSON] = []) -> (ticked: [PhoneApprovals.Use], refused: [String])? {
        guard shares(card: card), approvals?.formats?.contains(PhoneDecision.rowsFormat) == true else { return nil }
        return listed(card: card, answers: answers)
    }

    /// Every row of this card the press did not read unticked, in the card's order, and the rows it read unticked; nil
    /// when a box reads as no answer it offers or the card lists no waiting use.
    func listed(card: String, answers: [PhoneJSON]) -> (ticked: [PhoneApprovals.Use], refused: [String])? {
        guard let listed = approvals?.waiting.filter({ $0.card == card }), !listed.isEmpty else { return nil }
        let read = listed.map { ($0, Self.reading(answers, $0)) }
        if read.contains(where: { $0.1 == .unreadable }) { return nil }
        return (read.filter { $0.1 == .ticked }.map(\.0), read.filter { $0.1 == .unticked }.map(\.0.request))
    }

    /// Whether this card lists more than one waiting use. Its Not now is then the card's own choice, sent as any card's
    /// choice is, which refuses every row the card listed; the phone's own refusal names one use only.
    public func shares(card: String) -> Bool { (approvals?.waiting.filter { $0.card == card }.count ?? 0) > 1 }

    /// The bring on this card that gives kept keys to its program, as the computer last said.
    public func keyBring(card: String) -> PhoneApprovals.Bring? { approvals?.brings?.first { $0.card == card } }

    /// Whether this phone can approve this bring itself: it is enrolled and the computer gave it the bring's challenge.
    public func allows(_ bring: PhoneApprovals.Bring) -> Bool { standing == .enrolled && bring.nonce != nil }

    /// The Allow a Bring into Secrets carries when its bring gives kept keys to its program. The person confirms first,
    /// and the signature covers this home, the prepared run, its challenge and expiry; nothing is signed when this
    /// phone is not set up to approve or the confirmation fails.
    public func bringDecision(_ bring: PhoneApprovals.Bring) async throws -> [String: Any] {
        guard let key, allows(bring), let enrolled = approvals?.device, let home = approvals?.home, let nonce = bring.nonce
        else { throw PhoneError.refused(PhoneMessages.phoneSecretsTurnOnFirst()) }
        let message = PhoneDecision.message(home: home, device: key.device, generation: enrolled.generation,
            request: bring.request, digest: bring.digest, nonce: nonce, expires: bring.expires)
        let signature = try await key.sign(message, reason: bring.giving)
        return ["device": key.device, "generation": enrolled.generation, "nonce": nonce, "signature": signature]
    }

    /// Whether this phone can allow this use itself: it is enrolled and the home gave it this use's challenge.
    public func allows(_ use: PhoneApprovals.Use) -> Bool { standing == .enrolled && use.nonce != nil }

    /// The line under a use's choices: what Allow asks here, or where else it can be allowed. A computer that cannot
    /// confirm the person can neither allow nor set this phone up, so the line names the devices that can, and none
    /// when no device can, since the computer's card already says so (docs/secrets.md, "Saved decisions").
    public func note(_ use: PhoneApprovals.Use, computer: String) -> String? {
        if allows(use) { return PhoneMessages.phoneCardsApprovalAsks(confirmation: ApprovalKey.confirmation) }
        return Choice.setUpFirst.notice(computer: computer, approvers: approvals?.approvers)
    }

    /// What a press on one of a use card's own choices does here (docs/secrets.md, "Remote decisions").
    public enum Choice: Equatable, Sendable {
        /// The phone confirms the person and signs an Only this time with its own key.
        case allow
        /// The phone confirms the person and signs Allow for this task, or Allow for each task, over the card's ticked
        /// rows (`PhoneDecision.taskFormat`); the computer grants each row's task the allowance its own press grants.
        case allowTask
        /// The phone refuses; a refusal needs no key.
        case deny
        /// An Only this time on a phone not enrolled: the press says where to set up, or to allow on the computer.
        case setUpFirst
        /// Always allow or a short allowance, which only the computer's own confirmation saves, or Allow for this task
        /// on an older computer that reads no `taskFormat`.
        case onComputer

        /// What a press says instead of deciding, for a choice made elsewhere. `approvers` is the computer's list
        /// while it cannot confirm the person (`PhoneApprovals.approvers`): then only those devices can allow.
        public func notice(computer: String, approvers: [String]? = nil) -> String? {
            switch self {
            case .allow, .allowTask, .deny: return nil
            case .setUpFirst:
                guard let approvers else { return PhoneMessages.phoneCardsApprovalTurnOn(computer: computer) }
                return approvers.isEmpty ? nil
                    : PhoneMessages.phoneCardsApprovalOnDevices(computer: computer, devices: PhoneFormats.list(approvers, or: true))
            case .onComputer: return PhoneMessages.phoneCardsDoThisOn(computer: computer)
            }
        }

        /// The choice's name for UI tests: the phone's own Only this time and Not now keep theirs, and any other
        /// choice is named by its pass, as every card's choices are.
        public func identifier(_ pass: String?) -> String {
            self == .allow ? "approval-allow" : self == .deny ? "approval-deny" : "card-action-\(pass ?? "")"
        }
    }

    /// The phone keeps every choice the computer's card carries and reads which answer each gives from the start of
    /// its pass (`allow-once:<id>`, the computer's SECRET_USE_ANSWERS), so a choice it cannot make here stays
    /// drawn and says where to make it instead of vanishing.
    public func choice(_ pass: String?, for use: PhoneApprovals.Use) -> Choice {
        switch pass?.split(separator: ":", maxSplits: 1).first {
        case "deny": return .deny
        case "allow-once": return allows(use) ? .allow : .setUpFirst
        case "allow-task" where approvals?.formats?.contains(PhoneDecision.taskFormat) == true:
            return allows(use) ? .allowTask : .setUpFirst
        default: return .onComputer
        }
    }

    /// The home's Secrets changed, or contact came back: every notice starts a read of its own, and only the newest
    /// read's answer stands (`reading`), so changes that arrive together end at the home's last answer (INF-4168).
    func changed() {
        rereading = Task { await read() }
    }

    /// Reads the home's answer again. A home without phone approvals refuses the read, and the phone shows none.
    /// When the person turned this phone's switch on at the computer (INF-1690 piece 4), the phone offers its key
    /// at once, as its own switch does: the computer then shows the code to compare, and nothing is enrolled until
    /// the person confirms there. A key the home holds without knowing which paired phone it belongs to is offered
    /// again so the home can link it, through the same comparison. A damaged record waits for the person's choice.
    public func read() async {
        if !loaded { loadKept() }
        reading += 1
        let current = reading
        do {
            let answer = try await session.request(.secretApprovals, args: [["device": key?.device ?? Self.unenrolled]], as: PhoneApprovals.self)
            guard current == reading else { return }
            approvals = answer
            if answer.asked == true, !busy, [.none, .replaced, .enrolled].contains(standing) {
                asking = Task { await self.setUp(label: self.label) }
            }
        } catch {
            if current == reading { approvals = nil }
        }
    }

    /// Offers this phone's key to the home, which asks the captain to compare the code and confirm there.
    /// A phone whose enrollment the home no longer holds offers a new key. A kept key the phone could not read
    /// before, as while it was locked, is read again first, so the home keeps the enrollment it holds.
    public func setUp(label: String) async {
        guard !busy else { return }
        busy = true; problem = nil
        defer { busy = false }
        do {
            if key == nil, !loaded { key = try keptKey(); damage = nil; loaded = true }
            if key == nil || standing == .replaced { key = try createKey(); loaded = true }
            try await offer(label: label)
        } catch PhoneError.damagedApproval(let found) { damage = found }
        catch { problem = error.localizedDescription }
    }

    /// Set up approvals again, the person's choice for a damaged record. Only the damaged record this phone
    /// read is replaced, by a new key under a new device name, which the home enrolls like a first key: the
    /// person compares its code and confirms on the computer. An earlier enrollment the home holds stays
    /// there, and nothing it allowed carries over. When the replacement is refused, the phone reads its
    /// record again and shows what it keeps now.
    public func setUpAgain(label: String) async {
        guard !busy, let damage else { return }
        busy = true; problem = nil
        defer { busy = false }
        do {
            key = try replaceKey(damage)
        } catch {
            let refusal = error.localizedDescription
            loaded = false
            await read()
            problem = refusal
            return
        }
        self.damage = nil; loaded = true
        do { try await offer(label: label) } catch { problem = error.localizedDescription }
    }

    private func offer(label: String) async throws {
        guard let key else { return }
        approvals = try await session.request(.secretEnroll, args: [["device": key.device, "label": label, "key": key.publicKey]], as: PhoneApprovals.self)
    }

    /// Reads the kept key. A damaged record is its own state and is kept as it is; any other failure is a
    /// problem to show, never an absence.
    private func loadKept() {
        do { key = try loadKey(); damage = nil; loaded = true; problem = nil }
        catch PhoneError.damagedApproval(let found) { key = nil; damage = found; problem = nil }
        catch { problem = error.localizedDescription }
    }

    /// The key this phone keeps, or nil when it keeps none or only a record it refuses, which a new key replaces.
    /// A Keychain it cannot read now is an error, never a reason to replace the key, and so is a damaged record.
    private func keptKey() throws -> ApprovalKey? {
        do { return try loadKey() } catch PhoneError.unusableApproval { return nil }
    }

    /// The result of one decision, in the words the phone shows.
    public enum Outcome: Equatable {
        case accepted, stillWaiting, refused(String)

        /// A receipt is not acceptance of a different choice, nor permission to repeat an uncertain use.
        init(state: String, allowing: Bool) {
            if (allowing && ["executing", "completed"].contains(state)) || (!allowing && state == "denied") {
                self = .accepted
            } else if state == "waiting" {
                self = .stillWaiting
            } else {
                let words: String
                switch state {
                case "unavailable": words = PhoneMessages.phoneSecretsRefusedUnavailable()
                case "expired": words = PhoneMessages.phoneSecretsRefusedExpired()
                case "denied": words = PhoneMessages.phoneSecretsRefusedDenied()
                case "cancelled", "invalidated": words = PhoneMessages.phoneSecretsRefusedGone()
                case "executing", "completed": words = PhoneMessages.phoneSecretsRefusedStarted()
                default: words = PhoneMessages.phoneSecretsRefusedUnknown()
                }
                self = .refused(words)
            }
        }
    }

    /// Allows one use: the person confirms now, and the signature covers this home, request, digest,
    /// challenge, expiry and decision. Nothing is sent when the confirmation fails.
    public func allow(_ use: PhoneApprovals.Use) async throws -> Outcome {
        guard let key, standing == .enrolled, let enrolled = approvals?.device, let home = approvals?.home, let nonce = use.nonce
        else { throw PhoneError.refused(PhoneMessages.phoneSecretsTurnOnFirst()) }
        let message = PhoneDecision.message(home: home, device: key.device, generation: enrolled.generation,
            request: use.request, digest: use.digest, nonce: nonce, expires: use.expires)
        let signature = try await key.sign(message, reason: use.giving)
        return try await decide(["kind": "allow", "request": use.request, "device": key.device,
            "generation": enrolled.generation, "nonce": nonce, "signature": signature])
    }

    /// Allows a shared card's ticked rows with one signature (`PhoneDecision.rowsFormat`): the person confirms once,
    /// and the signature covers this home, each row's request, digest, challenge and expiry in the card's order, and
    /// the decision. The rows the press read unticked go beside it, so the computer refuses those and allows nothing
    /// unless both lists together name every row it shows. `pass` is the Only this time pressed: the computer allows
    /// only while its card still offers it, so a row that joined after the drawing pressed allows nothing. Nothing is
    /// sent when the confirmation fails.
    public func allowRows(card: String, pass: String, ticked: [PhoneApprovals.Use], refused: [String], task: Bool = false) async throws -> Outcome {
        guard let key, standing == .enrolled, let enrolled = approvals?.device, let home = approvals?.home, !ticked.isEmpty
        else { throw PhoneError.refused(PhoneMessages.phoneSecretsTurnOnFirst()) }
        var uses: [(request: String, digest: String, nonce: String, expires: Int64)] = []
        for use in ticked {
            guard let nonce = use.nonce else { throw PhoneError.refused(PhoneMessages.phoneSecretsTurnOnFirst()) }
            uses.append((request: use.request, digest: use.digest, nonce: nonce, expires: use.expires))
        }
        let message = PhoneDecision.rowsMessage(home: home, device: key.device, generation: enrolled.generation, uses: uses, task: task)
        let signature = try await key.sign(message, reason: task ? PhoneMessages.phoneSecretsGiveTask(count: uses.count)
            : PhoneMessages.phoneSecretsGiveRows(count: uses.count))
        var decision: [String: Any] = ["kind": "allow-rows", "card": card, "pass": pass, "device": key.device, "generation": enrolled.generation,
            "uses": uses.map { ["request": $0.request, "nonce": $0.nonce] }, "refused": refused, "signature": signature]
        if task { decision["allows"] = "task" }
        return try await decide(decision)
    }

    /// Decides a press on a use card's own choice. On a shared card whose computer reads `rowsFormat`, Only this time
    /// signs every ticked row at once, sent with `pass`, the choice pressed; Allow for this task does so on any card;
    /// otherwise it decides the one use, as `decide(_:_:)` does.
    public func decide(_ choice: Choice, _ use: PhoneApprovals.Use, card: String, pass: String?, answers: [PhoneJSON]) async throws -> Outcome {
        // Allow for this task signs the card's ticked rows, one or several, as one list ending `allowTask`.
        if choice == .allowTask {
            guard let pass, let rows = listed(card: card, answers: answers), !rows.ticked.isEmpty
            else { throw PhoneError.refused(PhoneMessages.phoneSecretsRefusedGone()) }
            return try await allowRows(card: card, pass: pass, ticked: rows.ticked, refused: rows.refused, task: true)
        }
        if choice == .allow, let pass, let rows = rows(card: card, answers: answers), !rows.ticked.isEmpty {
            return try await allowRows(card: card, pass: pass, ticked: rows.ticked, refused: rows.refused)
        }
        return try await decide(choice, use)
    }

    /// Decides one use by a choice the phone makes itself: Only this time signs and Not now refuses. A choice made
    /// elsewhere sends nothing.
    public func decide(_ choice: Choice, _ use: PhoneApprovals.Use) async throws -> Outcome {
        switch choice {
        case .allow: return try await allow(use)
        case .deny: return try await deny(use)
        case .setUpFirst, .onComputer, .allowTask: throw PhoneError.refused(PhoneMessages.phoneSecretsTurnOnFirst())
        }
    }

    /// Refuses one use. A refusal needs no key.
    public func deny(_ use: PhoneApprovals.Use) async throws -> Outcome {
        try await decide(["kind": "deny", "request": use.request])
    }

    private func decide(_ decision: [String: Any]) async throws -> Outcome {
        struct Decided: Decodable { let state: String }
        let decided = try await session.request(.secretDecide, args: [decision], as: Decided.self)
        await read()
        return Outcome(state: decided.state, allowing: decision["kind"] as? String != "deny")
    }

    /// A device name no phone keeps, for reading before this phone has a key.
    static let unenrolled = "unenrolled"
}

/// What this phone's approvals ask of the home: the session to the joined computer. Tests give a stand-in home.
@MainActor protocol SecretsHome: AnyObject {
    func request<T: Decodable & Sendable>(_ channel: PhoneRequest, args: [Any], as: T.Type) async throws -> T
}

extension ReadOnlySession: SecretsHome {}
