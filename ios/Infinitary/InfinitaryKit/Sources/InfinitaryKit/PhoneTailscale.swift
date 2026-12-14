import Foundation
import Observation

/// Loopback SOCKS5 proxy endpoint exposed by the embedded Tailscale device (`libtailscale`).
public struct PhoneTailscaleProxy: Equatable, Hashable, Sendable {
    public let host: String
    public let port: UInt16
    public let password: String

    public init(host: String, port: UInt16, password: String) {
        self.host = host
        self.port = port
        self.password = password
    }
}

/// Current state of the phone's own embedded Tailscale device.
public enum PhoneTailscaleState: Equatable, Sendable {
    case stopped
    case starting
    case needsLogin(url: String)
    case running(ip: String?, dnsName: String?, keyExpiry: Date?)
    case keyExpired(url: String?)
    case unavailable
    case failed(String)

    public var isRunning: Bool {
        if case .running = self { return true }
        return false
    }
}

/// Seam implemented by the real `libtailscale` bridge in `InfinitaryApp` and by stand-ins in tests and journeys.
public protocol PhoneTailscaleBackend: Sendable {
    func start(stateDir: URL, hostname: String) async throws
    func stop() async
    func status() async throws -> PhoneTailscaleState
    func loopbackProxy() async throws -> PhoneTailscaleProxy
}

/// Persisted settings, state directory, and device naming for Tailscale in this app (INF-9620 part 2).
/// Off by default; state lives in Application Support excluded from backups, with log upload off.
public enum PhoneTailscaleStore {
    static let enabledKey = "phone-tailscale-enabled"
    public static let signUpURL = URL(string: "https://login.tailscale.com/start")!

    public static func enabled(in defaults: UserDefaults = .standard) -> Bool {
        defaults.bool(forKey: enabledKey)
    }

    public static func saveEnabled(_ on: Bool, in defaults: UserDefaults = .standard) {
        defaults.set(on, forKey: enabledKey)
    }

    /// Creates `Application Support/InfinitaryTailscale` excluded from backups and readable after first unlock so
    /// background Shortcuts can start the device while unlocked.
    public static func stateDirURL(base: URL? = nil, fileManager: FileManager = .default) throws -> URL {
        let root: URL
        if let base {
            root = base
        } else {
            root = try fileManager.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                       appropriateFor: nil, create: true)
        }
        var dir = root.appendingPathComponent("InfinitaryTailscale", isDirectory: true)
        if !fileManager.fileExists(atPath: dir.path) {
            try fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try dir.setResourceValues(values)
        #if os(iOS)
        try? fileManager.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                                       ofItemAtPath: dir.path)
        #endif
        return dir
    }

    /// Names the phone's Tailscale device `infinitary-` plus a sanitized DNS label derived from the device's name.
    public static func deviceHostname(from deviceName: String) -> String {
        let lowered = deviceName.lowercased()
        var slug = ""
        var lastDash = false
        for scalar in lowered.unicodeScalars {
            if (scalar.value >= 97 && scalar.value <= 122) || (scalar.value >= 48 && scalar.value <= 57) {
                slug.unicodeScalars.append(scalar)
                lastDash = false
            } else if !slug.isEmpty && !lastDash {
                slug.append("-")
                lastDash = true
            }
        }
        while slug.hasSuffix("-") { slug.removeLast() }
        let maxSuffix = 63 - "infinitary-".count
        if slug.count > maxSuffix {
            slug = String(slug.prefix(maxSuffix))
            while slug.hasSuffix("-") { slug.removeLast() }
        }
        return slug.isEmpty ? "infinitary-iphone" : "infinitary-\(slug)"
    }
}

