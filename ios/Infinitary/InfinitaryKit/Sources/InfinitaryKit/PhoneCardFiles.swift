import CryptoKit
import Foundation

/// A file for the captain a card carries (docs/card-authoring.md, "Files for the captain"), as the phone reads the
/// card's reference: never the bytes, which move only when Open is pressed (docs/ios.md, "Files on a card").
public struct PhoneCardFile: Equatable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let bytes: Int
    public let sha256: String

    public init(id: String, name: String, bytes: Int, sha256: String) {
        self.id = id; self.name = name; self.bytes = bytes; self.sha256 = sha256
    }

    /// A reference the computer's `cardFileSchema` would keep; anything else draws no row.
    public init?(_ value: PhoneJSON) {
        guard let id = value["id"].text, !id.isEmpty, let name = value["name"].text, !name.isEmpty,
              let size = value["bytes"].numeric, size >= 1, size == size.rounded(), size <= Double(Int.max),
              let sha256 = value["sha256"].text, sha256.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil
        else { return nil }
        self.init(id: id, name: name, bytes: Int(size), sha256: sha256)
    }

    public static func list(_ value: PhoneJSON) -> [PhoneCardFile] { value.list.compactMap(PhoneCardFile.init) }
}

/// A file the captain's own panel's background work kept for its pages to show (docs/personal-panels.md, "Files a panel
/// shows"), which the panel names only by its id: the computer's first piece of it says its name, size and sha256, which
/// every later piece and the whole file must then match (docs/ios.md, "Files a panel shows").
public enum PhonePanelKeptFile {
    /// `PANEL_KEPT_FILE_ID` (src/shared/personal/keptFiles.ts): the first half of the file's sha256.
    public static func isID(_ id: String) -> Bool { id.range(of: "^[0-9a-f]{32}$", options: .regularExpression) != nil }

    /// The file a first piece names, or nil when it is not the start of the file asked for: a piece at another offset, a
    /// reference a card's would not pass, or a sha256 that does not begin with the id.
    public static func file(_ id: String, first: PhoneJSON) -> PhoneCardFile? {
        guard isID(id), first["offset"].numeric == 0,
              let file = PhoneCardFile(.object(["id": .string(id), "name": first["name"], "bytes": first["bytes"],
                                                "sha256": first["sha256"]])),
              file.sha256.hasPrefix(id)
        else { return nil }
        return file
    }
}

/// The size words a file row shows, "48 KB" or "1.2 GB" (`fileSizeWords`, src/shared/attachments.ts).
public enum PhoneFileSize {
    public static func words(_ bytes: Int) -> String {
        if bytes < 1024 { return "\(bytes) B" }
        if bytes < 1024 * 1024 { return "\(max(1, Int((Double(bytes) / 1024).rounded()))) KB" }
        if bytes < 1024 * 1024 * 1024 { return String(format: "%.1f MB", Double(bytes) / (1024 * 1024)) }
        return String(format: "%.1f GB", Double(bytes) / (1024 * 1024 * 1024))
    }
}

/// Where an opened file's copy waits while its viewer shows it: one folder per open inside `root`, in the app's
/// temporary folder (the captain's while-open answer on INF-7850). Nothing else is ever written there, so a start
/// removes the whole of it, a copy the app was closed over included.
public struct PhoneCardFileStore: Sendable {
    public let root: URL

    public init(root: URL) { self.root = root }

    public static let shared = PhoneCardFileStore(
        root: FileManager.default.temporaryDirectory.appendingPathComponent("card-files", isDirectory: true))

    /// At each start: every copy a viewer left.
    public func sweep() { try? FileManager.default.removeItem(at: root) }

    /// When the viewer closes: the copy and its folder.
    public func remove(_ copy: URL) {
        let folder = copy.deletingLastPathComponent().standardizedFileURL
        guard folder.deletingLastPathComponent().path == root.standardizedFileURL.path else { return }
        try? FileManager.default.removeItem(at: folder)
    }

    /// The name a copy takes: its own last part, without control characters or a leading dot (`downloadsName`,
    /// src/core/files/downloadsSave.ts), so a name never reaches outside its folder.
    public static func copyName(_ name: String) -> String {
        let last = name.replacingOccurrences(of: "\\", with: "/").split(separator: "/", omittingEmptySubsequences: true).last
            .map(String.init) ?? ""
        let plain = String(last.unicodeScalars.filter { $0.value >= 0x20 && $0.value != 0x7f })
        // Leading spaces and dots go together, so ". .." can never become "..".
        let trimmed = plain.drop { $0 == "." || $0.isWhitespace }.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "file" : trimmed
    }
}

