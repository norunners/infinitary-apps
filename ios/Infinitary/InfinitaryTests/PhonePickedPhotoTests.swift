import Photos
import SwiftUI
import UniformTypeIdentifiers
import XCTest
@testable import Infinitary

/// INF-13217: adding a library photo to a card's field ended the iPhone app inside Photos' own code (phone run
/// 49214976038, NSRangeException from `-[PUPhotosFileProviderItemProvider _completeProgressWithUUID:success:...]`).
/// Photos' item provider watches a load's file progress in its data, file and in-place file loads, and in
/// `loadObject(ofClass:)` for UIImage and PHLivePhoto, and that watch can remove its observer before adding it. A box
/// reads a chosen photo past every one of those loads, and the photo still joins the box.
@MainActor final class PhonePickedPhotoTests: XCTestCase {
    /// An item provider shaped as Photos' own: each load Photos watches is noted, then runs as Foundation's does.
    private final class PhotosShapedProvider: NSItemProvider, @unchecked Sendable {
        private let lock = NSLock()
        private var noted: [String] = []
        var watchedLoads: [String] { lock.withLock { noted } }
        private func note(_ load: String) { lock.withLock { noted.append(load) } }

        override func loadDataRepresentation(forTypeIdentifier typeIdentifier: String,
                                             completionHandler: @escaping @Sendable (Data?, (any Error)?) -> Void) -> Progress {
            note("data \(typeIdentifier)")
            return super.loadDataRepresentation(forTypeIdentifier: typeIdentifier, completionHandler: completionHandler)
        }

        override func loadFileRepresentation(forTypeIdentifier typeIdentifier: String,
                                             completionHandler: @escaping @Sendable (URL?, (any Error)?) -> Void) -> Progress {
            note("file \(typeIdentifier)")
            return super.loadFileRepresentation(forTypeIdentifier: typeIdentifier, completionHandler: completionHandler)
        }

        override func loadInPlaceFileRepresentation(forTypeIdentifier typeIdentifier: String,
                                                    completionHandler: @escaping @Sendable (URL?, Bool, (any Error)?) -> Void) -> Progress {
            note("in-place file \(typeIdentifier)")
            return super.loadInPlaceFileRepresentation(forTypeIdentifier: typeIdentifier, completionHandler: completionHandler)
        }

        override func loadObject(ofClass aClass: any NSItemProviderReading.Type,
                                 completionHandler: @escaping @Sendable ((any NSItemProviderReading)?, (any Error)?) -> Void) -> Progress {
            if [ObjectIdentifier(UIImage.self), ObjectIdentifier(PHLivePhoto.self)].contains(ObjectIdentifier(aClass)) {
                note("object \(aClass)")
            }
            return super.loadObject(ofClass: aClass, completionHandler: completionHandler)
        }
    }

    @MainActor private final class Box { var photos: [PhonePhoto] = [] }

    /// A real JPEG the size of a phone camera's photo, 4,032 by 3,024 pixels.
    private static let photo: Data = {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let size = CGSize(width: 4_032, height: 3_024)
        return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.9) { context in
            UIColor.systemTeal.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            UIColor.systemOrange.setFill()
            context.fill(CGRect(x: 1_000, y: 800, width: 2_000, height: 1_400))
        }
    }()

    func testAChosenPhotoJoinsItsBoxWithoutTheLoadsPhotosWatches() async throws {
        let provider = PhotosShapedProvider()
        provider.registerDataRepresentation(forTypeIdentifier: UTType.jpeg.identifier, visibility: .all) { done in
            done(Self.photo, nil)
            return nil
        }
        let box = Box()
        let words = await addPickedPhotos([provider], to: Binding(get: { box.photos }, set: { box.photos = $0 }), sets: true,
                                          failed: "The photo was not added")
        XCTAssertNil(words)
        XCTAssertEqual(box.photos.count, 1, "The chosen photo joins the box")
        XCTAssertEqual(provider.watchedLoads, [], "The photo was read through a load Photos watches")
    }
}
