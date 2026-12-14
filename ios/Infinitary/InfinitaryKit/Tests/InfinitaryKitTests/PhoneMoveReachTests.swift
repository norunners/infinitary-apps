import Foundation
import Network
import os
import Security
import XCTest
@testable import InfinitaryKit
@testable import PhoneTestIdentity

/// Outside request #386: a Mac's window was left empty after a move its home could reach but that Mac could not. The
/// phone checks the computer the first mate moves to as every other device does, and while its computer is out of
/// reach it takes another address, kept only once that computer's own key answered there.
@MainActor final class PhoneMoveReachTests: XCTestCase {
    private var stops: [@Sendable () -> Void] = []
    override func tearDown() async throws { for stop in stops { stop() }; stops = [] }

    /// One dial's limit in these checks, so an address that never answers reads as no answer quickly.
    private let limit = 1.0

    /// The stub's port, its stop kept for tear-down.
    private func held(_ stub: ReachStub.Running) -> UInt16 { stops.append(stub.stop); return stub.port }

    private func dial(_ phone: PhoneIdentity) -> PhoneMoveReach.Dial {
        let limit = limit
        return { address, pin in await PinnedHandshake.dial(address, pin: pin, phone: phone, seconds: limit) }
    }

    /// The ask as the home sends it over `inf:view:ask` (`windowAskSchema`, `homeDialAskSchema`), read back from JSON.
    private func askFrame(id: String = "ask-1", device: String = "phone", channel: String = "inf:devices:reach",
                          addresses: [String], pin: String) throws -> Any? {
        let payload: [String: Any] = ["id": id, "deviceId": device, "channel": channel,
                                      "args": [["addresses": addresses, "pin": pin]]]
        let sent = try JSONSerialization.data(withJSONObject: ["t": "live", "channel": "inf:view:ask", "payload": payload])
        return (try JSONSerialization.jsonObject(with: sent) as? [String: Any])?["payload"]
    }