/// Why an open stopped before the file arrived whole.
public enum PhoneCardFileRefusal: LocalizedError, Equatable, Sendable {
    /// A piece or the whole file did not match the card's reference, or, for a panel's kept file, what its first piece
    /// named.
    case mismatch
    /// Larger than the most a card may carry (`CARD_FILES_PARAM`'s 1 GB, src/core/pi/cardTool.ts).
    case tooLarge
    public var errorDescription: String? {
        switch self {
        case .mismatch: PhoneMessages.phoneCardFileMismatch()
        case .tooLarge: PhoneMessages.phoneCardFileTooLarge()
        }
    }

    /// Why a panel's kept file stopped: a mismatch is with what the panel kept, never with a card.
    static func panelWords(_ error: Error) -> String {
        (error as? PhoneCardFileRefusal) == .mismatch ? PhoneMessages.phonePanelFileMismatch() : error.localizedDescription
    }
}

/// Opening a card's file: it is read from the computer a piece of 1 MB at a time (`inf:cards:file`, the read the
/// desktop's Save makes), each piece checked against the card's reference, into a part file in a folder of its own;
/// only once its sha256 matches does it take its name. A refusal, a mismatch or Cancel leaves nothing behind. A panel's
/// kept file comes the same way through `inf:plugins:kept-file`, checked against the size and sha256 its first piece
/// names.
public enum PhoneCardFileFetch {
    /// `CARD_FILE_PIECE_BYTES` (src/shared/cardFiles.ts): the most one answer carries.
    public static let pieceBytes = 1024 * 1024
    public static let largest = 1024 * 1024 * 1024

    /// `read` asks the computer for the piece at an offset; `progress` hears the bytes checked so far.
    public static func fetch(
        _ file: PhoneCardFile, into store: PhoneCardFileStore,
        read: @Sendable (Int) async throws -> PhoneJSON,
        progress: @Sendable (Int) async -> Void
    ) async throws -> URL {
        guard file.bytes <= largest else { throw PhoneCardFileRefusal.tooLarge }
        let manager = FileManager.default
        let folder = store.root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try manager.createDirectory(at: folder, withIntermediateDirectories: true, attributes: protection)
        do {
            let part = folder.appendingPathComponent(".part")
            guard manager.createFile(atPath: part.path, contents: nil, attributes: protection) else {
                throw CocoaError(.fileWriteUnknown)
            }
            let handle = try FileHandle(forWritingTo: part)
            var hash = SHA256()
            var written = 0
            do {
                while written < file.bytes {
                    try Task.checkCancellation()
                    let answer = try await read(written)
                    try Task.checkCancellation()
                    guard answer["offset"].numeric == Double(written), answer["bytes"].numeric == Double(file.bytes),
                          answer["sha256"].text == file.sha256,
                          let data = Data(base64Encoded: answer["data"].text ?? ""), !data.isEmpty,
                          data.count <= pieceBytes, written + data.count <= file.bytes
                    else { throw PhoneCardFileRefusal.mismatch }
                    try handle.write(contentsOf: data)
                    hash.update(data: data)
                    written += data.count
                    await progress(written)
                }
                try handle.close()
            } catch {
                try? handle.close()
                throw error
            }
            let digest = hash.finalize().map { String(format: "%02x", $0) }.joined()
            guard digest == file.sha256 else { throw PhoneCardFileRefusal.mismatch }
            let copy = folder.appendingPathComponent(PhoneCardFileStore.copyName(file.name))
            try manager.moveItem(at: part, to: copy)
            return copy
        } catch {
            try? manager.removeItem(at: folder)
            throw error
        }
    }

    /// Protected while the phone is locked, except a file still open, so a read the lock interrupts can finish.
    private static var protection: [FileAttributeKey: Any]? {
        #if os(iOS)
        [.protectionKey: FileProtectionType.completeUnlessOpen]
        #else
        nil
        #endif
    }
}

