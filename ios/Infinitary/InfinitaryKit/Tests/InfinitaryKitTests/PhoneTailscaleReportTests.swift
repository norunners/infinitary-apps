import XCTest
@testable import InfinitaryKit

/// The phone tells the computer it is paired with whether it is on Tailscale (`phone-tailscale`; docs/ios.md,
/// "Tailscale in this app"): once at each welcome, again only when its reading changes, and never to a computer that
/// does not list the change.
final class PhoneTailscaleReportTests: XCTestCase {
    func testOnlyTheTailscaleAppsSharedRangeCountsAsItsAddress() {
        XCTAssertTrue(PhonePrivateNetwork.holds([("en0", "192.168.1.24"), ("utun4", "100.101.7.12")]))
        XCTAssertTrue(PhonePrivateNetwork.holds([("utun0", "100.64.0.1")]))
        XCTAssertTrue(PhonePrivateNetwork.holds([("utun2", "100.127.255.254")]))
        XCTAssertFalse(PhonePrivateNetwork.holds([("utun2", "100.63.255.255")]), "below 100.64.0.0/10")
        XCTAssertFalse(PhonePrivateNetwork.holds([("utun2", "100.128.0.1")]), "above 100.64.0.0/10")
        XCTAssertFalse(PhonePrivateNetwork.holds([("en0", "192.168.1.24"), ("utun1", "10.0.0.3"), ("pdp_ip0", "172.20.10.2")]))
        XCTAssertFalse(PhonePrivateNetwork.holds([("utun3", "fd7a:115c:a1e0::1"), ("utun3", "not an address")]))
        XCTAssertFalse(PhonePrivateNetwork.holds([]))
    }

    /// Some carriers and networks hand out `100.64.0.0/10` for carrier-grade NAT; that address is no Tailscale.
    func testACarrierAddressInTheSharedRangeIsNotTheTailscaleApp() {
        XCTAssertFalse(PhonePrivateNetwork.holds([("pdp_ip0", "100.72.14.9")]), "a cellular carrier-grade NAT address")
        XCTAssertFalse(PhonePrivateNetwork.holds([("en0", "100.80.3.17")]), "a Wi-Fi carrier-grade NAT address")
        XCTAssertTrue(PhonePrivateNetwork.holds([("pdp_ip0", "100.72.14.9"), ("utun5", "100.88.1.2")]))
    }

    /// Each return to the front starts Tailscale in this app again just before the connection, so its welcome must not
    /// read it as off.
    func testNothingIsReadWhileTailscaleInThisAppIsStillStarting() {
        XCTAssertNil(PhoneTailscaleReading.of(enabled: true, state: .starting, privateNetwork: false))
        XCTAssertEqual(PhoneTailscaleReading.of(enabled: true, state: .running(ip: "100.64.0.42", dnsName: nil, keyExpiry: nil),
                                                privateNetwork: false),
                       PhoneTailscaleReading(inApp: true, privateNetwork: false))
        XCTAssertEqual(PhoneTailscaleReading.of(enabled: true, state: .needsLogin(url: "https://login.tailscale.com/a/x"),
                                                privateNetwork: true),
                       PhoneTailscaleReading(inApp: false, privateNetwork: true))
        XCTAssertEqual(PhoneTailscaleReading.of(enabled: false, state: .stopped, privateNetwork: false),
                       PhoneTailscaleReading(inApp: false, privateNetwork: false))
    }

    func testTheArgumentNamesBothFacts() {
        let argument = PhoneTailscaleReading(inApp: true, privateNetwork: false).argument
        XCTAssertEqual(argument["inApp"] as? Bool, true)
        XCTAssertEqual(argument["privateNetwork"] as? Bool, false)
        XCTAssertEqual(argument.count, 2)
    }

