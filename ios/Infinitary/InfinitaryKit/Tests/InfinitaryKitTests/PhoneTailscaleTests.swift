import CryptoKit
import Foundation
import Network
import os
import Security
import XCTest
@testable import InfinitaryKit
@testable import PhoneTestIdentity

/// INF-9620 part 2: unit tests and bounded formal verification checks for embedded Tailscale routing, store,
/// lifecycle serialization, one-POST join fallback, and PinnedTransport over a SOCKS5 loopback proxy.
final class PhoneTailscaleTests: XCTestCase {
    private func makeDefaults() -> UserDefaults {
        let suite = "com.getinfinitary.tests.tailscale.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        addTeardownBlock { UserDefaults(suiteName: suite)?.removePersistentDomain(forName: suite) }
        return defaults
    }

    @MainActor
    private func waitUntil(timeout: Duration = .seconds(5), _ condition: () async -> Bool) async -> Bool {
        let deadline = ContinuousClock.now + timeout
        while ContinuousClock.now < deadline {
            if await condition() { return true }
            try? await Task.sleep(for: .milliseconds(10))
        }
        return await condition()
    }

    func testStoreDefaultsOffAndPersistsToggle() {
        let defaults = makeDefaults()
        XCTAssertFalse(PhoneTailscaleStore.enabled(in: defaults), "Tailscale in this app must be off by default")
        PhoneTailscaleStore.saveEnabled(true, in: defaults)
        XCTAssertTrue(PhoneTailscaleStore.enabled(in: defaults))
        PhoneTailscaleStore.saveEnabled(false, in: defaults)
        XCTAssertFalse(PhoneTailscaleStore.enabled(in: defaults))
    }

    func testStateDirIsExcludedFromBackups() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("inf-ts-state-\(UUID().uuidString)", isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        let dir = try PhoneTailscaleStore.stateDirURL(base: root)
        XCTAssertEqual(dir.lastPathComponent, "InfinitaryTailscale")
        let values = try dir.resourceValues(forKeys: [.isExcludedFromBackupKey])
        XCTAssertEqual(values.isExcludedFromBackup, true)
    }

    func testDeviceHostnameFormat() {
        XCTAssertEqual(PhoneTailscaleStore.deviceHostname(from: "Kun's iPhone 17 Pro"), "infinitary-kun-s-iphone-17-pro")
        XCTAssertEqual(PhoneTailscaleStore.deviceHostname(from: "   !!!  "), "infinitary-iphone")
        let longName = String(repeating: "a", count: 80)
        let host = PhoneTailscaleStore.deviceHostname(from: longName)
        XCTAssertLessThanOrEqual(host.count, 63)
        XCTAssertTrue(host.hasPrefix("infinitary-"))
    }

    /// Formal verification (bounded check, Rule 1 — short-lead race):
    /// Direct attempts start at once (at least one at 0 s; non-private direct after `privateLead`), Tailscale
    /// attempts start 1.5 s later in the same round, and `attemptSchedule` is stateless (reads no record of the
    /// last reached route, so every reconnect starts direct-first). Checked exhaustively over every subset of
    /// 4 explicitly classified addresses (2 non-Tailscale, 2 Tailscale) x tailscaleEnabled false/true against
    /// `PhoneTailscaleRoutePolicy.attemptSchedule`, the exact schedule `ReadOnlySession.dial` executes.
    func testBoundedRoutePrecedenceDirectFirst() {
        let pool: [(address: String, expectTailscale: Bool)] = [
            ("192.168.1.10:8443", false),
            ("mac-mini.local:8443", false),
            ("100.99.161.42:8443", true),
            ("infinitary-mac.tail1234.ts.net:8443", true),
        ]
        let privateLead: Duration = .milliseconds(500)
        var checked = 0
        for mask in 0..<(1 << pool.count) {
            let entries = pool.enumerated().compactMap { (idx, entry) in (mask & (1 << idx)) != 0 ? entry : nil }
            let subset = entries.map(\.address)
            let expectedTs = Set(entries.filter(\.expectTailscale).map(\.address))
            for enabled in [false, true] {
                checked += 1
                let sched = PhoneTailscaleRoutePolicy.attemptSchedule(
                    addresses: subset, tailscaleEnabled: enabled, privateLead: privateLead
                )
                if subset.isEmpty {
                    XCTAssertTrue(sched.isEmpty)
                    continue
                }
                let direct = sched.filter { !$0.overTailscale }
                let tailscale = sched.filter(\.overTailscale)
                XCTAssertEqual(Set(direct.map(\.address)), Set(subset))
                XCTAssertTrue(direct.contains(where: { $0.delay == .zero }), "At least one direct attempt must start at 0 s")
                for d in direct {
                    XCTAssertLessThan(d.delay, .milliseconds(1500), "Every direct attempt must start before the 1.5 s Tailscale lead")
                }
                if enabled && !expectedTs.isEmpty {
                    XCTAssertEqual(Set(tailscale.map(\.address)), expectedTs)
                    for t in tailscale {
                        XCTAssertEqual(t.delay, .milliseconds(1500), "Tailscale attempts must start 1.5 s after direct attempts")
                    }
                } else {
                    XCTAssertTrue(tailscale.isEmpty)
                }
            }
        }
        XCTAssertEqual(checked, 32)
    }

