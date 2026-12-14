import InfinitaryKit
import SwiftUI

/// Native Dynamic Type roles, using the design skill's vendored typefaces.
enum PhoneFont {
    static let body = Font.custom("SpaceGrotesk-Light", size: 17, relativeTo: .body).weight(.regular)
    static let title = Font.custom("SpaceGrotesk-Light", size: 22, relativeTo: .title2).weight(.semibold)
    static let headline = Font.custom("SpaceGrotesk-Light", size: 17, relativeTo: .headline).weight(.semibold)
    static let callout = Font.custom("SpaceGrotesk-Light", size: 16, relativeTo: .callout).weight(.regular)
    /// INF-1846's chosen 15 points, one step under the message box's words: the rows above the box.
    static let subheadline = Font.custom("SpaceGrotesk-Light", size: 15, relativeTo: .subheadline).weight(.regular)
    static let mono = Font.custom("JetBrainsMono-Regular", size: 12, relativeTo: .caption)
    static let caption = Font.custom("SpaceGrotesk-Light", size: 12, relativeTo: .caption).weight(.regular)
    static let display = Font.custom("SpaceGrotesk-Light", size: 28, relativeTo: .title).weight(.regular)
    static let data = Font.custom("JetBrainsMono-Regular", size: 12, relativeTo: .caption)
    static let micro = Font.custom("JetBrainsMono-Regular", size: 11, relativeTo: .caption2)
    /// INF-1926's chosen 14 points: the crew summary's words, one step under the rows above the message box.
    static let summary = Font.custom("SpaceGrotesk-Light", size: 14, relativeTo: .subheadline).weight(.regular)
    /// The crew summary's side labels and small words, at the desktop's 11.
    static let label = Font.custom("SpaceGrotesk-Light", size: 11, relativeTo: .caption2).weight(.regular)
    /// INF-10660's Swipe to decide bookmark: a fixed 20 points, since its tab keeps one 50-point height at every text size.
    static let bookmark = Font.custom("SpaceGrotesk-Light", fixedSize: 20).weight(.semibold)

    /// The letter spacing of an uppercase label: 1 point in a language written with capitals, and none in Chinese,
    /// Japanese, Korean or Arabic, whose letters have no case and whose Arabic letters join (the phone's languages, piece 4).
    static let labelTracking: CGFloat = {
        let full = Locale.Language(identifier: PhoneWords.language).maximalIdentifier
        let script = Locale.Language(identifier: full).script?.identifier
        return ["Latn", "Cyrl", "Grek"].contains(script ?? "Latn") ? 1 : 0 // i18n-exempt: Unicode script codes, never shown
    }()
}
