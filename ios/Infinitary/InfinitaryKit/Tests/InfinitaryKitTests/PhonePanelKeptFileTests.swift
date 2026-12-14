import CryptoKit
import Foundation
import Testing
@testable import InfinitaryKit

/// INF-9687's plan, part panel-files-phone, as the captain approved it: on the phone a panel's `files.show` reads the
/// file its background work kept a piece of 1 MB at a time through `inf:plugins:kept-file`, checked against the size and
/// sha256 the computer's first piece names, and keeps the copy only while the system viewer shows it.
struct PhonePanelKeptFileTests {
    /// A harbour report a panel's server might keep: a PDF whose one page lists a season of tide readings, long enough
    /// to arrive in three pieces.
    private static let report: Data = {
        var lines = ""
        var reading = 0
        while lines.utf8.count < 2_400_000 {
            let day = String(format: "2026-%02d-%02d", reading / 112 % 12 + 1, reading / 4 % 28 + 1)
            lines += "72 \(700 - reading % 50 * 12) Td (\(day) \(["04:12", "10:27", "16:40", "22:55"][reading % 4]) 4.31 m) Tj\n"
            reading += 1
        }
        let stream = "BT /F1 9 Tf\n\(lines)ET"
        return Data("%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Length \(stream.utf8.count) >>\nstream\n\(stream)\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n".utf8)
    }()
    private static let name = "harbour-tides.pdf"