    /// Verifies lifecycle serialization when backgrounding and foregrounding rapidly, recovery when the device
    /// becomes stopped mid-session, and restarting on sign-in-again.
    @MainActor func testControllerLifecycleStopStartSerializationAndSignInAgain() async throws {
        let defaults = makeDefaults()
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("inf-ts-ctrl-\(UUID().uuidString)", isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        let proxy = PhoneTailscaleProxy(host: "127.0.0.1", port: 51234, password: "pw")
        let standIn = PhoneTailscaleStandIn(
            state: .running(ip: "100.64.0.42", dnsName: "infinitary-iphone.tail.ts.net", keyExpiry: nil),
            proxy: proxy,
            stopDelay: .milliseconds(40)
        )
        let controller = PhoneTailscaleController(backend: standIn, hostname: "infinitary-iphone", defaults: defaults,
                                                  stateDirProvider: { try PhoneTailscaleStore.stateDirURL(base: root) })

        XCTAssertFalse(controller.enabled)
        let nilProxy = await controller.activeProxy()
        XCTAssertNil(nilProxy)

        controller.setEnabled(true)
        let started = await waitUntil { await standIn.callLog == ["start"] && controller.state.isRunning }
        XCTAssertTrue(started)
        let active = await controller.activeProxy()
        XCTAssertEqual(active, proxy)

        // Rapid background-then-foreground must finish stop before the next start so the device is not left closed.
        controller.deactivateForBackground()
        controller.activate()
        let restarted = await waitUntil {
            let log = await standIn.callLog
            let open = await standIn.isOpen
            return log == ["start", "stop", "start"] && open && controller.state.isRunning
        }
        XCTAssertTrue(restarted, "Stop must complete before the next start and leave the device open and running")

        // If the device becomes stopped while the session is active, refreshStatus must restart it.
        await standIn.forceClose()
        await controller.refreshStatus()
        await controller.refreshStatus()
        let recoveredLog = await standIn.callLog
        let recoveredOpen = await standIn.isOpen
        XCTAssertEqual(recoveredLog, ["start", "stop", "start", "start"])
        XCTAssertTrue(recoveredOpen)
        XCTAssertTrue(controller.state.isRunning)

        // Sign in again restarts the device to obtain a fresh AuthURL.
        await standIn.setState(.needsLogin(url: "https://login.tailscale.com/a/reauth"))
        controller.signInAgain()
        let reauthReady = await waitUntil {
            let log = await standIn.callLog
            return log == ["start", "stop", "start", "start", "stop", "start"]
                && controller.state == .needsLogin(url: "https://login.tailscale.com/a/reauth")
        }
        XCTAssertTrue(reauthReady)
    }

    /// Verifies `ReadOnlySession.dial` queries `tailscaleProxyProvider` when the Tailscale step starts (after
    /// `tailscaleLead`), not before the direct step, so a Tailscale device that finishes starting during the
    /// direct step still dials in the first round.
    @MainActor func testDialQueriesProxyWhenTailscaleStepStarts() async throws {
        let (socksPort, receivedHost) = try await LocalSocks5Stub.start(expectedPassword: "late-ready-pass")
        let phone = try ScratchPhone.identity()
        let mac = JoinedMac(
            addresses: ["127.0.0.1:1", "100.64.0.99:8443"],
            pin: String(repeating: "0", count: 64),
            deviceID: "phone-test",
            name: "Test Mac"
        )
        let session = ReadOnlySession(mac: mac, phone: phone)
        let startedAt = ContinuousClock.now
        var proxyQueriedAfter: Duration?
        let readyProxy = PhoneTailscaleProxy(host: "127.0.0.1", port: socksPort, password: "late-ready-pass")
        session.tailscaleEnabledProvider = { true }
        session.tailscaleProxyProvider = {
            let elapsed = ContinuousClock.now - startedAt
            proxyQueriedAfter = elapsed
            // Unavailable at t=0 (simulating activate() just started the device); ready once direct step is underway.
            if elapsed < .milliseconds(250) { return nil }
            return readyProxy
        }

        _ = await session.dial(mac.addresses, generation: 0)
        let host = await receivedHost()
        XCTAssertEqual(host, "100.64.0.99:8443", "dial() must query tailscaleProxyProvider when the Tailscale step starts, not at t=0")
        let waited = try XCTUnwrap(proxyQueriedAfter)
        XCTAssertGreaterThanOrEqual(waited, .milliseconds(1400), "dial() must honor the 1.5 s short lead before starting Tailscale")
    }

    /// Exercises `PinnedTransport` through a real in-process SOCKS5 loopback proxy with `tsnet` credentials:
    /// verifies the SOCKS5 proxy receives the authenticated CONNECT request for the Tailscale address.
    @MainActor func testPinnedTransportRoutesThroughSocks5Proxy() async throws {
        let (port, receivedHost) = try await LocalSocks5Stub.start(expectedPassword: "test-socks-password")
        let phone = try ScratchPhone.identity()
        let proxy = PhoneTailscaleProxy(host: "127.0.0.1", port: port, password: "test-socks-password")
        let transport = PinnedTransport(pin: String(repeating: "0", count: 64), phone: phone, purpose: .pairing, proxy: proxy)
        defer { transport.close() }

        let answered = await transport.answers(at: ["100.64.0.99:8443"])
        XCTAssertFalse(answered, "Stub closes after recording CONNECT so 426 is not returned")
        XCTAssertFalse(transport.preflightAnswered)
        let host = await receivedHost()
        XCTAssertEqual(host, "100.64.0.99:8443", "PinnedTransport must dial the Tailscale target through the authenticated SOCKS5 proxy")
    }

    /// Verifies `PinnedTransport.preflightAnswered` is false when no route answers and true once a pinned route
    /// answers `426` on `GET /connection` even when the subsequent one-use `POST /pair` fails.
    @MainActor func testPinnedTransportPreflightAnsweredMatchesServerResponse() async throws {
        let phone = try ScratchPhone.identity()
        let serverIdentity = try ScratchPhone.identity()
        let serverPin = try XCTUnwrap(PhoneIdentity.pin(of: serverIdentity.certificate))

        // 1. No route answers -> preflightAnswered stays false.
        let unreachableLink = try JoinLink(
            "infinitary://join?as=mac&at=127.0.0.1:1&key=\(serverPin)&code=\(String(repeating: "c", count: 43))"
        )
        let unreachableTransport = PinnedTransport(pin: serverPin, phone: phone, purpose: .pairing)
        defer { unreachableTransport.close() }
        do {
            _ = try await unreachableTransport.pair(unreachableLink, name: "iPhone")
            XCTFail("Expected pair to fail on closed port")
        } catch {
            XCTAssertFalse(unreachableTransport.preflightAnswered, "preflightAnswered must remain false when no route answered")
        }

        // 2. Pinned TLS 1.3 server answers 426 to GET /connection, then drops POST /pair -> preflightAnswered is true.
        let stub = try await LocalPinnedPreflightStub.start(identity: serverIdentity.identity)
        defer { stub.stop() }
        let answeredLink = try JoinLink(
            "infinitary://join?as=mac&at=127.0.0.1:\(stub.port)&key=\(serverPin)&code=\(String(repeating: "c", count: 43))"
        )
        let answeredTransport = PinnedTransport(pin: serverPin, phone: phone, purpose: .pairing)
        defer { answeredTransport.close() }
        do {
            _ = try await answeredTransport.pair(answeredLink, name: "iPhone")
            XCTFail("Expected pair to fail when POST /pair drops")
        } catch {
            XCTAssertTrue(answeredTransport.preflightAnswered, "preflightAnswered must be true once a pinned route answered 426")
        }
    }

    /// Verifies the one-POST join rule across direct and Tailscale transports:
    /// - If direct failed before preflight answered and Tailscale is running, fall back to Tailscale.
    /// - If direct already answered preflight, NEVER retry the invitation POST over Tailscale.
    /// - If direct failed before preflight answered and Tailscale is off, signal `.needsTailscaleEnabled`.
    func testJoinFallbackRespectsOnePostRule() async throws {
        let pin = String(repeating: "a", count: 43)
        let link = try JoinLink(
            "infinitary://join?as=mac&at=192.168.1.20:8443&also=100.64.0.99:8443&key=\(pin)&code=\(String(repeating: "c", count: 43))"
        )
        let expectedMac = JoinedMac(addresses: link.routes, pin: pin, deviceID: "dev-1", name: "Test Mac")
        let proxy = PhoneTailscaleProxy(host: "127.0.0.1", port: 51234, password: "pw")

        // Case 1: preflight did not answer + Tailscale running -> falls back to Tailscale.
        var tsCalls = 0
        let fallback = try await PhoneTailscaleJoin.pair(
            link,
            direct: { throw PhoneError.unavailable },
            directPreflightAnswered: { false },
            tailscaleEnabled: { true },
            tailscaleProxy: { proxy },
            tailscalePair: { routes, usedProxy in
                tsCalls += 1
                XCTAssertEqual(routes, ["100.64.0.99:8443"])
                XCTAssertEqual(usedProxy, proxy)
                return expectedMac
            }
        )
        XCTAssertEqual(fallback, .joined(expectedMac))
        XCTAssertEqual(tsCalls, 1)

        // Case 2: preflight already answered -> MUST NOT retry invitation POST over Tailscale.
        var forbiddenTsCalls = 0
        do {
            _ = try await PhoneTailscaleJoin.pair(
                link,
                direct: { throw PhoneError.unavailable },
                directPreflightAnswered: { true },
                tailscaleEnabled: { true },
                tailscaleProxy: { proxy },
                tailscalePair: { _, _ in
                    forbiddenTsCalls += 1
                    return expectedMac
                }
            )
            XCTFail("Expected PhoneError.unavailable when direct preflight already answered")
        } catch PhoneError.unavailable {
            XCTAssertEqual(forbiddenTsCalls, 0, "One-use invitation POST must never retry over Tailscale after direct preflight answered")
        }

        // Case 3: preflight did not answer + Tailscale off -> offers turning on Tailscale.
        let needsEnable = try await PhoneTailscaleJoin.pair(
            link,
            direct: { throw PhoneError.unavailable },
            directPreflightAnswered: { false },
            tailscaleEnabled: { false },
            tailscaleProxy: { nil },
            tailscalePair: { _, _ in expectedMac }
        )
        XCTAssertEqual(needsEnable, .needsTailscaleEnabled)
    }

    /// Verifies `PhoneTailscaleController.activeProxy(waitUpTo:)` returns `nil` immediately when `waitUpTo` is zero
    /// while the device is still `.starting`, and waits to return the proxy once the device transitions to `.running`
    /// within the wait limit.
    @MainActor func testActiveProxyWaitsWhileStartingAndReturnsNilWithoutWait() async throws {
        let defaults = makeDefaults()
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("inf-ts-wait-\(UUID().uuidString)", isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        let proxy = PhoneTailscaleProxy(host: "127.0.0.1", port: 52345, password: "wait-pw")
        let standIn = PhoneTailscaleStandIn(state: .starting, proxy: proxy)
        let controller = PhoneTailscaleController(backend: standIn, hostname: "infinitary-iphone", defaults: defaults,
                                                  stateDirProvider: { try PhoneTailscaleStore.stateDirURL(base: root) })
        controller.setEnabled(true)
        let opened = await waitUntil { await standIn.isOpen }
        XCTAssertTrue(opened)

        // With no wait, `.starting` immediately returns nil.
        let immediate = await controller.activeProxy(waitUpTo: .zero)
        XCTAssertNil(immediate)

        // Transition to `.running` 150 ms into activeProxy(waitUpTo: .seconds(2)) -> returns proxy.
        Task {
            try? await Task.sleep(for: .milliseconds(150))
            await standIn.setState(.running(ip: "100.64.0.42", dnsName: "infinitary-iphone.tail.ts.net", keyExpiry: nil))
        }
        let waited = await controller.activeProxy(waitUpTo: .seconds(2))
        XCTAssertEqual(waited, proxy, "activeProxy(waitUpTo:) must wait for a starting device to reach .running")
    }

    /// Exercises `ReadOnlySession.dial` against a real local TLS 1.3 pinned WebSocket stub alongside a Tailscale
    /// address: when the direct route opens within the 1.5 s lead, `dial()` keeps it and cancels the Tailscale step
    /// before `tailscaleProxyProvider` is ever queried.
    @MainActor func testDialKeepsDirectWinWithinLeadWithoutQueryingProxy() async throws {
        let phone = try ScratchPhone.identity()
        let serverIdentity = try ScratchPhone.identity()
        let serverPin = try XCTUnwrap(PhoneIdentity.pin(of: serverIdentity.certificate))
        let wsStub = try await LocalPinnedWebSocketStub.start(identity: serverIdentity.identity)
        defer { wsStub.stop() }
        let port = wsStub.port

        let mac = JoinedMac(
            addresses: ["127.0.0.1:\(port)", "100.64.0.99:8443"],
            pin: serverPin,
            deviceID: "phone-test",
            name: "Test Mac"
        )
        let session = ReadOnlySession(mac: mac, phone: phone)
        var proxyQueried = false
        session.tailscaleEnabledProvider = { true }
        session.tailscaleProxyProvider = {
            proxyQueried = true
            return PhoneTailscaleProxy(host: "127.0.0.1", port: 1, password: "unused")
        }

        let rawDialed = await session.dial(mac.addresses, generation: 0)
        let dialed = try XCTUnwrap(rawDialed)
        defer { dialed.transport?.close() }
        XCTAssertEqual(dialed.address, "127.0.0.1:\(port)")
        XCTAssertFalse(dialed.overTailscale, "Direct address opening within the 1.5 s lead must win")
        XCTAssertFalse(proxyQueried, "Winning direct attempt must cancel the Tailscale step before the proxy is queried")
    }

    /// Exercises Rule 1's "rest closed" clause in `ReadOnlySession.dial`: when two routes race and both open,
    /// the losing route's transport is closed by `dial()` rather than left open.
    @MainActor func testDialClosesLosingOpenedTransport() async throws {
        let phone = try ScratchPhone.identity()
        let serverIdentity = try ScratchPhone.identity()
        let serverPin = try XCTUnwrap(PhoneIdentity.pin(of: serverIdentity.certificate))
        let stubA = try await LocalPinnedWebSocketStub.start(identity: serverIdentity.identity)
        defer { stubA.stop() }
        let stubB = try await LocalPinnedWebSocketStub.start(identity: serverIdentity.identity)
        defer { stubB.stop() }

        let mac = JoinedMac(
            addresses: ["127.0.0.1:\(stubA.port)", "127.0.0.1:\(stubB.port)"],
            pin: serverPin,
            deviceID: "phone-test",
            name: "Test Mac"
        )
        let session = ReadOnlySession(mac: mac, phone: phone)
        let rawDialed = await session.dial(mac.addresses, generation: 0)
        let dialed = try XCTUnwrap(rawDialed)
        defer { dialed.transport?.close() }
        let loser = dialed.address == "127.0.0.1:\(stubA.port)" ? stubB : stubA
        let loserClosed = await waitUntil(timeout: .seconds(3)) { loser.openConnections() == 0 }
        XCTAssertTrue(loserClosed, "dial() must close every losing transport it does not keep")
    }

    /// Verifies that a mismatched SPKI pin is rejected over the authenticated SOCKS5 proxy before any HTTP request
    /// or invitation POST reaches the server, and that a matching pin answers 426 over the same proxy (the exact
    /// check `PhoneModel.lookAtOthers()` uses for Stay on my choice).
    @MainActor func testPinnedTransportPinCheckAndAnswersOverSocks5Proxy() async throws {
        let phone = try ScratchPhone.identity()
        let serverIdentity = try ScratchPhone.identity()
        let serverPin = try XCTUnwrap(PhoneIdentity.pin(of: serverIdentity.certificate))
        let wrongPin = String(repeating: serverPin.hasPrefix("a") ? "b" : "a", count: 43)

        let stub = try await LocalPinnedPreflightStub.start(identity: serverIdentity.identity)
        defer { stub.stop() }
        let proxyServer = try await LocalForwardingSocks5Proxy.start(expectedPassword: "pin-check-pw")
        defer { proxyServer.stop() }
        let proxy = PhoneTailscaleProxy(host: "127.0.0.1", port: proxyServer.port, password: "pin-check-pw")

        // 1. Mismatched pin over SOCKS5 -> rejected with wrongMac before any HTTP request reaches the server.
        let wrongLink = try JoinLink(
            "infinitary://join?as=mac&at=100.64.0.99:\(stub.port)&key=\(wrongPin)&code=\(String(repeating: "c", count: 43))"
        )
        let wrongTransport = PinnedTransport(pin: wrongPin, phone: phone, purpose: .pairing, proxy: proxy)
        defer { wrongTransport.close() }
        do {
            _ = try await wrongTransport.pair(wrongLink, name: "iPhone")
            XCTFail("Expected PhoneError.wrongMac for mismatched pin over SOCKS5")
        } catch PhoneError.wrongMac {
            XCTAssertFalse(wrongTransport.preflightAnswered)
            XCTAssertEqual(stub.receivedRequests(), 0, "Mismatched pin must be rejected during TLS before any HTTP request is sent")
        }

        // 2. Matching pin over SOCKS5 -> answers(at:) returns true (Stay on my choice lookAtOthers path).
        let rightTransport = PinnedTransport(pin: serverPin, phone: phone, purpose: .pairing, proxy: proxy)
        defer { rightTransport.close() }
        let answered = await rightTransport.answers(at: ["100.64.0.99:\(stub.port)"])
        XCTAssertTrue(answered, "Matching pinned server must answer 426 over the authenticated SOCKS5 proxy")
        XCTAssertGreaterThan(stub.receivedRequests(), 0)
    }
}

/// Minimal in-process TLS 1.3 WebSocket server that completes RFC 6455 handshake on `GET /connection` and tracks
/// currently open client connections.
private enum LocalPinnedWebSocketStub {
    struct Handle: Sendable {
        let port: UInt16
        let openConnections: @Sendable () -> Int
        let stop: @Sendable () -> Void
    }

    static func start(identity: SecIdentity) async throws -> Handle {
        let tls = NWProtocolTLS.Options()
        sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv13)
        if let secId = sec_identity_create(identity) {
            sec_protocol_options_set_local_identity(tls.securityProtocolOptions, secId)
        }
        let params = NWParameters(tls: tls, tcp: NWProtocolTCP.Options())
        let listener = try NWListener(using: params, on: .any)
        let queue = DispatchQueue(label: "infinitary.test.ws")
        let openCount = OSAllocatedUnfairLock(initialState: 0)
        let port: UInt16 = try await withCheckedThrowingContinuation { cont in
            let resumed = OSAllocatedUnfairLock(initialState: false)
            listener.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if resumed.withLock({ let was = $0; $0 = true; return !was }), let p = listener.port?.rawValue {
                        cont.resume(returning: p)
                    }
                case .failed(let error):
                    if resumed.withLock({ let was = $0; $0 = true; return !was }) {
                        cont.resume(throwing: error)
                    }
                default: break
                }
            }
            listener.newConnectionHandler = { conn in
                let trackedClosed = OSAllocatedUnfairLock(initialState: false)
                let markClosed: @Sendable () -> Void = {
                    if trackedClosed.withLock({ let was = $0; $0 = true; return !was }) {
                        openCount.withLock { $0 -= 1 }
                    }
                }
                openCount.withLock { $0 += 1 }
                conn.stateUpdateHandler = { state in
                    if case .failed = state { markClosed() }
                    if case .cancelled = state { markClosed() }
                }
                conn.start(queue: queue)
                conn.receive(minimumIncompleteLength: 1, maximumLength: 8192) { data, _, isComplete, error in
                    guard let data, !data.isEmpty, error == nil else {
                        markClosed(); conn.cancel(); return
                    }
                    let req = String(data: data, encoding: .utf8) ?? ""
                    let keyLine = req.split(separator: "\r\n").first { $0.lowercased().hasPrefix("sec-websocket-key:") }
                    let key = keyLine?.split(separator: ":", maxSplits: 1).last?.trimmingCharacters(in: .whitespaces) ?? ""
                    let digest = Insecure.SHA1.hash(data: Data((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8))
                    let accept = Data(digest).base64EncodedString()
                    let reply = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: \(accept)\r\n\r\n"
                    let finish: @Sendable () -> Void = {
                        conn.send(content: Data(reply.utf8), completion: .contentProcessed { sendErr in
                            if sendErr != nil { markClosed(); conn.cancel(); return }
                            drainUntilClose(conn, markClosed: markClosed)
                        })
                    }
                    if isComplete {
                        markClosed(); conn.cancel()
                    } else {
                        finish()
                    }
                }
            }
            listener.start(queue: queue)
        }
        return Handle(port: port, openConnections: { openCount.withLock { $0 } }, stop: { listener.cancel() })
    }

