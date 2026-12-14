import Foundation
import Network
import Security
import Synchronization

/// The phone's side of a move's reach check and of Reach it at another address (docs/ios.md, "Moving the first
/// mate"; `src/shared/contract-changes/home-move-reach-phone.md`): every dial is one TLS 1.3 handshake pinned to a
/// computer's key, and an address counts as reached only once that handshake finished with that key.
public enum PhoneMoveReach {
    /// Why an address was not reached, as the computer's check names it (`homeDialWhySchema`).
    public enum Why: String, Sendable, CaseIterable {
        case noAnswer = "no-answer", refused, otherKey = "other-key"
    }

    /// One pinned dial: nil once the computer with `pin` answered at `address`, or why it did not.
    public typealias Dial = @Sendable (_ address: String, _ pin: String) async -> Why?

    /// The live frame the home asks a window or phone by (`WINDOW_ASK_LIVE`).
    public static let askChannel = "inf:view:ask"
    /// The ask a move's reach check sends (`inf:devices:reach`).
    public static let reachChannel = "inf:devices:reach"
    /// Each dial's own limit, the computer's `REACH_DIAL_MS`; the home waits twice as long for the whole answer.
    public static let dialSeconds: Double = 5
    /// What `work` gives by `deadline`, or nil once it passed; work still running then is left to finish unread.
    static func until<T: Sendable>(_ deadline: ContinuousClock.Instant,
                                   _ work: @escaping @Sendable () async -> T?) async -> T? {
        let once = Once<T?>()
        return await withCheckedContinuation { continuation in
            once.hold(continuation)
            Task { once.resume(await work()) }
            Task { try? await Task.sleep(until: deadline, clock: .continuous); once.resume(nil) }
        }
    }

    /// The most addresses an ask names (`PAIRING_LINK_ALSO_MAX` + 1).
    public static let maxAddresses = 9

    public struct Ask: Equatable, Sendable {
        public let id: String
        public let addresses: [String]
        public let pin: String
    }

    /// The reach check in a live `inf:view:ask` frame's payload meant for this phone; nil for any other ask, one for
    /// another device, or one whose shape the computer's schema would refuse.
    public static func ask(_ payload: Any?, deviceID: String) -> Ask? {
        guard let frame = payload as? [String: Any],
              let id = frame["id"] as? String, (1...64).contains(id.count),
              frame["deviceId"] as? String == deviceID, frame["channel"] as? String == reachChannel,
              let args = frame["args"] as? [Any], args.count == 1,
              let first = args.first as? [String: Any], Set(first.keys) == ["addresses", "pin"],
              let addresses = first["addresses"] as? [String], (1...maxAddresses).contains(addresses.count),
              addresses.allSatisfy({ split($0) != nil }),
              let pin = first["pin"] as? String, (1...128).contains(pin.count)
        else { return nil }
        return Ask(id: id, addresses: addresses, pin: pin)
    }

    /// The `inf:view:answer` arguments: every address dialed at once, each with why where that key did not answer.
    public static func answer(_ ask: Ask, dial: @escaping Dial) async -> [Any] {
        let found = await withTaskGroup(of: (Int, Why?).self) { group in
            for (index, address) in ask.addresses.enumerated() {
                group.addTask { (index, await dial(address, ask.pin)) }
            }
            var found = [Why?](repeating: nil, count: ask.addresses.count)
            for await (index, why) in group { found[index] = why }
            return found
        }
        let addresses: [[String: Any]] = zip(ask.addresses, found).map { address, why in
            why.map { ["address": address, "why": $0.rawValue] } ?? ["address": address]
        }
        return [ask.id, ["ok": true, "result": ["addresses": addresses]]]
    }

    // MARK: Reach it at another address

    /// What Try it found at the address typed, as the computer's own Try it names it (`ReachAtAnswer`).
    public enum Outcome: Equatable, Sendable {
        case notAnAddress
        case reached(String)
        case otherKey(String)
        case noAnswer(String)
    }