    /// The phone answers every address the home asked: the computer's own key reached, another computer's key, a port
    /// nothing listens on, and one that takes the connection but never answers, each with the computer's own why.
    func testAnswersEachAddressTheHomeAsked() async throws {
        let computer = try ScratchPhone.another()
        let pin = try XCTUnwrap(PhoneIdentity.pin(of: computer.certificate))
        let mine = held(try await ReachStub.handshake(computer.identity))
        let other = held(try await ReachStub.handshake(try ScratchPhone.another().identity))
        let silent = held(try await ReachStub.silent())
        let closed = try await ReachStub.closedPort()
        let addresses = ["127.0.0.1:\(mine)", "127.0.0.1:\(other)", "127.0.0.1:\(closed)", "127.0.0.1:\(silent)"]

        let ask = try XCTUnwrap(PhoneMoveReach.ask(try askFrame(addresses: addresses, pin: pin), deviceID: "phone"))
        let answer = await PhoneMoveReach.answer(ask, dial: dial(try ScratchPhone.identity()))

        XCTAssertEqual(answer.first as? String, "ask-1")
        let sent = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: answer)) as? [Any]
        let body = try XCTUnwrap(sent?.last as? [String: Any])
        XCTAssertEqual(body["ok"] as? Bool, true)
        let rows = try XCTUnwrap((body["result"] as? [String: Any])?["addresses"] as? [[String: String]])
        XCTAssertEqual(rows, [
            ["address": addresses[0]],
            ["address": addresses[1], "why": "other-key"],
            ["address": addresses[2], "why": "refused"],
            ["address": addresses[3], "why": "no-answer"],
        ])
    }

    /// Only the reach check meant for this phone is answered; any other ask, or one the home's schema refuses, is not.
    func testReadsOnlyItsOwnReachCheck() throws {
        let pin = String(repeating: "a", count: 43)
        XCTAssertNotNil(PhoneMoveReach.ask(try askFrame(addresses: ["192.168.1.30:47623"], pin: pin), deviceID: "phone"))
        XCTAssertNil(PhoneMoveReach.ask(try askFrame(device: "air", addresses: ["192.168.1.30:47623"], pin: pin), deviceID: "phone"))
        XCTAssertNil(PhoneMoveReach.ask(try askFrame(channel: "inf:settings:get", addresses: ["192.168.1.30:47623"], pin: pin), deviceID: "phone"))
        XCTAssertNil(PhoneMoveReach.ask(try askFrame(addresses: [], pin: pin), deviceID: "phone"))
        XCTAssertNil(PhoneMoveReach.ask(try askFrame(addresses: ["192.168.1.30"], pin: pin), deviceID: "phone"))
        XCTAssertNil(PhoneMoveReach.ask(try askFrame(addresses: ["192.168.1.30:47623"], pin: ""), deviceID: "phone"))
    }

    /// The review of this change: a tailnet address's wait for this app's Tailscale proxy counts against the dial's own
    /// 5 seconds, so a proxy that never starts leaves the address unanswered by then rather than past the home's wait.
    func testALateProxyCountsAgainstTheDialsLimit() async throws {
        let session = ReadOnlySession(mac: JoinedMac(addresses: ["100.64.0.99:47623"], pin: String(repeating: "0", count: 43),
                                                     deviceID: "phone", name: "Test Mac"),
                                      phone: try ScratchPhone.identity())
        session.tailscaleEnabledProvider = { true }
        session.tailscaleProxyProvider = { try? await Task.sleep(for: .seconds(30)); return nil }
        let started = ContinuousClock.now
        let why = await session.moveReachDial("100.64.0.99:47623", String(repeating: "0", count: 43))
        XCTAssertNotNil(why)
        XCTAssertLessThan(started.duration(to: .now), .seconds(PhoneMoveReach.dialSeconds + 2))
    }

    /// Try it with the real pinned dial: another computer's key at the typed address keeps nothing, and the computer's
    /// own key there is kept first, ahead of every address kept before.
    func testTryItKeepsOnlyAnAddressWhereTheComputersKeyAnswered() async throws {
        let computer = try ScratchPhone.another()
        let pin = try XCTUnwrap(PhoneIdentity.pin(of: computer.certificate))
        let mine = held(try await ReachStub.handshake(computer.identity))
        let other = held(try await ReachStub.handshake(try ScratchPhone.another().identity))
        let paired = JoinedMac(addresses: ["192.168.1.20:47623", "100.64.0.9:47623"], pin: pin, deviceID: "phone", name: "Mac mini")
        let phone = try ScratchPhone.identity()

        let (refused, notKept) = await PhoneMoveReach.tryAddress(" 127.0.0.1:\(other) ", mac: paired, dial: dial(phone))
        XCTAssertEqual(refused, .otherKey("127.0.0.1:\(other)"))
        XCTAssertNil(notKept)

        let (reached, kept) = await PhoneMoveReach.tryAddress("127.0.0.1:\(mine)", mac: paired, dial: dial(phone))
        XCTAssertEqual(reached, .reached("127.0.0.1:\(mine)"))
        XCTAssertEqual(kept?.addresses, ["127.0.0.1:\(mine)", "192.168.1.20:47623", "100.64.0.9:47623"])
        XCTAssertEqual(kept?.pin, pin)
    }

    /// Formal verification, a bounded check of Try it on the real code: the phone keeps an address only after it
    /// answered with the computer's pinned key. Every dial outcome × every typed text below × every kept list below:
    /// a record comes back only when the dial, made once with the kept pin at the address typed, found that key; it
    /// then holds that address first, every address kept before in its order, at most 25, and the same key.
    func testKeepsAnAddressOnlyWhereThePinnedKeyAnswered() async {
        let texts: [(typed: String, dials: String?)] = [
            ("192.168.1.30", "192.168.1.30:47623"), (" mac-mini.local:5000 ", "mac-mini.local:5000"),
            ("fd7a:115c:a1e0::9", "[fd7a:115c:a1e0::9]:47623"), ("100.64.0.9:47623", "100.64.0.9:47623"),
            ("", nil), ("http://192.168.1.30", nil), ("mac mini", nil), ("mac_mini.local", nil),
        ]
        let many = (1...25).map { "192.168.2.\($0):47623" }
        let lists: [[String]] = [
            ["192.168.1.20:47623"], ["192.168.1.20:47623", "100.64.0.9:47623"], ["100.64.0.9:47623", "192.168.1.20:47623"],
            many, Array(many.prefix(24)) + ["100.64.0.9:47623"],
        ]
        let outcomes: [PhoneMoveReach.Why?] = [nil] + PhoneMoveReach.Why.allCases
        let pin = "phone-move-reach-pin"
        var cases = 0
        for text in texts { for list in lists { for found in outcomes {
            cases += 1
            let paired = JoinedMac(addresses: list, pin: pin, deviceID: "phone", name: "Mac mini")
            let dialed = OSAllocatedUnfairLock<[[String]]>(initialState: [])
            let (outcome, kept) = await PhoneMoveReach.tryAddress(text.typed, mac: paired) { address, with in
                dialed.withLock { $0.append([address, with]) }
                return found
            }
            let label = "\(text.typed) \(list.count) \(String(describing: found))"
            guard let at = text.dials else {
                XCTAssertEqual(outcome, .notAnAddress, label); XCTAssertNil(kept, label)
                XCTAssertEqual(dialed.withLock { $0 }, [], label)
                continue
            }
            XCTAssertEqual(dialed.withLock { $0 }, [[at, pin]], label)
            guard found == nil else {
                XCTAssertNil(kept, label)
                XCTAssertEqual(outcome, found == .otherKey ? .otherKey(at) : .noAnswer(at), label)
                continue
            }
            XCTAssertEqual(outcome, .reached(at), label)
            guard let kept else { XCTFail(label); continue }
            XCTAssertEqual(kept.addresses.first, at, label)
            XCTAssertEqual(kept.pin, pin, label); XCTAssertEqual(kept.deviceID, "phone", label)
            XCTAssertEqual(Set(kept.addresses).count, kept.addresses.count, label)
            let before = list.filter { $0 != at }
            XCTAssertEqual(kept.addresses.count, min(25, before.count + 1), label)
            XCTAssertEqual(Array(kept.addresses.dropFirst()), Array(before.prefix(24)), label)
        } } }
        XCTAssertEqual(cases, 8 * 5 * 4)
    }

    /// The typed text becomes a dial address as the computer's own Try it reads it (`typedDialAddress`).
    func testReadsTheTypedAddressAsTheComputerDoes() {
        XCTAssertEqual(PhoneMoveReach.typed("192.168.1.30"), "192.168.1.30:47623")
        XCTAssertEqual(PhoneMoveReach.typed(" mac-mini.local "), "mac-mini.local:47623")
        XCTAssertEqual(PhoneMoveReach.typed("192.168.1.30:5000"), "192.168.1.30:5000")
        XCTAssertEqual(PhoneMoveReach.typed("fd7a:115c:a1e0::9"), "[fd7a:115c:a1e0::9]:47623")
        XCTAssertEqual(PhoneMoveReach.typed("[fd7a:115c:a1e0::9]:5000"), "[fd7a:115c:a1e0::9]:5000")
        XCTAssertNil(PhoneMoveReach.typed(""))
        XCTAssertNil(PhoneMoveReach.typed("http://192.168.1.30"))
        XCTAssertNil(PhoneMoveReach.typed("mac_mini.local:5000"))
        XCTAssertNil(PhoneMoveReach.typed("mac mini"))
    }
}