/// Pure, deterministic routing policy for direct vs embedded Tailscale attempts.
public enum PhoneTailscaleRoutePolicy {
    /// Delay after direct attempts begin before embedded Tailscale attempts start in the same round (INF-9678 f1,
    /// captain's short-lead pick): direct links answering within 1.5 s win, while away-from-home and Shortcut dials
    /// reach Tailscale well inside Check's 8 s and Send's 15 s limits.
    public static let tailscaleLead: Duration = .milliseconds(1500)

    public enum Step: Equatable, Sendable {
        case direct([String])
        case tailscale([String], delay: Duration)
    }

    /// True when `address` is a Tailscale CGNAT IPv4 (`100.64.0.0/10`) or a MagicDNS `.ts.net` host.
    public static func isTailscaleAddress(_ address: String) -> Bool {
        if PhoneAddresses.isPrivate(address) { return true }
        guard let host = (try? JoinLink.url(address, path: "/"))?.host?.lowercased() else { return false }
        return host.hasSuffix(".ts.net") || host.hasSuffix(".ts.net.")
    }

    /// Addresses eligible to be dialed through the phone's embedded Tailscale device.
    public static func tailscaleAddresses(from addresses: [String]) -> [String] {
        var seen: Set<String> = []
        var result: [String] = []
        for address in PhoneAddresses.preferred(addresses) where isTailscaleAddress(address) {
            if seen.insert(address).inserted { result.append(address) }
        }
        return result
    }

    /// Ordered dial plan for one connection round: saved direct addresses start immediately; Tailscale attempts
    /// join the same round after `tailscaleLead` (1.5 s) so whichever opens first wins, and the next reconnect
    /// always starts with direct addresses first again.
    public static func dialPlan(addresses: [String], tailscaleEnabled: Bool) -> [Step] {
        let direct = PhoneAddresses.preferred(addresses)
        var steps: [Step] = []
        if !direct.isEmpty { steps.append(.direct(direct)) }
        if tailscaleEnabled {
            let ts = tailscaleAddresses(from: addresses)
            if !ts.isEmpty { steps.append(.tailscale(ts, delay: tailscaleLead)) }
        }
        return steps
    }
    public struct ScheduledAttempt: Equatable, Sendable {
        public let address: String
        public let delay: Duration
        public let overTailscale: Bool

        public init(address: String, delay: Duration, overTailscale: Bool) {
            self.address = address
            self.delay = delay
            self.overTailscale = overTailscale
        }
    }

    /// Concrete attempt schedule executed by `ReadOnlySession.dial` in a single round:
    /// direct attempts start at once (private addresses at 0 s, the rest after `privateLead`),
    /// Tailscale attempts start 1.5 s (`tailscaleLead`) later in the same round, and the first
    /// connection to open is kept while all others are closed.
    public static func attemptSchedule(
        addresses: [String],
        tailscaleEnabled: Bool,
        privateLead: Duration
    ) -> [ScheduledAttempt] {
        var schedule: [ScheduledAttempt] = []
        for step in dialPlan(addresses: addresses, tailscaleEnabled: tailscaleEnabled) {
            switch step {
            case .direct(let directAddresses):
                let lead = directAddresses.contains(where: PhoneAddresses.isPrivate) ? privateLead : .zero
                for address in directAddresses {
                    schedule.append(ScheduledAttempt(
                        address: address,
                        delay: PhoneAddresses.isPrivate(address) ? .zero : lead,
                        overTailscale: false
                    ))
                }
            case .tailscale(let tsAddresses, let delay):
                for address in tsAddresses {
                    schedule.append(ScheduledAttempt(
                        address: address,
                        delay: delay,
                        overTailscale: true
                    ))
                }
            }
        }
        return schedule
    }
}

/// Enforces the single-invitation-POST rule across direct and Tailscale transports:
/// once any direct route answers preflight (`426`) and the one-use pairing POST starts,
/// the invitation is never retried over Tailscale.
public enum PhoneTailscaleJoin {
    public enum Outcome: Equatable, Sendable {
        case joined(JoinedMac)
        case needsTailscaleEnabled
    }

