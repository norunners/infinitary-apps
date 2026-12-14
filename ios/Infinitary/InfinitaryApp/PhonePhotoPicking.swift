import InfinitaryKit
import PhotosUI
import SwiftUI
import UIKit.UIGestureRecognizerSubclass
import UniformTypeIdentifiers

/// The photos a box takes from the library picker, in order, as far as its home takes them (`PhonePictureBudget`): the
/// message box, a card's field and a task's steer box share it. `failed` is the box's own words for a photo Photos did
/// not hand over; a photo past a whole set's budget is left out with the Mac's words for that budget, and the next one
/// is still weighed, as the Mac's box weighs a paste. Returns what to say under the box, or nil.
@MainActor func addPickedPhotos(_ items: [NSItemProvider], to photos: Binding<[PhonePhoto]>, sets: Bool,
                                failed: String) async -> String? {
    await addPhotos(items.map { item in { try await item.pickedPhotoBytes() } }, to: photos, sets: sets, failed: failed)
}

extension NSItemProvider {
    /// A chosen photo's bytes, read past Photos' own progress watch. Photos' item provider (`PUPhotosFileProviderItemProvider`)
    /// watches a load's file progress in its data, file and in-place file loads, and in `loadObject(ofClass:)` for UIImage
    /// and PHLivePhoto. It adds its observer on one queue and removes it on another when the read ends, so a read that
    /// ends before the observer is added ends the app with NSRangeException (INF-13217, on iOS 26.4 and 27.0 alike).
    /// SwiftUI's PhotosPicker items read through the data load. Photos passes `loadObject(ofClass:)` for any other class
    /// to Foundation, which reads the photo's data without those loads.
    @MainActor func pickedPhotoBytes() async throws -> Data? {
        try await withCheckedThrowingContinuation { reading in
            _ = loadObject(ofClass: PhonePickedPhoto.self) { photo, error in
                if let error { reading.resume(throwing: error) } else { reading.resume(returning: (photo as? PhonePickedPhoto)?.bytes) }
            }
        }
    }
}

/// A chosen photo's bytes as its item provider hands them over, in whichever image format Photos offers first.
final class PhonePickedPhoto: NSObject, NSItemProviderReading, Sendable {
    let bytes: Data
    private init(bytes: Data) { self.bytes = bytes }
    static var readableTypeIdentifiersForItemProvider: [String] { [UTType.image.identifier] }
    static func object(withItemProviderData data: Data, typeIdentifier: String) throws -> PhonePickedPhoto {
        PhonePickedPhoto(bytes: data)
    }
}

extension View {
    /// Photos' library picker for a box, open while `isPresented`: `pick` takes the chosen photos' item providers in the
    /// order chosen, or none when the captain cancels. A box reads them with `addPickedPhotos`, never through SwiftUI's
    /// PhotosPicker, whose items read only through Photos' watched loads (`pickedPhotoBytes`).
    func photoLibrary(isPresented: Binding<Bool>, maxSelectionCount: Int?,
                      pick: @escaping ([NSItemProvider]) -> Void) -> some View {
        sheet(isPresented: isPresented) {
            PhonePhotoLibrary(limit: maxSelectionCount) { items in
                isPresented.wrappedValue = false
                pick(items)
            }.ignoresSafeArea()
        }
    }
}

/// Photos' own picker of library images.
private struct PhonePhotoLibrary: UIViewControllerRepresentable {
    let limit: Int?
    let pick: ([NSItemProvider]) -> Void

    func makeUIViewController(context: Context) -> PHPickerViewController {
        var configuration = PHPickerConfiguration()
        configuration.filter = .images
        // The picker reads 0 as no limit, as PhotosPicker reads a nil maxSelectionCount.
        configuration.selectionLimit = limit ?? 0
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ picker: PHPickerViewController, context: Context) { context.coordinator.pick = pick }
    func makeCoordinator() -> Coordinator { Coordinator(pick: pick) }

    final class Coordinator: NSObject, PHPickerViewControllerDelegate {
        var pick: ([NSItemProvider]) -> Void
        init(pick: @escaping ([NSItemProvider]) -> Void) { self.pick = pick }
        func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
            pick(results.map(\.itemProvider))
        }
    }
}