    private static func drainUntilClose(_ conn: NWConnection, markClosed: @escaping @Sendable () -> Void) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 1024) { _, _, done, err in
            if done || err != nil {
                markClosed()
                conn.cancel()
            } else {
                drainUntilClose(conn, markClosed: markClosed)
            }
        }
    }
}

/// Minimal authenticated RFC 1928/1929 SOCKS5 proxy forwarding any target port to 127.0.0.1:<port> for unit tests.
private enum LocalForwardingSocks5Proxy {
    struct Handle: Sendable {
        let port: UInt16
        let stop: @Sendable () -> Void
    }

    static func start(expectedPassword: String) async throws -> Handle {
        let listener = try NWListener(using: .tcp, on: .any)
        let queue = DispatchQueue(label: "infinitary.test.socks5.fwd")
        let port: UInt16 = try await withCheckedThrowingContinuation { cont in
            let resumed = OSAllocatedUnfairLock(initialState: false)
            listener.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if resumed.withLock({ let was = $0; $0 = true; return !was }), let p = listener.port?.rawValue {
                        cont.resume(returning: p)
                    }
                case .failed(let error):
                    if resumed.withLock({ let was = $0; $0 = true; return !was }) {
                        cont.resume(throwing: error)
                    }
                default: break
                }
            }
            listener.newConnectionHandler = { client in
                client.start(queue: queue)
                handle(client, expectedPassword: expectedPassword, queue: queue)
            }
            listener.start(queue: queue)
        }
        return Handle(port: port, stop: { listener.cancel() })
    }

    private static func handle(_ client: NWConnection, expectedPassword: String, queue: DispatchQueue) {
        client.receive(minimumIncompleteLength: 2, maximumLength: 256) { data, _, _, _ in
            guard let data, data.count >= 2, data[0] == 0x05 else { client.cancel(); return }
            client.send(content: Data([0x05, 0x02]), completion: .contentProcessed { _ in
                client.receive(minimumIncompleteLength: 4, maximumLength: 512) { auth, _, _, _ in
                    guard let auth, auth.count >= 4, auth[0] == 0x01 else { client.cancel(); return }
                    let ulen = Int(auth[1])
                    guard auth.count >= 3 + ulen else { client.cancel(); return }
                    let user = String(data: auth.subdata(in: 2..<(2 + ulen)), encoding: .utf8)
                    let plen = Int(auth[2 + ulen])
                    guard auth.count >= 3 + ulen + plen else { client.cancel(); return }
                    let pass = String(data: auth.subdata(in: (3 + ulen)..<(3 + ulen + plen)), encoding: .utf8)
                    guard user == "tsnet", pass == expectedPassword else {
                        client.send(content: Data([0x01, 0x01]), completion: .contentProcessed { _ in client.cancel() })
                        return
                    }
                    client.send(content: Data([0x01, 0x00]), completion: .contentProcessed { _ in
                        client.receive(minimumIncompleteLength: 10, maximumLength: 512) { req, _, _, _ in
                            guard let req, req.count >= 10, req[0] == 0x05, req[1] == 0x01, req[3] == 0x01 else {
                                client.cancel(); return
                            }
                            let targetPort = (UInt16(req[8]) << 8) | UInt16(req[9])
                            let upstream = NWConnection(host: .ipv4(.loopback), port: NWEndpoint.Port(rawValue: targetPort)!, using: .tcp)
                            upstream.stateUpdateHandler = { state in
                                switch state {
                                case .ready:
                                    client.send(content: Data([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, req[8], req[9]]), completion: .contentProcessed { _ in
                                        pipe(from: client, to: upstream)
                                        pipe(from: upstream, to: client)
                                    })
                                case .failed:
                                    client.cancel()
                                default: break
                                }
                            }
                            upstream.start(queue: queue)
                        }
                    })
                }
            })
        }
    }

    private static func pipe(from src: NWConnection, to dst: NWConnection) {
        src.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, isComplete, error in
            if let data, !data.isEmpty {
                dst.send(content: data, completion: .contentProcessed { sendErr in
                    if sendErr != nil { src.cancel(); dst.cancel(); return }
                    if isComplete || error != nil { dst.cancel() } else { pipe(from: src, to: dst) }
                })
            } else {
                src.cancel(); dst.cancel()
            }
        }
    }
}