    public static func pair(
        _ link: JoinLink,
        isolation: isolated (any Actor)? = #isolation,
        direct: () async throws -> JoinedMac,
        directPreflightAnswered: () -> Bool,
        tailscaleEnabled: () -> Bool,
        tailscaleProxy: () async -> PhoneTailscaleProxy?,
        tailscalePair: ([String], PhoneTailscaleProxy) async throws -> JoinedMac
    ) async throws -> Outcome {
        do {
            return .joined(try await direct())
        } catch PhoneError.unavailable where !directPreflightAnswered() {
            let tsRoutes = PhoneTailscaleRoutePolicy.tailscaleAddresses(from: link.routes)
            if let proxy = await tailscaleProxy(), !tsRoutes.isEmpty {
                return .joined(try await tailscalePair(tsRoutes, proxy))
            }
            if !tailscaleEnabled(), !tsRoutes.isEmpty {
                return .needsTailscaleEnabled
            }
            throw PhoneError.unavailable
        }
    }
}

/// Manages the phone's embedded Tailscale device lifecycle: runs while the app is in front or a Shortcut runs,
/// and stops with the connection in the background.
@MainActor @Observable public final class PhoneTailscaleController {
    public private(set) var enabled: Bool
    public private(set) var state: PhoneTailscaleState = .stopped
    public let hostname: String
    public var onReady: (@MainActor () -> Void)?
    public var onNeedsLogin: (@MainActor (URL) -> Void)?

    @ObservationIgnored private let backend: any PhoneTailscaleBackend
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let stateDirProvider: () throws -> URL
    @ObservationIgnored private var pollTask: Task<Void, Never>?
    @ObservationIgnored private var stopTask: Task<Void, Never>?
    @ObservationIgnored private var runningSession = false
    @ObservationIgnored private var consecutiveStatusFailures = 0

    public init(
        backend: any PhoneTailscaleBackend,
        hostname: String,
        defaults: UserDefaults = .standard,
        stateDirProvider: @escaping () throws -> URL = { try PhoneTailscaleStore.stateDirURL() }
    ) {
        self.backend = backend
        self.hostname = hostname
        self.defaults = defaults
        self.stateDirProvider = stateDirProvider
        self.enabled = PhoneTailscaleStore.enabled(in: defaults)
    }

    public func setEnabled(_ on: Bool) {
        enabled = on
        PhoneTailscaleStore.saveEnabled(on, in: defaults)
        if on {
            startIfNeeded()
        } else {
            stopNow()
        }
    }

    public func activate() {
        guard enabled else { return }
        startIfNeeded()
    }

    public func deactivateForBackground() {
        stopNow()
    }

    /// Restarts the embedded Tailscale device so `tsnet` starts a fresh interactive login and produces a new `AuthURL`.
    public func signInAgain() {
        guard enabled else { return }
        stopNow()
        startIfNeeded()
    }

    /// Returns the active loopback SOCKS5 proxy when Tailscale in this app is enabled and running.
    /// When `waitUpTo` is positive and the device is still starting, waits until it becomes ready, fails, or the
    /// limit elapses so a connection round started right after `activate()` still dials Tailscale in the same round.
    public func activeProxy(waitUpTo limit: Duration = .zero) async -> PhoneTailscaleProxy? {
        guard enabled else { return nil }
        if !runningSession { startIfNeeded() }
        if !state.isRunning { await refreshStatus() }
        if limit > .zero, !state.isRunning {
            let deadline = ContinuousClock.now + limit
            while !Task.isCancelled, enabled, (state == .stopped || state == .starting), ContinuousClock.now < deadline {
                try? await Task.sleep(for: .milliseconds(100))
                guard !Task.isCancelled, enabled else { return nil }
                await refreshStatus()
            }
        }
        guard state.isRunning else { return nil }
        return try? await backend.loopbackProxy()
    }