/// Pictures pasted into a box, weighed as picked photos are.
@MainActor func addPastedPhotos(_ pictures: [Data], to photos: Binding<[PhonePhoto]>, sets: Bool,
                                failed: String) async -> String? {
    await addPhotos(pictures.map { bytes in { bytes } }, to: photos, sets: sets, failed: failed)
}

/// Each photo's bytes, read in order and only once the one before it was weighed, so a budget already spent reads no more.
@MainActor private func addPhotos(_ reads: [() async throws -> Data?], to photos: Binding<[PhonePhoto]>, sets: Bool,
                                  failed: String) async -> String? {
    var problem: String?
    for read in reads {
        guard PhonePictureBudget.hasRoom(held: photos.wrappedValue.map(\.data.count), sets: sets) else {
            return phonePicturesBudgetWords(sets: sets, failed: failed)
        }
        do {
            guard let bytes = try await read() else { throw PhoneError.refused(failed) }
            try Task.checkCancellation()
            let photo = try PhonePhoto(bytes: bytes)
            guard PhonePictureBudget.takes(photo.data.count, held: photos.wrappedValue.map(\.data.count), sets: sets) else {
                problem = phonePicturesBudgetWords(sets: sets, failed: failed)
                continue
            }
            photos.wrappedValue.append(photo)
        } catch is CancellationError { return problem }
        catch { problem = error.localizedDescription }
    }
    return problem
}

extension View {
    /// Paste in a box that takes photos. The box's text field pastes only words, so with a picture copied, such as a
    /// screenshot, its menu offered no Paste at all. While `enabled`, the field's own Paste, from its menu or Command-V,
    /// takes a copied picture too and hands its bytes to `take`; copied words still paste as words.
    func pastesPhotos(when enabled: Bool, _ take: @escaping ([Data]) -> Void) -> some View {
        background { PhonePicturePaste(enabled: enabled, take: take) }
    }
}

/// SwiftUI gives a text field no way to take a pasted picture before iOS 27 (`pasteDestination`), so this view, drawn
/// behind the field, reaches the UITextView SwiftUI draws the field with: a text view that starts editing inside this
/// view's frame is this box's field.
private struct PhonePicturePaste: UIViewRepresentable {
    let enabled: Bool
    let take: ([Data]) -> Void

    func makeUIView(context: Context) -> Catcher { Catcher() }
    func updateUIView(_ catcher: Catcher, context: Context) {
        catcher.relay.take = take
        catcher.relay.enabled = enabled
    }

    final class Catcher: UIView {
        let relay = PhonePictureRelay()
        private var watches: [NSObjectProtocol] = []

        override init(frame: CGRect) {
            super.init(frame: frame)
            isUserInteractionEnabled = false
        }
        @available(*, unavailable) required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            watches.forEach(NotificationCenter.default.removeObserver)
            watches = []
            guard let window else {
                relay.detach()
                return
            }
            watches.append(NotificationCenter.default.addObserver(forName: UITextView.textDidBeginEditingNotification,
                                                                  object: nil, queue: .main) { [weak self] note in
                let field = note.object as? UITextView
                MainActor.assumeIsolated { if let field { self?.claim(field) } }
            })
            // What was copied can change while the field keeps the keyboard: in this app, or in another one before the
            // captain comes back. A touch on the field reads it again too (`PhonePasteTouch`).
            for name in [UIPasteboard.changedNotification, UIApplication.didBecomeActiveNotification] {
                watches.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { self?.relay.offer() }
                })
            }
            // A field already editing when the box comes back, as after a tab away, started before this view listened.
            if let field = window.phoneFirstResponder() as? UITextView { claim(field) }
        }

        private func claim(_ field: UITextView) {
            guard let window, field.window === window, field.isEditable else { return }
            let center = field.convert(CGPoint(x: field.bounds.midX, y: field.bounds.midY), to: window)
            guard convert(bounds, to: window).contains(center) else { return }
            relay.attach(to: field)
        }
    }
}

/// The field's paste delegate: an item that is only a picture goes to the box, and anything else, words included, pastes
/// as the field always pasted it.
@MainActor final class PhonePictureRelay: NSObject, UITextPasteDelegate {
    var take: ([Data]) -> Void = { _ in }
    var enabled = false { didSet { if enabled != oldValue { offer() } } }
    private weak var field: UITextView?

