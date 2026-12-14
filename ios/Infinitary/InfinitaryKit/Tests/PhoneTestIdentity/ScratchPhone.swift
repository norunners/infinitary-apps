import CryptoKit
import Foundation
import Security
@testable import InfinitaryKit

/// A phone identity for checks that run on the Mac: the one thing a Mac cannot keep as a phone does. It is a throwaway
/// P-256 key and its certificate, made once for the process and read with `kSecImportToMemoryOnly`, so it is kept in
/// memory and never in the Mac's keychain.
@MainActor public enum ScratchPhone {
    private static var made: PhoneIdentity?

    public static func identity() throws -> PhoneIdentity {
        if let made { return made }
        let phone = try another()
        made = phone
        return phone
    }

    /// A new throwaway identity on every call, such as for two computers that must not share a key.
    public static func another() throws -> PhoneIdentity {
        // The Mac's own openssl (LibreSSL) writes a private key into the bundle without its leading zero bytes, and
        // SecPKCS12Import drops a P-256 key shorter than 32 bytes yet still returns success, with no identity. One key
        // in 256 starts with a zero byte, so the bundle takes only a key that does not.
        var key = P256.Signing.PrivateKey()
        while key.rawRepresentation.first == 0 { key = P256.Signing.PrivateKey() }
        let certificate = try PhoneIdentity.certificate(key: key)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("infinitary-scratch-phone-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let der = SecCertificateCopyData(certificate) as Data
        let pem = "-----BEGIN CERTIFICATE-----\n\(der.base64EncodedString(options: .lineLength64Characters))\n-----END CERTIFICATE-----\n"
        try key.pemRepresentation.write(to: folder.appendingPathComponent("key.pem"), atomically: true, encoding: .utf8)
        try pem.write(to: folder.appendingPathComponent("certificate.pem"), atomically: true, encoding: .utf8)
        // Security has no PKCS #12 writer, so openssl bundles the two; the bundle's passphrase rides its environment.
        let passphrase = UUID().uuidString
        let bundle = Process()
        bundle.executableURL = URL(fileURLWithPath: "/usr/bin/openssl")
        bundle.currentDirectoryURL = folder
        bundle.arguments = ["pkcs12", "-export", "-inkey", "key.pem", "-in", "certificate.pem", "-out", "phone.p12",
                            "-passout", "env:SCRATCH_PHONE_PASSPHRASE"]
        bundle.environment = ["SCRATCH_PHONE_PASSPHRASE": passphrase]
        try bundle.run()
        bundle.waitUntilExit()
        guard bundle.terminationStatus == 0 else { throw PhoneError.refused("openssl could not bundle the test phone's identity") }
        let p12 = try Data(contentsOf: folder.appendingPathComponent("phone.p12"))
        var items: CFArray?
        let status = SecPKCS12Import(p12 as CFData, [kSecImportExportPassphrase as String: passphrase,
                                                     kSecImportToMemoryOnly as String: true] as CFDictionary, &items)
        guard status == errSecSuccess, let item = (items as? [[String: Any]])?.first,
              let found = item[kSecImportItemIdentity as String] else { throw PhoneError.refused("The test phone's identity was not read: \(status)") }
        let identity = found as! SecIdentity
        var read: SecCertificate?
        guard SecIdentityCopyCertificate(identity, &read) == errSecSuccess, let read else { throw PhoneError.refused("The test phone's identity has no certificate") }
        return PhoneIdentity(identity: identity, certificate: read)
    }
}
