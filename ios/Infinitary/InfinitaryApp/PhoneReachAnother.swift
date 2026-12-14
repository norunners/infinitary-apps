import InfinitaryKit
import SwiftUI

/// Reach <name> at another address, inside the computer's own row on Settings' Your computer page while it is out of
/// reach (docs/ios.md, "Moving the first mate"), under the out-of-reach line it answers. As a computer's window offers it
/// under its Controlling row, a link opens a field and Try it in the row: the typed address is dialed once, pinned to
/// the kept key, and kept first only when that computer answered there. Escape or Cancel closes the field and gives
/// focus back to the link.
struct PhoneReachAnother: View {
    let session: ReadOnlySession
    /// The page's keyboard focus, so the arrows reach the link as they reach the page's other rows.
    var focus: FocusState<String?>.Binding
    /// Moves the page's focus by one row from the link, down for 1 and up for -1.
    var step: (Int) -> Void = { _ in }
    @State private var open = false
    @State private var typed = ""
    @State private var trying = false
    @State private var said: (text: String, reached: Bool)?
    @FocusState private var typing: Bool
    /// Closing the field leaves the link holding the keyboard until Return or Space opens the field again.
    @State private var linkHoldsKeys = false

    static let row = "reach-another-open" // i18n-exempt: a focus name, not shown

    var body: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            if open { form } else { opener }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reach-another")
        // Words about an address typed before go once the text changes.
        .onChange(of: typed) { said = nil }
    }

    private var opener: some View {
        Button(PhoneMessages.phoneReachHeading(name: session.mac.name), action: show)
            .buttonStyle(.plain).font(PhoneFont.callout.weight(.semibold)).foregroundStyle(PhoneTheme.accent)
            .multilineTextAlignment(.leading)
            .frame(minHeight: 44, alignment: .leading).contentShape(Rectangle())
            .accessibilityIdentifier("reach-another-open")
            .focusable().focused(focus, equals: Self.row)
            .onPlainKey(.return, show).onPlainKey(.space, show)
            .onPlainKey(.downArrow) { step(1) }.onPlainKey(.upArrow) { step(-1) }
            // Removing the focused field leaves this Settings sheet with no SwiftUI focus that takes keys, and focus
            // set on any of the page's rows afterwards does not land, so the scene's native keyboard owner holds the
            // link's keys once the field closes, as it does for the sample's Your computer. The arrows stay with the
            // link, since moving the page's focus from there would leave nothing taking Return. Esc stays the sheet's.
            .background {
                PhoneBrowsingKeys(active: linkHoldsKeys, returnOpens: true, keys: [.up, .down, .open]) { key in
                    if key == .open { show() }
                }.frame(width: 0, height: 0).accessibilityHidden(true)
            }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            // The field keeps the keyboard's focus after a try, so Escape still closes it and another address can be
            // typed at once: a simulator shows the software keyboard even beside a hardware one, so no keyboard-up test
            // can tell when dropping focus would be safe.
            if let said {
                Text(said.text).font(PhoneFont.caption)
                    .foregroundStyle(said.reached ? PhoneTheme.text : PhoneTheme.warning)
                    .accessibilityIdentifier("reach-another-said")
            }
            TextField(PhoneMessages.phoneReachPlaceholder(), text: $typed)
                .textFieldStyle(.phone).keyboardType(.URL)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .submitLabel(.go).onSubmit(tryIt)
                .focused($typing)
                .onAppear { Task { @MainActor in typing = true } }
                .onKeyPress(.escape) { close(); return .handled }
                .accessibilityLabel(PhoneMessages.phoneReachLabel(name: session.mac.name))
                .accessibilityIdentifier("reach-another-address")
            Text(PhoneMessages.phoneReachHint(name: session.mac.name, port: String(PhoneContract.connectionPort)))
                .font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
            PhoneChoiceRow {
                Button(PhoneMessages.phoneCommonCancel(), action: close)
                    .buttonStyle(PhoneChoiceStyle(.secondary)).disabled(trying)
                    .accessibilityIdentifier("reach-another-cancel")
                Button(trying ? PhoneMessages.phoneReachTrying() : PhoneMessages.phoneReachTry(), action: tryIt)
                    .buttonStyle(PhoneChoiceStyle(.primary))
                    .disabled(trying || typed.trimmingCharacters(in: .whitespaces).isEmpty)
                    .accessibilityIdentifier("reach-another-try")
            }
        }
    }

    private func show() {
        said = nil; open = true; linkHoldsKeys = false
    }

    private func close() {
        guard !trying else { return }
        open = false; said = nil; typing = false
        linkHoldsKeys = true
    }

    private func tryIt() {
        guard !trying, !typed.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        trying = true; said = nil
        let name = session.mac.name
        Task {
            let outcome = await session.reachAt(typed)
            trying = false
            switch outcome {
            case .notAnAddress: said = (PhoneMessages.phoneReachNotAddress(), false)
            case .reached(let at): said = (PhoneMessages.phoneReachReached(address: at, name: name), true)
            case .otherKey(let at): said = (PhoneMessages.phoneReachOtherKey(address: at, name: name), false)
            case .noAnswer(let at): said = (PhoneMessages.phoneReachNoAnswer(address: at), false)
            }
            // Return submits the field, and SwiftUI takes the field's focus away on submit, so Escape would close
            // the Settings sheet instead; once the try ends the field takes its focus back.
            typing = true
        }
    }
}