    @MainActor
    func testItSendsAtTheWelcomeAndAgainOnlyWhenTheReadingChanges() async throws {
        let reporter = PhoneTailscaleReporter()
        var reading = PhoneTailscaleReading(inApp: false, privateNetwork: false)
        var sent: [PhoneTailscaleReading] = []
        reporter.reached(takesReport: true, every: .milliseconds(5), alive: { true }, read: { reading },
                         send: { sent.append($0) })
        try await waitFor { sent.count == 1 }
        try await Task.sleep(for: .milliseconds(60))
        XCTAssertEqual(sent, [PhoneTailscaleReading(inApp: false, privateNetwork: false)], "an unchanged reading is not sent again")

        reading = PhoneTailscaleReading(inApp: true, privateNetwork: false)
        try await waitFor { sent.count == 2 }
        reading = PhoneTailscaleReading(inApp: false, privateNetwork: true)
        try await waitFor { sent.count == 3 }
        XCTAssertEqual(sent.last, PhoneTailscaleReading(inApp: false, privateNetwork: true))

        // A new welcome sends the same reading again: the computer keeps it only until it restarts.
        reporter.reached(takesReport: true, every: .milliseconds(5), alive: { true }, read: { reading },
                         send: { sent.append($0) })
        try await waitFor { sent.count == 4 }
        XCTAssertEqual(sent.last, PhoneTailscaleReading(inApp: false, privateNetwork: true))
        reporter.stop()
    }

    @MainActor
    func testAFailedSendIsTriedAgainAtTheNextLook() async throws {
        let reporter = PhoneTailscaleReporter()
        var tries = 0
        var kept: [PhoneTailscaleReading] = []
        reporter.reached(takesReport: true, every: .milliseconds(5), alive: { true },
                         read: { PhoneTailscaleReading(inApp: true, privateNetwork: false) },
                         send: { reading in
                             tries += 1
                             if tries == 1 { throw URLError(.networkConnectionLost) }
                             kept.append(reading)
                         })
        try await waitFor { kept.count == 1 }
        try await Task.sleep(for: .milliseconds(40))
        XCTAssertEqual(tries, 2)
        reporter.stop()
    }

    @MainActor
    func testALookThatReadsNothingSendsNothingUntilItReads() async throws {
        let reporter = PhoneTailscaleReporter()
        var reading: PhoneTailscaleReading?
        var sent: [PhoneTailscaleReading] = []
        reporter.reached(takesReport: true, every: .milliseconds(5), alive: { true }, read: { reading },
                         send: { sent.append($0) })
        try await Task.sleep(for: .milliseconds(60))
        XCTAssertEqual(sent, [], "nothing is sent while the reading is still starting")
        reading = PhoneTailscaleReading(inApp: true, privateNetwork: false)
        try await waitFor { sent.count == 1 }
        XCTAssertEqual(sent, [PhoneTailscaleReading(inApp: true, privateNetwork: false)])
        reporter.stop()
    }

    @MainActor
    func testAComputerWithoutTheChangeIsSentNothing() async throws {
        let reporter = PhoneTailscaleReporter()
        var sent = 0
        reporter.reached(takesReport: false, every: .milliseconds(5), alive: { true },
                         read: { PhoneTailscaleReading(inApp: true, privateNetwork: true) }, send: { _ in sent += 1 })
        try await Task.sleep(for: .milliseconds(60))
        XCTAssertEqual(sent, 0)
    }

    @MainActor
    func testItStopsOnceTheComputerIsNoLongerShown() async throws {
        let reporter = PhoneTailscaleReporter()
        var shown = true
        var reading = PhoneTailscaleReading(inApp: false, privateNetwork: false)
        var sent = 0
        reporter.reached(takesReport: true, every: .milliseconds(5), alive: { shown }, read: { reading },
                         send: { _ in sent += 1 })
        try await waitFor { sent == 1 }
        shown = false
        reading = PhoneTailscaleReading(inApp: true, privateNetwork: false)
        try await Task.sleep(for: .milliseconds(60))
        XCTAssertEqual(sent, 1)
    }

    @MainActor
    private func waitFor(_ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + .seconds(5)
        while !condition() {
            guard ContinuousClock.now < deadline else { return XCTFail("timed out", file: file, line: line) }
            try await Task.sleep(for: .milliseconds(2))
        }
    }
}