    /// The address a person typed, as a dial address (`typedDialAddress`): `host` alone takes `port`, `host:port`
    /// and `[v6]:port` stand as typed, and a bare IPv6 address takes `port` in brackets.
    public static func typed(_ text: String, port: Int = PhoneContract.connectionPort) -> String? {
        let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty, typed.count <= 260 else { return nil }
        if split(typed) != nil { return typed }
        let bare = typed.contains(":") ? "[\(typed)]:\(port)" : "\(typed):\(port)"
        return split(bare) != nil ? bare : nil
    }

    /// The paired record once `at` answered with its key: `at` first, then every address it kept before, as
    /// `PhoneHomeMove.followed` orders a move's addresses ahead of the old ones.
    public static func kept(_ mac: JoinedMac, at: String) -> JoinedMac {
        var next = mac
        next.addresses = Array(([at] + mac.addresses.filter { $0 != at }).prefix(25))
        return next
    }

    /// Try it: the typed address is dialed once, pinned to the kept pin. Only an address that answered with that key
    /// comes back with a record to keep; another key, no answer or text that names no address keeps nothing.
    public static func tryAddress(_ text: String, mac: JoinedMac, dial: Dial) async -> (Outcome, JoinedMac?) {
        guard let at = typed(text) else { return (.notAnAddress, nil) }
        switch await dial(at, mac.pin) {
        case nil: return (.reached(at), kept(mac, at: at))
        case .otherKey: return (.otherKey(at), nil)
        case .noAnswer, .refused: return (.noAnswer(at), nil)
        }
    }

    /// `host:port` as the computer's `splitDialAddress` reads it; nil for anything else.
    static func split(_ text: String) -> (host: String, port: UInt16)? {
        let host: Substring, portText: Substring
        if text.hasPrefix("[") {
            guard let close = text.firstIndex(of: "]"), text[text.index(after: close)...].hasPrefix(":") else { return nil }
            host = text[text.index(after: text.startIndex)..<close]
            portText = text[text.index(close, offsetBy: 2)...]
            guard (2...45).contains(host.count), host.contains(":"),
                  host.allSatisfy({ $0.isHexDigit || $0 == ":" || $0 == "." }) else { return nil }
        } else {
            let parts = text.split(separator: ":", omittingEmptySubsequences: false)
            guard parts.count == 2 else { return nil }
            host = parts[0]; portText = parts[1]
            guard (1...253).contains(host.count), !host.contains("["), !host.contains("]"),
                  host.split(separator: ".", omittingEmptySubsequences: false).allSatisfy(isLabel) else { return nil }
        }
        guard (1...5).contains(portText.count), portText.allSatisfy(\.isASCIIDigit),
              let port = Int(portText), (1...65_535).contains(port) else { return nil }
        return (String(host), UInt16(port))
    }

    private static func isLabel(_ label: Substring) -> Bool {
        guard (1...63).contains(label.count), let first = label.first, let last = label.last,
              first.isASCIILetterOrDigit, last.isASCIILetterOrDigit else { return false }
        return label.allSatisfy { $0.isASCIILetterOrDigit || $0 == "-" }
    }
}

private extension Character {
    var isASCIIDigit: Bool { isASCII && isNumber }
    var isASCIILetterOrDigit: Bool { isASCII && (isLetter || isNumber) }
}

/// A continuation resumed by whichever side comes first.
private final class Once<T: Sendable>: Sendable {
    private let waiting = Mutex<CheckedContinuation<T, Never>?>(nil)
    func hold(_ continuation: CheckedContinuation<T, Never>) { waiting.withLock { $0 = continuation } }
    func resume(_ value: T) { waiting.withLock { held in defer { held = nil }; return held }?.resume(returning: value) }
}

extension Duration {
    var seconds: Double { Double(components.seconds) + Double(components.attoseconds) / 1e18 }
}