/// The one open a card's rows, or a panel's page through `startKept`, run at a time, why each file last failed, and the
/// copy the viewer shows (docs/ios.md, "Files on a card" and "Files a panel shows"). The copy goes when the viewer
/// closes (`shown` set to nil) and, with the read, when the rows or page that own this go: a card revised, answered or
/// removed takes its rows away without its viewer closing.
@MainActor @Observable public final class PhoneCardFileOpening {
    public private(set) var reading: (id: String, received: Int)?
    public private(set) var failures: [String: String] = [:]
    /// The id of the panel's kept file last asked for (`startKept`), whose strip shows under the panel from the press.
    public private(set) var keptID: String?
    /// That file once its first piece named it; nil while the first piece is on its way, and on a card's rows.
    public private(set) var kept: PhoneCardFile?
    /// The viewer's binding: its close sets nil, which removes the copy it showed.
    public var shown: URL? {
        didSet {
            guard let oldValue, oldValue != shown else { return }
            store.remove(oldValue)
            if leftovers.copy == oldValue { leftovers.copy = nil }
        }
    }
    @ObservationIgnored private let store: PhoneCardFileStore
    @ObservationIgnored private let leftovers: PhoneCardFileLeftovers

    public init(store: PhoneCardFileStore = .shared) {
        self.store = store
        leftovers = PhoneCardFileLeftovers(store: store)
    }

    /// The running read, for a test to await.
    var pending: Task<Void, Never>? { leftovers.fetch }

    /// `read` asks the computer for the piece of `file` at an offset (`inf:cards:file`).
    public func start(_ file: PhoneCardFile, read: @escaping @Sendable (Int) async throws -> PhoneJSON) {
        begin(file.id, words: { $0.localizedDescription }) { (file, read) }
    }

    /// A panel's `files.show` (docs/ios.md, "Files a panel shows"): `read` asks the computer for the piece of the kept
    /// file `id` at an offset (`inf:plugins:kept-file`). From the press the strip waits with Cancel, since a read waits
    /// for the computer to be in reach; the first piece names the file, and the read goes on from it as a card's does.
    /// `answer` hears true once that piece names the file asked for, and false when one already reads or shows, or
    /// Cancel, the page going, a refusal or a piece that is not that file stopped it first. It is a callback, never an
    /// await, so a page that goes while the computer is out of reach takes this, and the read, with it.
    public func startKept(_ id: String, read: @escaping @Sendable (Int) async throws -> PhoneJSON,
                          answer: @escaping @MainActor (Bool) -> Void) {
        guard reading == nil, shown == nil, PhonePanelKeptFile.isID(id) else { answer(false); return }
        keptID = id; kept = nil
        begin(id, words: PhoneCardFileRefusal.panelWords, answer: answer) { [weak self] in
            let first = try await read(0)
            guard let file = PhonePanelKeptFile.file(id, first: first) else { throw PhoneCardFileRefusal.mismatch }
            await self?.named(file)
            return (file, { offset in offset == 0 ? first : try await read(offset) })
        }
    }

    /// `name` finds the file and how to read it; `answer` hears, once, whether it did. The whole of it runs in the one
    /// read Cancel and the owner's going stop.
    private func begin(_ id: String, words: @escaping @Sendable (Error) -> String,
                       answer: @escaping @MainActor (Bool) -> Void = { _ in },
                       name: @escaping @Sendable () async throws -> (PhoneCardFile, @Sendable (Int) async throws -> PhoneJSON)) {
        let store = store
        failures[id] = nil
        reading = (id, 0)
        leftovers.fetch = Task { [weak self] in
            var answered = false
            defer { if !answered { answer(false) } }
            do {
                let (file, read) = try await name()
                try Task.checkCancellation()
                answered = true; answer(true)
                let copy = try await PhoneCardFileFetch.fetch(file, into: store, read: read, progress: { [weak self] received in
                    await self?.heard(file.id, received)
                })
                // Cancel may land after the last piece: the copy it no longer wants goes at once.
                guard !Task.isCancelled, let self else { store.remove(copy); return }
                reading = nil; leftovers.fetch = nil
                leftovers.copy = copy
                shown = copy
            } catch {
                guard !Task.isCancelled, let self else { return }
                reading = nil; leftovers.fetch = nil
                failures[id] = words(error)
            }
        }
    }

    private func named(_ file: PhoneCardFile) {
        if keptID == file.id { kept = file }
    }

    public func cancel() {
        leftovers.fetch?.cancel(); leftovers.fetch = nil
        reading = nil
    }

    private func heard(_ id: String, _ received: Int) {
        if reading?.id == id { reading = (id, received) }
    }
}

/// What an open leaves behind, ended with its owner: the read stops and the copy goes.
private final class PhoneCardFileLeftovers {
    let store: PhoneCardFileStore
    var fetch: Task<Void, Never>?
    var copy: URL?
    init(store: PhoneCardFileStore) { self.store = store }
    deinit {
        fetch?.cancel()
        if let copy { store.remove(copy) }
    }
}
