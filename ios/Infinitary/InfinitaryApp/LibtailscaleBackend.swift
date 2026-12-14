import Foundation
import InfinitaryKit
import UIKit

#if INFINITARY_LIBTAILSCALE
import CLibtailscale

private struct RawTailscaleStatus: Decodable {
    struct SelfNode: Decodable {
        let DNSName: String?
        let KeyExpiry: String?
    }
    let BackendState: String?
    let AuthURL: String?
    let TailscaleIPs: [String]?
    let `Self`: SelfNode?
}

/// Real embedded Tailscale backend backed by `libtailscale` (`tsnet`, BSD-3-Clause), compiled with `-tags ios,ts_omit_logtail`.
actor LibtailscaleBackend: PhoneTailscaleBackend {
    private var sd: tailscale = -1
    private var cachedProxy: PhoneTailscaleProxy?

    func start(stateDir: URL, hostname: String) async throws {
        if sd >= 0 { return }
        let handle = tailscale_new()
        guard handle >= 0 else { throw PhoneError.unavailable }
        _ = stateDir.path.withCString { tailscale_set_dir(handle, $0) }
        _ = hostname.withCString { tailscale_set_hostname(handle, $0) }
        _ = tailscale_set_logfd(handle, -1)
        let rc = tailscale_start(handle)
        guard rc == 0 else {
            let msg = lastError(handle)
            _ = tailscale_close(handle)
            throw PhoneError.refused(msg)
        }
        sd = handle
        cachedProxy = nil
    }

    func stop() async {
        guard sd >= 0 else { return }
        let handle = sd
        sd = -1
        cachedProxy = nil
        _ = tailscale_close(handle)
    }

    func status() async throws -> PhoneTailscaleState {
        guard sd >= 0 else { return .stopped }
        var ptr: UnsafeMutablePointer<CChar>? = nil
        let rc = tailscale_status_json(sd, &ptr)
        guard rc == 0, let ptr else { throw PhoneError.refused(lastError(sd)) }
        defer { free(ptr) }
        let data = Data(bytes: ptr, count: strlen(ptr))
        let decoded = try JSONDecoder().decode(RawTailscaleStatus.self, from: data)
        let expiry = decoded.`Self`?.KeyExpiry.flatMap { ISO8601DateFormatter().date(from: $0) }
        let expired = expiry.map { $0 <= Date() } ?? false
        switch decoded.BackendState {
        case "Running":
            if expired { return .keyExpired(url: decoded.AuthURL) }
            return .running(ip: decoded.TailscaleIPs?.first, dnsName: decoded.`Self`?.DNSName, keyExpiry: expiry)
        case "NeedsLogin":
            if expired { return .keyExpired(url: decoded.AuthURL) }
            if let url = decoded.AuthURL, !url.isEmpty { return .needsLogin(url: url) }
            return .starting
        case "Stopped", "NoState":
            return .starting
        default:
            return .starting
        }
    }

    func loopbackProxy() async throws -> PhoneTailscaleProxy {
        if let cachedProxy { return cachedProxy }
        guard sd >= 0 else { throw PhoneError.unavailable }
        var addrBuf = [CChar](repeating: 0, count: 128)
        var proxyCred = [CChar](repeating: 0, count: 33)
        var apiCred = [CChar](repeating: 0, count: 33)
        let rc = tailscale_loopback(sd, &addrBuf, addrBuf.count, &proxyCred, &apiCred)
        guard rc == 0 else { throw PhoneError.refused(lastError(sd)) }
        let addr = String(cString: addrBuf)
        let parts = addr.split(separator: ":")
        guard parts.count == 2, let port = UInt16(parts[1]) else { throw PhoneError.unavailable }
        let proxy = PhoneTailscaleProxy(host: String(parts[0]), port: port, password: String(cString: proxyCred))
        cachedProxy = proxy
        return proxy
    }

    private func lastError(_ handle: tailscale) -> String {
        var buf = [CChar](repeating: 0, count: 512)
        _ = tailscale_errmsg(handle, &buf, buf.count)
        let text = String(cString: buf)
        return text.isEmpty ? PhoneMessages.phoneTailscaleUnavailable() : text
    }
}
#endif

/// Fallback backend for simulator builds that do not link `libtailscale` and do not set `INFINITARY_TEST_TAILSCALE`.
private actor UnavailableTailscaleBackend: PhoneTailscaleBackend {
    func start(stateDir: URL, hostname: String) async throws {}
    func stop() async {}
    func status() async throws -> PhoneTailscaleState { .unavailable }
    func loopbackProxy() async throws -> PhoneTailscaleProxy { throw PhoneError.unavailable }
}

enum PhoneTailscaleRuntime {
    @MainActor static func makeController() -> PhoneTailscaleController {
        let hostname = PhoneTailscaleStore.deviceHostname(from: UIDevice.current.name)
        return PhoneTailscaleController(backend: makeBackend(hostname: hostname), hostname: hostname)
    }

    private static func makeBackend(hostname: String) -> any PhoneTailscaleBackend {
        let env = ProcessInfo.processInfo.environment
        if let mode = env["INFINITARY_TEST_TAILSCALE"] {
            let proxy: PhoneTailscaleProxy? = env["INFINITARY_TEST_TAILSCALE_PROXY"].flatMap { spec in
                let parts = spec.split(separator: ":", maxSplits: 2).map(String.init)
                guard parts.count == 3, let port = UInt16(parts[1]) else { return nil }
                return PhoneTailscaleProxy(host: parts[0], port: port, password: parts[2])
            }
            let state: PhoneTailscaleState
            switch mode {
            case "needs-login":
                state = .needsLogin(url: "https://login.tailscale.com/a/stand-in-login")
            case "key-expired":
                state = .keyExpired(url: "https://login.tailscale.com/a/stand-in-reauth")
            default:
                state = .running(ip: "100.64.0.42", dnsName: "\(hostname).tail.ts.net", keyExpiry: nil)
            }
            return PhoneTailscaleStandIn(state: state, proxy: proxy)
        }
        #if INFINITARY_LIBTAILSCALE
        return LibtailscaleBackend()
        #else
        return UnavailableTailscaleBackend()
        #endif
    }
}