/// Minimal in-process TLS 1.3 server that answers HTTP 426 to `GET /connection`, closes on `POST /pair`, and counts
/// HTTP requests received after TLS handshake.
private enum LocalPinnedPreflightStub {
    struct Handle: Sendable {
        let port: UInt16
        let receivedRequests: @Sendable () -> Int
        let stop: @Sendable () -> Void
    }

    static func start(identity: SecIdentity) async throws -> Handle {
        let tls = NWProtocolTLS.Options()
        sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv13)
        if let secId = sec_identity_create(identity) {
            sec_protocol_options_set_local_identity(tls.securityProtocolOptions, secId)
        }
        let params = NWParameters(tls: tls, tcp: NWProtocolTCP.Options())
        let listener = try NWListener(using: params, on: .any)
        let queue = DispatchQueue(label: "infinitary.test.preflight")
        let requests = OSAllocatedUnfairLock(initialState: 0)
        let port: UInt16 = try await withCheckedThrowingContinuation { cont in
            let resumed = OSAllocatedUnfairLock(initialState: false)
            listener.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if resumed.withLock({ let was = $0; $0 = true; return !was }), let p = listener.port?.rawValue {
                        cont.resume(returning: p)
                    }
                case .failed(let error):
                    if resumed.withLock({ let was = $0; $0 = true; return !was }) {
                        cont.resume(throwing: error)
                    }
                default: break
                }
            }
            listener.newConnectionHandler = { conn in
                conn.start(queue: queue)
                conn.receive(minimumIncompleteLength: 1, maximumLength: 4096) { data, _, _, _ in
                    guard let data, !data.isEmpty, let req = String(data: data, encoding: .utf8) else {
                        conn.cancel(); return
                    }
                    requests.withLock { $0 += 1 }
                    if req.hasPrefix("GET /connection") {
                        let reply = "HTTP/1.1 426 Upgrade Required\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        conn.send(content: Data(reply.utf8), completion: .contentProcessed { _ in conn.cancel() })
                    } else {
                        conn.cancel()
                    }
                }
            }
            listener.start(queue: queue)
        }
        return Handle(port: port, receivedRequests: { requests.withLock { $0 } }, stop: { listener.cancel() })
    }
}