/// One TLS 1.3 handshake to a computer, pinned to its key, the phone's own key offered as the computer asks. A
/// computer's reach listener ends each connection once its handshake is done, so the finished handshake is the
/// answer: the leaf key's pin is compared in the verify step, and the connection is ready only once the computer also
/// proved it holds that key (TLS 1.3's CertificateVerify, which a pin compared alone does not prove).
public enum PinnedHandshake {
    public static func dial(_ address: String, pin: String, phone: PhoneIdentity?,
                            proxy: PhoneTailscaleProxy? = nil,
                            seconds: Double = PhoneMoveReach.dialSeconds) async -> PhoneMoveReach.Why? {
        guard let (host, port) = PhoneMoveReach.split(address), let endpointPort = NWEndpoint.Port(rawValue: port)
        else { return .refused }
        let queue = DispatchQueue(label: "infinitary.pinned-handshake")
        let held = Held()
        let tls = NWProtocolTLS.Options()
        let options = tls.securityProtocolOptions
        sec_protocol_options_set_min_tls_protocol_version(options, .TLSv13)
        if let phone, let local = sec_identity_create(phone.identity) {
            sec_protocol_options_set_local_identity(options, local)
        }
        sec_protocol_options_set_verify_block(options, { _, trust, complete in
            let chain = SecTrustCopyCertificateChain(sec_trust_copy_ref(trust).takeRetainedValue()) as? [SecCertificate]
            let matches = chain?.first.flatMap(PhoneIdentity.pin(of:)) == pin
            if !matches { held.sawOtherKey() }
            // Deliberately trusts the paired public key, not the self-signed envelope's name or dates.
            complete(matches)
        }, queue)
        let parameters = NWParameters(tls: tls, tcp: NWProtocolTCP.Options())
        if let proxy, let proxyPort = NWEndpoint.Port(rawValue: proxy.port) {
            let socks = ProxyConfiguration(socksv5Proxy: .hostPort(host: NWEndpoint.Host(proxy.host), port: proxyPort))
            socks.applyCredential(username: "tsnet", password: proxy.password)
            let context = NWParameters.PrivacyContext(description: "infinitary.pinned-handshake")
            context.proxyConfigurations = [socks]
            parameters.setPrivacyContext(context)
        }
        let connection = NWConnection(host: NWEndpoint.Host(host), port: endpointPort, using: parameters)
        @Sendable func settle(_ why: PhoneMoveReach.Why?) {
            guard let continuation = held.take() else { return }
            connection.cancel()
            continuation.resume(returning: why)
        }
        return await withTaskCancellationHandler {
            await withCheckedContinuation { (continuation: CheckedContinuation<PhoneMoveReach.Why?, Never>) in
                held.wait(continuation)
                connection.stateUpdateHandler = { state in
                    switch state {
                    case .ready: settle(nil)
                    // A key that is not the pinned one, or a handshake the computer refused or dropped. A route
                    // that is not there yet waits, which the limit below reads as no answer.
                    case .failed: settle(held.otherKey ? .otherKey : .refused)
                    case .waiting(let error):
                        if held.otherKey { settle(.otherKey) }
                        else if case .posix(let code) = error, code == .ECONNREFUSED { settle(.refused) }
                    case .cancelled: settle(.noAnswer)
                    default: break
                    }
                }
                connection.start(queue: queue)
                queue.asyncAfter(deadline: .now() + seconds) { settle(.noAnswer) }
            }
        } onCancel: { connection.cancel() }
    }

    /// The one answer a handshake settles on, and whether another key answered on the way.
    private final class Held: Sendable {
        private let state = Mutex<(otherKey: Bool, waiting: CheckedContinuation<PhoneMoveReach.Why?, Never>?)>((false, nil))
        var otherKey: Bool { state.withLock { $0.otherKey } }
        func sawOtherKey() { state.withLock { $0.otherKey = true } }
        func wait(_ continuation: CheckedContinuation<PhoneMoveReach.Why?, Never>) { state.withLock { $0.waiting = continuation } }
        func take() -> CheckedContinuation<PhoneMoveReach.Why?, Never>? {
            state.withLock { held in defer { held.waiting = nil }; return held.waiting }
        }
    }
}
