import InfinitaryKit
import SafariServices
import SwiftUI

struct TailscaleSignInURL: Identifiable, Equatable {
    let url: URL
    var id: String { url.absoluteString }
}

struct TailscaleSafariSheet: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController {
        SFSafariViewController(url: url)
    }
    func updateUIViewController(_ uiViewController: SFSafariViewController, context: Context) {}
}

/// INF-9620 part 2: Settings -> Devices -> Tailscale in this app. Off by default; sign-in uses Tailscale's own page
/// in an in-app browser sheet, never a typed key.
struct PhoneTailscaleSection: View {
    let tailscale: PhoneTailscaleController
    @State private var signInSheet: TailscaleSignInURL?
    @State private var awaitingReauth = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            HStack(spacing: PhoneTheme.space3) {
                Text(PhoneMessages.phoneTailscaleToggle()).font(PhoneFont.headline)
                Spacer(minLength: 0)
                Toggle(PhoneMessages.phoneTailscaleToggle(), isOn: Binding(get: { tailscale.enabled }, set: { tailscale.setEnabled($0) }))
                    .labelsHidden()
                    .tint(PhoneTheme.accent)
                    .accessibilityIdentifier("tailscale-toggle")
            }

            Text(statusLine)
                .font(PhoneFont.callout)
                .foregroundStyle(PhoneTheme.secondary)
                .accessibilityIdentifier("tailscale-state")

            if tailscale.enabled {
                switch tailscale.state {
                case .needsLogin(let urlString):
                    if let url = URL(string: urlString) {
                        PhoneChoiceRow {
                            Button(PhoneMessages.phoneTailscaleSignIn()) {
                                signInSheet = TailscaleSignInURL(url: url)
                            }
                            .buttonStyle(PhoneChoiceStyle(.primary))
                            .accessibilityIdentifier("tailscale-sign-in")
                        }
                    }
                    noAccountRow
                case .keyExpired(let urlString):
                    PhoneChoiceRow {
                        Button(PhoneMessages.phoneTailscaleSignInAgain()) {
                            if let url = urlString.flatMap(URL.init(string:)) {
                                signInSheet = TailscaleSignInURL(url: url)
                            } else {
                                awaitingReauth = true
                                tailscale.signInAgain()
                            }
                        }
                        .buttonStyle(PhoneChoiceStyle(.primary))
                        .accessibilityIdentifier("tailscale-sign-in-again")
                    }
                default:
                    EmptyView()
                }
            } else {
                noAccountRow
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("tailscale-section")
        .onChange(of: tailscale.state) { _, next in
            if awaitingReauth, case .needsLogin(let urlString) = next, let url = URL(string: urlString) {
                awaitingReauth = false
                signInSheet = TailscaleSignInURL(url: url)
            }
        }
        .sheet(item: $signInSheet, onDismiss: {
            Task { await tailscale.refreshStatus() }
        }) { item in
            TailscaleSafariSheet(url: item.url)
        }
    }

    private var noAccountRow: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            Text(PhoneMessages.phoneTailscaleNoAccount())
                .font(PhoneFont.callout)
                .foregroundStyle(PhoneTheme.secondary)
            Link(PhoneMessages.phoneTailscaleSignUp(), destination: PhoneTailscaleStore.signUpURL)
                .font(PhoneFont.callout)
                .foregroundStyle(PhoneTheme.accent)
                .frame(minHeight: 44)
                .pressedByKeys { openURL(PhoneTailscaleStore.signUpURL) }
                .accessibilityIdentifier("tailscale-signup")
        }
    }

    private var statusLine: String {
        guard tailscale.enabled else { return PhoneMessages.phoneTailscaleOff() }
        switch tailscale.state {
        case .stopped, .starting:
            return PhoneMessages.phoneTailscaleStarting()
        case .needsLogin:
            return PhoneMessages.phoneTailscaleNeedsLogin(device: tailscale.hostname)
        case .running(let ip, _, _):
            if let ip, !ip.isEmpty {
                return PhoneMessages.phoneTailscaleSignedInWithIP(device: tailscale.hostname, ip: ip)
            }
            return PhoneMessages.phoneTailscaleSignedIn(device: tailscale.hostname)
        case .keyExpired:
            return PhoneMessages.phoneTailscaleKeyExpired()
        case .unavailable:
            return PhoneMessages.phoneTailscaleUnavailable()
        case .failed:
            return PhoneMessages.phoneTailscaleStartFailed()
        }
    }
}
