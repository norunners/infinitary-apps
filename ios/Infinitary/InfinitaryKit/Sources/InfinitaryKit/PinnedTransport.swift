import Foundation
import Network
import Security
import Synchronization

/// Each attempt owns an ephemeral session. No ambient cookies, cache, credentials or redirects.
public final class PinnedTransport: NSObject, URLSessionDelegate, URLSessionTaskDelegate, URLSessionWebSocketDelegate,
    @unchecked Sendable {
    private let pin: String
    private let phone: PhoneIdentity
    private var session: URLSession!
    private let rejectedPin = Mutex(false)
    private let answeredPreflight = Mutex(false)
    /// True once a candidate answered the non-mutating preflight and the one-use pairing POST started on it.
    public var preflightAnswered: Bool { answeredPreflight.withLock { $0 } }
    private enum Opening { case waiting([CheckedContinuation<Void, Error>]), opened, failed }
    private let opening = Mutex(Opening.waiting([]))

    public enum Purpose { case pairing, connection }

    public init(pin: String, phone: PhoneIdentity, purpose: Purpose, proxy: PhoneTailscaleProxy? = nil) {
        self.pin = pin; self.phone = phone
        super.init()
        let config = URLSessionConfiguration.ephemeral
        config.tlsMinimumSupportedProtocolVersion = .TLSv13
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.urlCache = nil
        if let proxy, let port = NWEndpoint.Port(rawValue: proxy.port) {
            let endpoint = NWEndpoint.hostPort(host: NWEndpoint.Host(proxy.host), port: port)
            let socks = ProxyConfiguration(socksv5Proxy: endpoint)
            socks.applyCredential(username: "tsnet", password: proxy.password)
            config.proxyConfigurations = [socks]
        } else {
            config.connectionProxyDictionary = [:]
        }
        // A one-use pairing POST is bounded; a socket lives across many heartbeats. INF-2668: on a socket this timer
        // also cut a message still arriving after 60 s, as a slow link's catch-up does, so the session's own silence
        // watch (ReadOnlySession) and its dial limit own a connection's deadlines instead.
        config.timeoutIntervalForRequest = purpose == .pairing ? 10 : 7 * 24 * 60 * 60
        config.timeoutIntervalForResource = purpose == .pairing ? 15 : 7 * 24 * 60 * 60
        config.waitsForConnectivity = false
        session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }

    public func close() { session.invalidateAndCancel(); settle(opened: false) }

    /// INF-2157: returns once this transport's socket is a WebSocket: the pinned TLS, the phone's key and the upgrade
    /// all passed. Throws once it failed or was closed first; cancelling the wait closes the transport.
    public func opened() async throws {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                let settled: Bool? = opening.withLock { state in
                    switch state {
                    case .opened: return true
                    case .failed: return false
                    case .waiting(let waiters): state = .waiting(waiters + [continuation]); return nil
                    }
                }
                if let settled { settled ? continuation.resume() : continuation.resume(throwing: PhoneError.unavailable) }
            }
        } onCancel: { close() }
    }

    private func settle(opened: Bool) {
        let waiters: [CheckedContinuation<Void, Error>] = opening.withLock { state in
            guard case .waiting(let waiters) = state else { return [] }
            state = opened ? .opened : .failed
            return waiters
        }
        for waiter in waiters { opened ? waiter.resume() : waiter.resume(throwing: PhoneError.unavailable) }
    }

    public func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        settle(opened: true)
    }

    public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        settle(opened: false)
    }

    public func pair(_ link: JoinLink, name: String, routes: [String]? = nil) async throws -> JoinedMac {
        // Preflight is non-mutating: even a timeout here cannot spend the invitation.
        // Once a pinned route answers, the one-use POST is never retried on another route.
        for address in routes ?? link.routes {
            do {
                let request = URLRequest(url: try JoinLink.url(address, path: PhoneContract.connectionPath))
                let (_, response) = try await session.data(for: request)
                guard (response as? HTTPURLResponse)?.statusCode == 426 else { continue }
            } catch {
                if rejectedPin.withLock({ $0 }) { throw PhoneError.wrongMac }
                if Task.isCancelled { throw CancellationError() }
                continue
            }
            answeredPreflight.withLock { $0 = true }
            do { return try await pair(link, at: address, name: name) }
            catch {
                if rejectedPin.withLock({ $0 }) { throw PhoneError.wrongMac }
                if let error = error as? PhoneError { throw error }
                throw PhoneError.unavailable
            }
        }
        throw PhoneError.unavailable
    }

    /// INF-5265: whether the computer answers at one of its addresses, by the pinned, non-mutating check a join sends
    /// first (`GET /connection` answering 426). It opens no session and sends no hello, so the phone can look at a kept
    /// computer it does not show. Every address is tried at once, each through this transport's pin check and within
    /// its pairing timeout, so a route that times out or answers with another key does not hide one that answers.
    public func answers(at addresses: [String]) async -> Bool {
        let urls = addresses.compactMap { try? JoinLink.url($0, path: PhoneContract.connectionPath) }
        let session: URLSession = self.session
        return await withTaskGroup(of: Bool.self) { group in
            for url in urls {
                group.addTask {
                    guard let (_, response) = try? await session.data(for: URLRequest(url: url)) else { return false }
                    return (response as? HTTPURLResponse)?.statusCode == 426
                }
            }
            for await answered in group where answered {
                group.cancelAll()
                return true
            }
            return false
        }
    }

    private func pair(_ link: JoinLink, at address: String, name: String, again: Bool = false) async throws -> JoinedMac {
        var request = URLRequest(url: try JoinLink.url(address, path: PhoneContract.pairPath))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var body: [String: Any] = ["code": link.code, "kind": link.kind, "system": "ios", "name": name]
        if again { body["again"] = true }
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await session.data(for: request)
        guard data.count <= 4096, let response = response as? HTTPURLResponse,
              let result = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { throw PhoneError.invalidReply }
        if response.statusCode != 201 {
            let refusal = result["refused"] as? String
            // This explicit refusal proves the first request did not spend the invitation.
            // A fresh link can recover an earlier join whose success was not kept on this phone.
            if response.statusCode == 409, refusal == "paired", !again {
                return try await pair(link, at: address, name: name, again: true)
            }
            if refusal == "malformed" {
                throw PhoneError.refused(PhoneMessages.phonePairUpdateMac())
            }
            if refusal == "expired" || refusal == "used" || refusal == "unknown" {
                throw PhoneError.refused(PhoneMessages.phonePairLinkSpent())
            }
            throw PhoneError.refused(PhoneMessages.phonePairRefused())
        }
        guard result["kind"] as? String == "view", let id = result["deviceId"] as? String,
              !id.isEmpty, id.count <= 64 else { throw PhoneError.invalidReply }
        return JoinedMac(addresses: link.routes,
                         pin: link.pin, deviceID: id, name: link.computer)
    }

    public func socket(at address: String) throws -> URLSessionWebSocketTask {
        try socket(at: address, path: PhoneContract.connectionPath, maxFrameBytes: PhoneContract.maxFrameBytes)
    }

    /// A socket on another path of a pinned computer, such as a computer that keeps a copy answers a phone on.
    public func socket(at address: String, path: String, maxFrameBytes: Int) throws -> URLSessionWebSocketTask {
        let socket = session.webSocketTask(with: try JoinLink.url(address, path: path, websocket: true))
        socket.maximumMessageSize = maxFrameBytes
        socket.resume()
        return socket
    }

    public func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        switch challenge.protectionSpace.authenticationMethod {
        case NSURLAuthenticationMethodServerTrust:
            guard let trust = challenge.protectionSpace.serverTrust,
                  let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
                  let certificate = chain.first, PhoneIdentity.pin(of: certificate) == pin
            else {
                rejectedPin.withLock { $0 = true }
                completionHandler(.cancelAuthenticationChallenge, nil); return
            }
            // Deliberately trusts the paired public key, not the self-signed envelope's name/date.
            completionHandler(.useCredential, URLCredential(trust: trust))
        case NSURLAuthenticationMethodClientCertificate:
            completionHandler(.useCredential, URLCredential(identity: phone.identity,
                certificates: [phone.certificate], persistence: .forSession))
        default: completionHandler(.cancelAuthenticationChallenge, nil)
        }
    }

    public func urlSession(_ session: URLSession, task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
