import InfinitaryKit
import QuickLook
import SwiftUI

/// A file the captain's own panel showed with `files.show` (docs/ios.md, "Files a panel shows"), under the panel's page on
/// the Panels tab or its card on Home: from the press, a line waiting for the computer and Cancel; while the computer
/// sends it, a card file row's line, progress bar and Cancel; once it arrived whole, the system viewer, whose Share
/// hands it on and whose close removes the copy; if it stopped, why on a line under the file's name and size, or under
/// the label alone when it stopped before the first piece named the file, until the panel shows a file again.
struct PhonePanelFileStrip: View {
    let opening: PhoneCardFileOpening

    var body: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            if let id = opening.keptID {
                let received = opening.reading?.id == id ? opening.reading?.received : nil
                let failure = opening.failures[id]
                if received != nil || failure != nil { row(opening.kept, received: received, failure: failure) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // The binding holds the opening weakly, as a card's rows do: the viewer may outlive the page that owns the copy.
        .quickLookPreview(Binding(
            get: { [weak opening] in opening?.shown },
            set: { [weak opening] in opening?.shown = $0 }))
    }

    /// `file` is nil until the first piece names it.
    private func row(_ file: PhoneCardFile?, received: Int?, failure: String?) -> some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            HStack(spacing: PhoneTheme.space3) {
                Text(PhoneMessages.cardFileLabel()).textCase(.uppercase).font(PhoneFont.micro).tracking(PhoneFont.labelTracking)
                    .foregroundStyle(PhoneTheme.secondary).fixedSize()
                if let file {
                    let size = received.map {
                        PhoneMessages.phoneCardFileProgress(received: PhoneFileSize.words($0), total: PhoneFileSize.words(file.bytes))
                    } ?? PhoneFileSize.words(file.bytes)
                    // Only the name gives way, so a long name never eats the separator or the size.
                    HStack(spacing: 0) {
                        Text(file.name).font(PhoneFont.mono).foregroundStyle(PhoneTheme.text).lineLimit(1).truncationMode(.middle)
                        Text(" · \(size)").font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary).lineLimit(1).fixedSize()
                    }
                    .accessibilityElement(children: .ignore).accessibilityLabel("\(file.name) · \(size)")
                    .accessibilityAddTraits(.isStaticText).accessibilityIdentifier("panel-file-line")
                } else if received != nil {
                    Text(PhoneMessages.phonePanelFileWaiting()).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                        .lineLimit(1).accessibilityIdentifier("panel-file-waiting")
                }
                Spacer(minLength: 0)
                if received != nil {
                    Button(PhoneMessages.phoneCommonCancel()) { opening.cancel() }
                        .buttonStyle(PhoneChoiceStyle(.secondary)).fixedSize().accessibilityIdentifier("panel-file-cancel")
                }
            }
            if let received, let file {
                ProgressView(value: Double(received), total: Double(file.bytes))
                    .tint(PhoneTheme.accent).accessibilityIdentifier("panel-file-progress")
            }
            if let failure {
                Text(failure).font(PhoneFont.caption).foregroundStyle(PhoneTheme.text)
                    .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("panel-file-failure")
            }
        }
        .padding(.bottom, PhoneTheme.space3)
        .accessibilityElement(children: .contain).accessibilityIdentifier("panel-file")
    }
}