    public func refreshStatus() async {
        guard enabled, runningSession else { return }
        let previous = state
        do {
            let next = try await backend.status()
            guard enabled, runningSession else { return }
            consecutiveStatusFailures = 0
            if next == .unavailable {
                state = .unavailable
                runningSession = false
                return
            }
            if next == .stopped {
                // Recover if an earlier stop completed after status polling began.
                let dir = try stateDirProvider()
                try await backend.start(stateDir: dir, hostname: hostname)
                state = .starting
                return
            }
            state = next
            if next.isRunning, !previous.isRunning {
                onReady?()
            } else if case .needsLogin(let urlString) = next, previous != next, let url = URL(string: urlString) {
                onNeedsLogin?(url)
            }
        } catch {
            guard enabled, runningSession else { return }
            consecutiveStatusFailures += 1
            if consecutiveStatusFailures >= 3 {
                state = .failed(error.localizedDescription)
            }
        }
    }

    private func startIfNeeded() {
        guard enabled, !runningSession else { return }
        runningSession = true
        state = .starting
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            guard let self else { return }
            if let pendingStop = self.stopTask {
                await pendingStop.value
            }
            guard !Task.isCancelled, self.enabled, self.runningSession else { return }
            do {
                let dir = try self.stateDirProvider()
                try await self.backend.start(stateDir: dir, hostname: self.hostname)
            } catch {
                guard self.enabled, self.runningSession else { return }
                self.state = .failed(error.localizedDescription)
                self.runningSession = false
                return
            }
            while !Task.isCancelled, self.enabled, self.runningSession {
                await self.refreshStatus()
                let interval: Duration = self.state.isRunning ? .seconds(30) : .milliseconds(500)
                try? await Task.sleep(for: interval)
            }
        }
    }

    private func stopNow() {
        pollTask?.cancel()
        pollTask = nil
        runningSession = false
        state = .stopped
        let backend = self.backend
        let previous = stopTask
        stopTask = Task {
            await previous?.value
            await backend.stop()
        }
    }
}

/// Stand-in Tailscale backend for unit tests and `phone.yml` simulator journeys.
/// Models an open/closed device (`start` is a no-op while open; `stop` closes it; `status` reads `.stopped` while
/// closed) and records call order so lifecycle serialization and stop-recovery tests verify real behavior.
public actor PhoneTailscaleStandIn: PhoneTailscaleBackend {
    public var currentState: PhoneTailscaleState
    public let proxy: PhoneTailscaleProxy?
    public var stopDelay: Duration
    public private(set) var isOpen = false
    public private(set) var startCount = 0
    public private(set) var stopCount = 0
    public private(set) var callLog: [String] = []

    public init(state: PhoneTailscaleState = .running(ip: "100.64.0.42", dnsName: "infinitary-iphone.tail.ts.net", keyExpiry: nil),
                proxy: PhoneTailscaleProxy? = nil,
                stopDelay: Duration = .zero) {
        self.currentState = state
        self.proxy = proxy
        self.stopDelay = stopDelay
    }

    public func setState(_ state: PhoneTailscaleState) { currentState = state }
    public func setStopDelay(_ delay: Duration) { stopDelay = delay }
    public func forceClose() { isOpen = false }

    public func start(stateDir: URL, hostname: String) async throws {
        guard !isOpen else { return }
        isOpen = true
        startCount += 1
        callLog.append("start")
    }

    public func stop() async {
        if stopDelay > .zero { try? await Task.sleep(for: stopDelay) }
        isOpen = false
        stopCount += 1
        callLog.append("stop")
    }

    public func status() async throws -> PhoneTailscaleState {
        guard isOpen else { return .stopped }
        return currentState
    }

    public func loopbackProxy() async throws -> PhoneTailscaleProxy {
        guard isOpen, let proxy else { throw PhoneError.unavailable }
        return proxy
    }
}
