import Foundation
import Network
import os
import XCTest

/// INF-9620 part 2: embedded Tailscale in this app on the phone, using the stand-in Tailscale backend and a real
/// local SOCKS5 proxy forwarding a 100.64.x.x address to the test home when the direct route cannot answer.
extension PhoneJourney {
    /// Verifies:
    /// 1. First join with an unreachable direct address and a 100.64.x.x Tailscale address while Tailscale is off
    ///    offers "Turn on Tailscale in this app" on the join error banner, is reachable from the keyboard, retries
    ///    the unspent link through the real authenticated SOCKS5 proxy once enabled, and reaches "Live over Tailscale"
    ///    with confirmed proxy traffic, and the test home's device list then shows the phone on Tailscale in this app
    ///    (`phone-tailscale`; docs/ios.md, "Tailscale in this app").
    /// 2. Settings -> Devices -> Tailscale in this app shows the signed-in device and IP when on, the free-account
    ///    sign-up link when toggled off, and "Sign in again" when the key expires.
    /// 3. Rejoining with both a reachable direct address and a forwarded 100.64.x.x Tailscale address connects
    ///    directly ("Live") without touching the SOCKS5 proxy, proving direct-first precedence on reconnect.
    func testTailscaleInApp() async throws {
        let proxy = try await TailscaleJourneySocks5Proxy.start(password: "journey-socks-pass")
        defer { proxy.stop() }
        app.launchEnvironment["INFINITARY_TEST_TAILSCALE"] = "running"
        app.launchEnvironment["INFINITARY_TEST_TAILSCALE_PROXY"] = "127.0.0.1:\(proxy.port):journey-socks-pass"
        try await launchFresh()

        // Leg 1: Direct route cannot answer (127.0.0.1:1); Tailscale address (100.64.0.99:<homePort>) is served only
        // through the authenticated SOCKS5 proxy. With Tailscale off by default, the join error banner offers turning
        // on Tailscale in this app and retries the unspent invitation automatically once running.
        let invitation = try await home("link")
        let directLink = try XCTUnwrap(invitation["link"] as? String)
        let tailscaleOnlyLink = try rewriteForTailscaleOnly(directLink)
        XCUIDevice.shared.system.open(try XCTUnwrap(URL(string: tailscaleOnlyLink)))
        let confirm = app.buttons["confirm-join"].firstMatch
        XCTAssertTrue(confirm.waitForPresence(timeout: 10), app.debugDescription)
        waitUntilHittable(app.alerts.buttons["Cancel"].firstMatch)
        tapOnPhone(confirm)

        let turnOnForJoin = app.buttons["join-turn-on-tailscale"]
        XCTAssertTrue(turnOnForJoin.waitForPresence(timeout: 15),
                      "Failed join with a Tailscale address while Tailscale is off must offer Turn on Tailscale in this app: \(app.debugDescription)")
        picture("tailscale-join-error")
        // Reach the join-error Tailscale button from the keyboard (Tab x 3: get-infinitary -> open-sample -> turn-on-tailscale, then Return).
        try await pressKeyThroughHome("tab")
        try await pressKeyThroughHome("tab")
        try await pressKeyThroughHome("tab")
        try await pressKeyThroughHome("return")

        reach("Live over Tailscale", timeout: 25)
        XCTAssertGreaterThan(proxy.forwardedCount, 0, "Connection must have traversed the authenticated SOCKS5 proxy")
        try await waitForPhoneOnTailscaleInApp()

        // Leg 2: Settings -> Devices -> Tailscale in this app (on -> off -> on).
        let settings = app.buttons["phone-settings"]
        XCTAssertTrue(settings.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(settings)
        let devices = app.buttons["phone-settings-devices"]
        XCTAssertTrue(devices.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(devices)

        let section = app.otherElements["tailscale-section"]
        XCTAssertTrue(section.waitForPresence(timeout: 10), app.debugDescription)
        let toggle = app.switches["tailscale-toggle"]
        XCTAssertTrue(toggle.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(toggle.value as? String, "1", "Tailscale in this app must be on after join-banner enable")
        let state = app.staticTexts["tailscale-state"]
        XCTAssertTrue(state.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(
            waitForPhonePredicate(NSPredicate(format: "label CONTAINS '100.64.0.42'"), object: state, timeout: 10),
            .completed,
            "Turning on Tailscale in this app must show the signed-in device and IP: \(state.label)"
        )
        try await appearances("tailscale-settings-on", showing: toggle)

        tapOnPhone(toggle)
        XCTAssertEqual(
            waitForPhonePredicate(NSPredicate(format: "value == '0'"), object: toggle, timeout: 10),
            .completed,
            "Toggling off Tailscale in this app must switch it off"
        )
        XCTAssertTrue(app.links["tailscale-signup"].waitForPresence(timeout: 10),
                      "Free Tailscale account sign-up link must show while off")
        picture("tailscale-settings-off")

        tapOnPhone(toggle)
        XCTAssertEqual(
            waitForPhonePredicate(NSPredicate(format: "label CONTAINS '100.64.0.42'"), object: state, timeout: 10),
            .completed,
            "Re-enabling Tailscale in this app must return to signed-in state: \(state.label)"
        )
        closeComputerDetails()

        // Leg 3: Direct-first precedence when a link carries BOTH a reachable direct address and a forwarded 100.64.x.x
        // Tailscale address: direct wins before the 1.5 s lead, showing "Live" with zero new proxy connections.
        let proxyCountBeforeDirect = proxy.forwardedCount
        let directInvitation = try await home("link")
        let directAndTailscaleLink = try rewriteWithDirectAndTailscale(try XCTUnwrap(directInvitation["link"] as? String))
        XCUIDevice.shared.system.open(try XCTUnwrap(URL(string: directAndTailscaleLink)))
        let confirmDirect = app.buttons["confirm-join"].firstMatch
        XCTAssertTrue(confirmDirect.waitForPresence(timeout: 10), app.debugDescription)
        waitUntilHittable(app.alerts.buttons["Cancel"].firstMatch)
        tapOnPhone(confirmDirect)
        reach("Live", timeout: 20)
        XCTAssertEqual(proxy.forwardedCount, proxyCountBeforeDirect,
                       "Direct address answering within the 1.5 s lead must win without dialing the SOCKS5 proxy")

        // Leg 4: Relaunch with key-expired stand-in and confirm Sign in again shows.
        app.terminate()
        app.launchEnvironment["INFINITARY_TEST_TAILSCALE"] = "key-expired"
        app.launch()
        XCTAssertTrue(settings.waitForPresence(timeout: 15), app.debugDescription)
        tapOnPhone(settings)
        XCTAssertTrue(devices.waitForPresence(timeout: 10), app.debugDescription)
        tapOnPhone(devices)
        let signInAgain = app.buttons["tailscale-sign-in-again"]
        XCTAssertTrue(signInAgain.waitForPresence(timeout: 10), "Expired key must offer Sign in again: \(app.debugDescription)")
        picture("tailscale-settings-expired")
        closeComputerDetails()
    }

    /// The phone tells the computer it joined that Tailscale in this app is running, once at the welcome: the test
    /// home's own device list shows the phone with `phoneTailscale.inApp` true.
    private func waitForPhoneOnTailscaleInApp() async throws {
        let deadline = Date().addingTimeInterval(20)
        var devices: [[String: Any]] = []
        while Date() < deadline {
            devices = try await home("state", method: "GET")["devices"] as? [[String: Any]] ?? []
            if devices.contains(where: { device in
                device["system"] as? String == "ios" && (device["phoneTailscale"] as? [String: Any])?["inApp"] as? Bool == true
            }) { return }
            try await Task.sleep(for: .milliseconds(250))
        }
        XCTFail("The computer's device list must show this phone on Tailscale in this app: \(devices)")
    }

    /// Rewrites a test-home join link (`at=127.0.0.1:<port>`) so its direct address is unreachable (`127.0.0.1:1`)
    /// and its `also` address is a Tailscale CGNAT address (`100.64.0.99:<port>`) reachable only through the proxy.
    private func rewriteForTailscaleOnly(_ link: String) throws -> String {
        var components = try XCTUnwrap(URLComponents(string: link))
        var items = components.queryItems ?? []
        let atValue = try XCTUnwrap(items.first(where: { $0.name == "at" })?.value)
        let port = try XCTUnwrap(atValue.split(separator: ":").last).description
        items.removeAll { $0.name == "at" || $0.name == "also" }
        items.append(URLQueryItem(name: "at", value: "127.0.0.1:1"))
        items.append(URLQueryItem(name: "also", value: "100.64.0.99:\(port)"))
        components.queryItems = items
        return try XCTUnwrap(components.url?.absoluteString)
    }

    /// Rewrites a test-home join link so it carries BOTH the reachable direct loopback address (`at=127.0.0.1:<port>`)
    /// and a forwarded Tailscale address (`also=100.64.0.99:<port>`), to verify direct-first precedence.
    private func rewriteWithDirectAndTailscale(_ link: String) throws -> String {
        var components = try XCTUnwrap(URLComponents(string: link))
        var items = components.queryItems ?? []
        let atValue = try XCTUnwrap(items.first(where: { $0.name == "at" })?.value)
        let port = try XCTUnwrap(atValue.split(separator: ":").last).description
        items.removeAll { $0.name == "also" }
        items.append(URLQueryItem(name: "also", value: "100.64.0.99:\(port)"))
        components.queryItems = items
        return try XCTUnwrap(components.url?.absoluteString)
    }
}

/// Minimal authenticated RFC 1928/1929 SOCKS5 proxy on 127.0.0.1 for the Tailscale stand-in journey.
private final class TailscaleJourneySocks5Proxy: @unchecked Sendable {
    let port: UInt16
    private let listener: NWListener
    private let forwarded = OSAllocatedUnfairLock(initialState: 0)

    var forwardedCount: Int { forwarded.withLock { $0 } }

    private init(port: UInt16, listener: NWListener) {
        self.port = port
        self.listener = listener
    }

    func stop() { listener.cancel() }

    static func start(password: String) async throws -> TailscaleJourneySocks5Proxy {
        let listener = try NWListener(using: .tcp, on: .any)
        let queue = DispatchQueue(label: "infinitary.journey.socks5")
        let forwarded = OSAllocatedUnfairLock(initialState: 0)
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
            listener.newConnectionHandler = { client in
                client.start(queue: queue)
                handle(client, password: password, queue: queue, forwarded: forwarded)
            }
            listener.start(queue: queue)
        }
        let proxy = TailscaleJourneySocks5Proxy(port: readyPort, listener: listener)
        listener.newConnectionHandler = { client in
            client.start(queue: queue)
            handle(client, password: password, queue: queue, forwarded: proxy.forwarded)
        }
        return proxy
    }

    private static func handle(_ client: NWConnection, password: String, queue: DispatchQueue, forwarded: OSAllocatedUnfairLock<Int>) {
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
                    guard user == "tsnet", pass == password else {
                        client.send(content: Data([0x01, 0x01]), completion: .contentProcessed { _ in client.cancel() })
                        return
                    }
                    client.send(content: Data([0x01, 0x00]), completion: .contentProcessed { _ in
                        client.receive(minimumIncompleteLength: 10, maximumLength: 512) { req, _, _, _ in
                            guard let req, req.count >= 10, req[0] == 0x05, req[1] == 0x01, req[3] == 0x01 else {
                                client.cancel(); return
                            }
                            let port = (UInt16(req[8]) << 8) | UInt16(req[9])
                            let upstream = NWConnection(host: .ipv4(.loopback), port: NWEndpoint.Port(rawValue: port)!, using: .tcp)
                            upstream.stateUpdateHandler = { state in
                                switch state {
                                case .ready:
                                    forwarded.withLock { $0 += 1 }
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