    func attach(to field: UITextView) {
        self.field = field
        field.pasteDelegate = self
        // UIKit's text paste hands the delegate only the types the field's paste configuration names, so it names
        // pictures beside the words and links a text view takes; a copy, since the configuration may be shared.
        let configuration = field.pasteConfiguration?.copy() as? UIPasteConfiguration ?? UIPasteConfiguration(forAccepting: NSString.self)
        if !configuration.acceptableTypeIdentifiers.contains(UTType.image.identifier) {
            configuration.addAcceptableTypeIdentifiers([UTType.image.identifier])
            field.pasteConfiguration = configuration
        }
        if !(field.gestureRecognizers ?? []).contains(where: { $0 is PhonePasteTouch }) {
            field.addGestureRecognizer(PhonePasteTouch { [weak field] in
                guard let field, let relay = field.pasteDelegate as? PhonePictureRelay else { return }
                relay.offer()
            })
        }
        offer()
    }

    /// Hands the field back as SwiftUI made it, so a field this box no longer watches never takes a picture as text.
    func detach() {
        guard let field, field.pasteDelegate === self else { return }
        field.allowsEditingTextAttributes = false
        field.pasteDelegate = nil
        self.field = nil
    }

    /// A UITextView offers Paste for a copied picture only while it allows text attributes, which also puts Format in its
    /// menu and keeps the styles of pasted words. So the field allows them only while the box takes photos and what was
    /// copied holds pictures and no words or link, read by UIPasteboard's checks that ask the captain nothing.
    func offer() {
        guard let field, field.pasteDelegate === self else { return }
        let pasteboard = UIPasteboard.general
        let pictures = enabled && pasteboard.hasImages && !pasteboard.hasStrings && !pasteboard.hasURLs
        if field.allowsEditingTextAttributes != pictures { field.allowsEditingTextAttributes = pictures }
    }

    func textPasteConfigurationSupporting(_ textPasteConfigurationSupporting: any UITextPasteConfigurationSupporting,
                                          transform item: UITextPasteItem) {
        let provider = item.itemProvider
        let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
        guard enabled, let picture = types.first(where: { $0.conforms(to: .image) }),
              !types.contains(where: { $0.conforms(to: .text) || $0.conforms(to: .url) }) else {
            item.setDefaultResult()
            return
        }
        let pending = PendingPaste(item: item)
        provider.loadDataRepresentation(forTypeIdentifier: picture.identifier) { [weak self] data, _ in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    if let data { self?.take([data]) }
                    pending.item.setNoResult()
                }
            }
        }
    }
}

/// The paste item a picture's load finishes, which the load hands back to the main queue before it touches it.
private struct PendingPaste: @unchecked Sendable { let item: UITextPasteItem }

/// Says when a finger goes down on the field, before the field's menu opens from that touch. It only watches: it fails at
/// once, never delays or cancels a touch, and lets every other gesture go on beside it.
private final class PhonePasteTouch: UIGestureRecognizer, UIGestureRecognizerDelegate {
    private let down: () -> Void

    init(down: @escaping () -> Void) {
        self.down = down
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
        delegate = self
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        down()
        state = .failed
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
}

/// The words for a photo a box has no room for: the whole set's budget, in the Mac's words, where the home takes one.
@MainActor func phonePicturesBudgetWords(sets: Bool, failed: String) -> String {
    sets ? PhoneMessages.composerPicturesBudget(max: (PhoneLimits.messagePictures / (1024 * 1024)).formatted()) : failed
}

/// A box's photos as removable chips in one row that scrolls sideways, as the message box draws them.
struct PhonePhotoChips: View {
    @Binding var photos: [PhonePhoto]
    let identifier: String
    var body: some View {
        ScrollView(.horizontal) {
            HStack {
                ForEach(photos) { photo in
                    Button { photos.removeAll { $0.id == photo.id } } label: {
                        Image(uiImage: photo.image).resizable().scaledToFill()
                            .frame(width: 44, height: 44).clipped()
                            .overlay(alignment: .topTrailing) { Image(systemName: "xmark.circle.fill").foregroundStyle(PhoneTheme.text, PhoneTheme.surface) }
                    }.accessibilityLabel(PhoneMessages.phoneCommonRemovePhoto()).accessibilityIdentifier(identifier)
                }
            }
        }
    }
}
