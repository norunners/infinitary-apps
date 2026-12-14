import Darwin
import Foundation

/// What the phone tells the computer it is paired with of its own Tailscale (`phone-tailscale`; docs/ios.md,
/// "Tailscale in this app"), so that computer's Settings → Devices can say whether the phone could reach it from
/// another network: whether Tailscale in this app runs, and whether the phone holds a private-network address of its
/// own, as the Tailscale app gives it.
public struct PhoneTailscaleReading: Equatable, Sendable {
    public var inApp: Bool
    public var privateNetwork: Bool

    public init(inApp: Bool, privateNetwork: Bool) {
        self.inApp = inApp
        self.privateNetwork = privateNetwork
    }

    /// What to send, or nothing while Tailscale in this app is turned on and still starting: each return to the front
    /// starts it again just before the connection, so a welcome read then would tell the computer it is off.
    public static func of(enabled: Bool, state: PhoneTailscaleState, privateNetwork: Bool) -> PhoneTailscaleReading? {
        if enabled, state == .starting { return nil }
        return PhoneTailscaleReading(inApp: state.isRunning, privateNetwork: privateNetwork)
    }

    /// The one argument of `inf:devices:phone-tailscale`.
    public var argument: [String: Any] { ["inApp": inApp, "privateNetwork": privateNetwork] }
}

/// The phone's own private-network address: the shared range the Tailscale app hands out (`100.64.0.0/10`) on its VPN
/// tunnel. Tailscale in this app runs in user space and adds no address here, so this reads the Tailscale app alone.
/// Some carriers and networks hand out the same range for carrier-grade NAT on a cellular or Wi-Fi interface, so only a
/// tunnel interface (`utun*`) counts.
public enum PhonePrivateNetwork {
    /// Whether one of these interfaces is a VPN tunnel holding an IPv4 address in `100.64.0.0/10`.
    public static func holds(_ interfaces: [(name: String, address: String)]) -> Bool {
        interfaces.contains { name, address in
            guard name.hasPrefix("utun") else { return false }
            var parsed = in_addr()
            guard inet_pton(AF_INET, address, &parsed) == 1 else { return false }
            let bytes = withUnsafeBytes(of: parsed.s_addr) { Array($0) }
            return bytes[0] == 100 && (bytes[1] & 0xC0) == 64
        }
    }

    /// This phone's own IPv4 addresses on interfaces that are up, loopback aside, each with its interface's name.
    public static func ownAddresses() -> [(name: String, address: String)] {
        var first: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&first) == 0, let first else { return [] }
        defer { freeifaddrs(first) }
        var out: [(name: String, address: String)] = []
        for entry in sequence(first: first, next: { $0.pointee.ifa_next }) {
            let flags = Int32(entry.pointee.ifa_flags)
            guard flags & IFF_UP != 0, flags & IFF_LOOPBACK == 0,
                  let address = entry.pointee.ifa_addr, address.pointee.sa_family == UInt8(AF_INET) else { continue }
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(address, socklen_t(address.pointee.sa_len), &host, socklen_t(host.count), nil, 0,
                              NI_NUMERICHOST) == 0 else { continue }
            out.append((name: String(cString: entry.pointee.ifa_name), address: String(cString: host)))
        }
        return out
    }
}

/// Hands the computer the phone's reading once at each welcome and again whenever it reads differently, looking every
/// `lookEvery`: nothing tells an app when the Tailscale app connects, and a Devices map a quarter minute behind is soon
/// enough, as a computer's own look is. A computer that does not list `phone-tailscale` is sent nothing, and its
/// Devices reads the phone unknown.
@MainActor public final class PhoneTailscaleReporter {
    public static let lookEvery: Duration = .seconds(15)
    private var following: Task<Void, Never>?

    public init() {}

    /// Starts again for a new welcome, ending what an earlier one followed. `alive` false ends the following, such as
    /// when the phone shows another computer; a send that fails, or a look that reads nothing yet, is tried again at the
    /// next look.
    public func reached(takesReport: Bool, every: Duration = lookEvery,
                        alive: @escaping @MainActor () -> Bool,
                        read: @escaping @MainActor () -> PhoneTailscaleReading?,
                        send: @escaping @MainActor (PhoneTailscaleReading) async throws -> Void) {
        following?.cancel()
        following = nil
        guard takesReport else { return }
        following = Task { @MainActor in
            var sent: PhoneTailscaleReading?
            while !Task.isCancelled, alive() {
                if let now = read(), now != sent {
                    do { try await send(now); sent = now } catch {}
                }
                try? await Task.sleep(for: every)
            }
        }
    }

    public func stop() {
        following?.cancel()
        following = nil
    }
}