/// Computers for the pinned dial: a TLS 1.3 listener that ends each connection once its handshake is done, as the
/// computer's reach listener does (`ReachListener`), one that takes a connection and never answers, and a port where
/// nothing listens.
private enum ReachStub {
    struct Running { let port: UInt16; let stop: @Sendable () -> Void }

    static func handshake(_ identity: SecIdentity) async throws -> Running {
        let tls = NWProtocolTLS.Options()
        sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv13)
        if let own = sec_identity_create(identity) { sec_protocol_options_set_local_identity(tls.securityProtocolOptions, own) }
        let listener = try NWListener(using: NWParameters(tls: tls, tcp: NWProtocolTCP.Options()), on: .any)
        let queue = DispatchQueue(label: "infinitary.test.reach")
        listener.newConnectionHandler = { connection in
            connection.stateUpdateHandler = { state in if case .ready = state { connection.cancel() } }
            connection.start(queue: queue)
        }
        return Running(port: try await started(listener, queue), stop: { listener.cancel() })
    }

    static func silent() async throws -> Running {
        let listener = try NWListener(using: .tcp, on: .any)
        let queue = DispatchQueue(label: "infinitary.test.silent")
        let held = OSAllocatedUnfairLock<[NWConnection]>(initialState: [])
        listener.newConnectionHandler = { connection in
            held.withLock { $0.append(connection) }
            connection.start(queue: queue)
        }
        return Running(port: try await started(listener, queue), stop: {
            listener.cancel(); for connection in held.withLock({ $0 }) { connection.cancel() }
        })
    }

    /// A port a listener held and let go, so nothing answers there.
    static func closedPort() async throws -> UInt16 {
        let listener = try NWListener(using: .tcp, on: .any)
        // A listener with no connection handler fails to start.
        listener.newConnectionHandler = { $0.cancel() }
        let port = try await started(listener, DispatchQueue(label: "infinitary.test.closed"))
        listener.cancel()
        return port
    }

    private static func started(_ listener: NWListener, _ queue: DispatchQueue) async throws -> UInt16 {
        try await withCheckedThrowingContinuation { continuation in
            let resumed = OSAllocatedUnfairLock(initialState: false)
            listener.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if resumed.withLock({ let was = $0; $0 = true; return !was }), let port = listener.port?.rawValue {
                        continuation.resume(returning: port)
                    }
                case .failed(let error):
                    if resumed.withLock({ let was = $0; $0 = true; return !was }) { continuation.resume(throwing: error) }
                default: break
                }
            }
            listener.start(queue: queue)
        }
    }
}