    private static func sha256(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
    /// `context.files.keep`'s id: the first half of the file's sha256 (src/shared/personal/keptFiles.ts).
    private static let id = String(sha256(report).prefix(32))

    /// The computer's answer to `inf:plugins:kept-file` (`PanelKeptFiles.piece`): the kept file's name, size and sha256,
    /// the offset asked and at most 1 MB from it, base64.
    private static func piece(_ data: Data, at offset: Int, sha256: String? = nil) -> PhoneJSON {
        let end = min(data.count, offset + 1024 * 1024)
        return .object([
            "name": .string(name), "bytes": .number(Double(data.count)), "sha256": .string(sha256 ?? Self.sha256(data)),
            "offset": .number(Double(offset)), "data": .string(data.subdata(in: offset..<end).base64EncodedString()),
        ])
    }

    private func scratchStore() -> PhoneCardFileStore {
        PhoneCardFileStore(root: FileManager.default.temporaryDirectory
            .appendingPathComponent("phone-panel-files-tests-\(UUID().uuidString)", isDirectory: true))
    }

    private func leftovers(_ store: PhoneCardFileStore) -> [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: store.root.path)) ?? []
    }

    /// The page's `files.show`: what `startKept` answers it.
    @MainActor private func show(_ opening: PhoneCardFileOpening, _ id: String = Self.id,
                                 read: @escaping @Sendable (Int) async throws -> PhoneJSON) async -> Bool {
        await withCheckedContinuation { answered in opening.startKept(id, read: read) { answered.resume(returning: $0) } }
    }

    private actor Asked {
        var offsets: [Int] = []
        func add(_ offset: Int) { offsets.append(offset) }
    }

    @Test @MainActor func aShownFileArrivesWholeAndGoesWhenTheViewerCloses() async throws {
        let store = scratchStore()
        defer { store.sweep() }
        let asked = Asked()
        let opening = PhoneCardFileOpening(store: store)
        let started = await show(opening) { offset in
            await asked.add(offset)
            return Self.piece(Self.report, at: offset)
        }
        #expect(started)
        #expect(opening.kept == PhoneCardFile(id: Self.id, name: Self.name, bytes: Self.report.count, sha256: Self.sha256(Self.report)))
        await opening.pending?.value
        let copy = try #require(opening.shown)
        #expect(copy.lastPathComponent == Self.name)
        #expect(try Data(contentsOf: copy) == Self.report)
        // The first piece names the file and is kept: each piece is asked once.
        #expect(await asked.offsets == [0, 1_048_576, 2_097_152])
        opening.shown = nil
        #expect(leftovers(store).isEmpty)
    }

    @Test @MainActor func aFirstPieceOfAnotherFileOpensNothing() async throws {
        let store = scratchStore()
        defer { store.sweep() }
        let other = Data("%PDF-1.4\n% another report\n".utf8)
        let asked = Asked()
        let opening = PhoneCardFileOpening(store: store)
        let started = await show(opening) { offset in
            await asked.add(offset)
            return Self.piece(other, at: offset)
        }
        #expect(!started)
        #expect(await asked.offsets == [0])
        #expect(opening.kept == nil && opening.reading == nil && opening.shown == nil)
        #expect(opening.failures[Self.id] == PhoneMessages.phonePanelFileMismatch())
        #expect(leftovers(store).isEmpty)
    }

    /// The strip showed from the press, so a refused first piece leaves the computer's words under it.
    @Test @MainActor func aRefusedFirstPieceSaysWhyAndOpensNothing() async throws {
        let store = scratchStore()
        defer { store.sweep() }
        let opening = PhoneCardFileOpening(store: store)
        let started = await show(opening) { _ in throw PhoneError.refused("This panel keeps no such file.") }
        #expect(!started)
        #expect(opening.kept == nil && opening.reading == nil && opening.shown == nil)
        #expect(opening.failures[Self.id] == "This panel keeps no such file.")
        #expect(leftovers(store).isEmpty)
    }

    /// The captain's answer to the review of this part: with the computer out of reach, the strip shows from the press
    /// with Cancel, and Cancel stops the wait and answers the page no.
    @Test(.timeLimit(.minutes(1))) @MainActor func aShowWhileTheComputerIsOutOfReachWaitsWithCancel() async throws {
        let store = scratchStore()
        defer { store.sweep() }
        let (answers, answer) = AsyncStream<Bool>.makeStream()
        let (asked, ask) = AsyncStream<Void>.makeStream()
        let opening = PhoneCardFileOpening(store: store)
        opening.startKept(Self.id, read: { _ in
            ask.yield()
            // Out of reach for longer than the test may run: only Cancel or the page going ends the wait.
            try await Task.sleep(for: .seconds(3600))
            return .null
        }, answer: { answer.yield($0) })
        #expect(opening.keptID == Self.id && opening.kept == nil)
        #expect(opening.reading?.id == Self.id && opening.reading?.received == 0)
        for await _ in asked { break }
        opening.cancel()
        var heard: [Bool] = []
        for await started in answers { heard.append(started); break }
        #expect(heard == [false])
        #expect(opening.reading == nil && opening.shown == nil && opening.failures.isEmpty)
        #expect(leftovers(store).isEmpty)
    }

    /// A page that goes while its show waits takes the read with it, and the page hears no.
    @Test(.timeLimit(.minutes(1))) @MainActor func aPageThatGoesWhileItsShowWaitsStopsTheRead() async throws {
        let store = scratchStore()
        defer { store.sweep() }
        let (answers, answer) = AsyncStream<Bool>.makeStream()
        let (asked, ask) = AsyncStream<Void>.makeStream()
        var opening: PhoneCardFileOpening? = PhoneCardFileOpening(store: store)
        weak var gone = opening
        opening?.startKept(Self.id, read: { _ in
            ask.yield()
            // Out of reach for longer than the test may run: only Cancel or the page going ends the wait.
            try await Task.sleep(for: .seconds(3600))
            return .null
        }, answer: { answer.yield($0) })
        for await _ in asked { break }
        opening = nil
        var heard: [Bool] = []
        for await started in answers { heard.append(started); break }
        #expect(heard == [false])
        #expect(gone == nil)
        #expect(leftovers(store).isEmpty)
    }

    @Test @MainActor func anIdThatIsNotAKeptFilesIsNeverAsked() async throws {
        let opening = PhoneCardFileOpening(store: scratchStore())
        for id in ["", "../reports", Self.id.uppercased(), String(Self.id.dropLast()), Self.sha256(Self.report)] {
            let started = await show(opening, id) { _ in
                Issue.record("\(id) was asked for")
                return .null
            }
            #expect(!started)
        }
    }

    @Test @MainActor func aSecondShowWhileOneReadsAnswersNo() async throws {
        let store = scratchStore()
        defer { store.sweep() }
        let (held, hold) = AsyncStream<Void>.makeStream()
        let opening = PhoneCardFileOpening(store: store)
        let started = await show(opening) { offset in
            if offset > 0 { hold.yield(); try await Task.sleep(for: .seconds(60)) }
            return Self.piece(Self.report, at: offset)
        }
        #expect(started)
        let read = try #require(opening.pending)
        for await _ in held { break }
        let second = await show(opening) { offset in Self.piece(Self.report, at: offset) }
        #expect(!second)
        #expect(opening.reading?.received == 1_048_576)
        opening.cancel()
        await read.value
        #expect(opening.shown == nil && opening.failures.isEmpty)
        #expect(leftovers(store).isEmpty)
    }

    @Test @MainActor func aLaterMismatchSaysThePanelsFileNotACard() async throws {
        let store = scratchStore()
        defer { store.sweep() }
        var changed = Self.report
        changed[changed.count - 10] = UInt8(ascii: "9")
        let sent = changed
        let opening = PhoneCardFileOpening(store: store)
        let started = await show(opening) { offset in Self.piece(sent, at: offset, sha256: Self.sha256(Self.report)) }
        #expect(started)
        await opening.pending?.value
        #expect(opening.failures[Self.id] == PhoneMessages.phonePanelFileMismatch())
        #expect(opening.failures[Self.id] != PhoneMessages.phoneCardFileMismatch())
        #expect(opening.shown == nil)
        #expect(leftovers(store).isEmpty)
    }

    private enum Fault: CaseIterable, Sendable { case offset, size, sha256, byte, empty, overlong }

    /// `answer`, the true piece at `offset`, with one `fault` the computer could answer instead.
    private static func faulted(_ fault: Fault, _ answer: PhoneJSON, at offset: Int) -> PhoneJSON {
        guard case .object(var fields) = answer else { return answer }
        switch fault {
        case .offset: fields["offset"] = .number(Double(offset + 1))
        case .size: fields["bytes"] = .number(Double(report.count - 1))
        case .sha256: fields["sha256"] = .string(id + String(repeating: "0", count: 32))
        case .byte:
            var bytes = Data(base64Encoded: fields["data"]?.text ?? "") ?? Data()
            bytes[bytes.startIndex] ^= 0x01
            fields["data"] = .string(bytes.base64EncodedString())
        case .empty: fields["data"] = .string("")
        case .overlong:
            fields["data"] = .string(report.subdata(in: offset..<min(report.count, offset + 1024 * 1024 + 1)).base64EncodedString())
        }
        return .object(fields)
    }

    /// Formal verification, bounded check. The rule: a copy the viewer shows for a panel holds exactly the bytes whose
    /// sha256 begins with the id the panel asked for; any piece the computer answers out of place, oversize, empty, of
    /// another size or sha256, or with a byte changed leaves no copy. Every fault kind below at every one of the three
    /// pieces, one at a time, on the real `startKept` and its read.
    @Test @MainActor func everySingleFaultAtEveryPieceLeavesNoCopy() async throws {
        let report = Self.report, sha = Self.sha256(report)
        var cases = 0
        for fault in Fault.allCases {
            for faultAt in [0, 1_048_576, 2_097_152] {
                // The last piece holds fewer than 1 MB: one more byte from it is the file's end, not an overlong piece.
                if fault == .overlong && faultAt == 2_097_152 { continue }
                let store = scratchStore()
                defer { store.sweep() }
                let opening = PhoneCardFileOpening(store: store)
                let started = await show(opening) { offset in
                    let answer = Self.piece(report, at: offset, sha256: sha)
                    return offset == faultAt ? Self.faulted(fault, answer, at: offset) : answer
                }
                await opening.pending?.value
                #expect(opening.shown == nil, "\(fault) at \(faultAt) showed a copy")
                // A first piece at another offset names no file; every other fault stops the read after it named one,
                // since later pieces and the whole file are checked against what it named. Each says the panel's words.
                #expect(started == !(faultAt == 0 && fault == .offset), "\(fault) at \(faultAt) answered \(started)")
                #expect(opening.failures[Self.id] == PhoneMessages.phonePanelFileMismatch(), "\(fault) at \(faultAt)")
                #expect(leftovers(store).isEmpty, "\(fault) at \(faultAt) left a copy")
                cases += 1
            }
        }
        #expect(cases == 17)
    }
}