/// Minimal in-process RFC 1928/1929 SOCKS5 stub that verifies `tsnet` username/password auth and records the CONNECT target.
private actor LocalSocks5Stub {
    private var target: String?

    func record(_ hostPort: String) { target = hostPort }
    func recorded() -> String? { target }

    static func start(expectedPassword: String) async throws -> (UInt16, @Sendable () async -> String?) {
        let stub = LocalSocks5Stub()
        let listener = try NWListener(using: .tcp, on: .any)
        let queue = DispatchQueue(label: "infinitary.test.socks5")
        let readyPort: UInt16 = try await withCheckedThrowingContinuation { cont in
            let resumed = OSAllocatedUnfairLock(initialState: false)
            listener.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if resumed.withLock({ let was = $0; $0 = true; return !was }), let port = listener.port?.rawValue {
                        cont.resume(returning: port)
                    }
                case .failed(let error):
                    if resumed.withLock({ let was = $0; $0 = true; return !was }) {
                        cont.resume(throwing: error)
                    }
                default: break
                }
            }
            listener.newConnectionHandler = { conn in
                conn.start(queue: queue)
                Self.handle(conn, expectedPassword: expectedPassword, stub: stub)
            }
            listener.start(queue: queue)
        }
        return (readyPort, {
            defer { listener.cancel() }
            return await stub.recorded()
        })
    }

    private static func handle(_ conn: NWConnection, expectedPassword: String, stub: LocalSocks5Stub) {
        conn.receive(minimumIncompleteLength: 2, maximumLength: 256) { data, _, _, _ in
            guard let data, data.count >= 2, data[0] == 0x05 else { conn.cancel(); return }
            conn.send(content: Data([0x05, 0x02]), completion: .contentProcessed { _ in
                conn.receive(minimumIncompleteLength: 4, maximumLength: 512) { auth, _, _, _ in
                    guard let auth, auth.count >= 4, auth[0] == 0x01 else { conn.cancel(); return }
                    let ulen = Int(auth[1])
                    guard auth.count >= 3 + ulen else { conn.cancel(); return }
                    let user = String(data: auth.subdata(in: 2..<(2 + ulen)), encoding: .utf8)
                    let plen = Int(auth[2 + ulen])
                    guard auth.count >= 3 + ulen + plen else { conn.cancel(); return }
                    let pass = String(data: auth.subdata(in: (3 + ulen)..<(3 + ulen + plen)), encoding: .utf8)
                    guard user == "tsnet", pass == expectedPassword else {
                        conn.send(content: Data([0x01, 0x01]), completion: .contentProcessed { _ in conn.cancel() })
                        return
                    }
                    conn.send(content: Data([0x01, 0x00]), completion: .contentProcessed { _ in
                        conn.receive(minimumIncompleteLength: 10, maximumLength: 512) { req, _, _, _ in
                            guard let req, req.count >= 10, req[0] == 0x05, req[1] == 0x01, req[3] == 0x01 else {
                                conn.cancel(); return
                            }
                            let ip = "\(req[4]).\(req[5]).\(req[6]).\(req[7])"
                            let port = (UInt16(req[8]) << 8) | UInt16(req[9])
                            Task {
                                await stub.record("\(ip):\(port)")
                                conn.send(content: Data([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]), completion: .contentProcessed { _ in
                                    conn.cancel()
                                })
                            }
                        }
                    })
                }
            })
        }
    }
}
