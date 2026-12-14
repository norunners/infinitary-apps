import InfinitaryKit
import SwiftUI

/// A task record's Files tab on the phone (docs/ios.md, "Talk and tasks"): the Mac's `TaskFilesView`
/// (src/renderer/src/cards/TaskFilesView.tsx) with Open in place of Save, as a card's own file rows have it. One group
/// per card, newest card first, under a link that opens that card as its Cards row does; a group's files are the
/// card's rows with Open, its pictures and recordings thumbnails that open the picture viewer, whose arrows step through
/// every picture of the list, and its sound clips rows whose Listen plays in a strip under the row. Everything is read
/// from the detail read's card rows (`PhoneTaskFiles`) and each copy by its served name, as the card's body reads it.
struct PhoneTaskFilesView: View {
    let task: PhoneTask
    let session: ReadOnlySession
    /// Held by the record, so they outlast this view while another tab shows.
    @Binding var thumbnails: [String: UIImage]
    let openCard: (String) -> Void
    /// The viewer's picture or recording, as a card's body asks for one (`CardMediaView`).
    @State private var presentation: PhoneJSON?

    /// The clips of one record share one sound place, apart from any card's.
    private var soundKey: String { "task-files \(task.id)" }

    var body: some View {
        let cards = task.cards ?? []
        let list = PhoneTaskFiles.list(cards)
        let pictures = list.pictures.map(\.item)
        VStack(alignment: .leading, spacing: PhoneTheme.space5) {
            ForEach(PhoneTaskFiles.groups(list, cards: cards), id: \.card.id) { group in
                VStack(alignment: .leading, spacing: PhoneTheme.space3) {
                    Button { openCard(group.card.id) } label: {
                        Text(group.card.title).font(PhoneFont.summary).foregroundStyle(PhoneTheme.accent)
                            .multilineTextAlignment(.leading).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            .contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityIdentifier("task-files-card-link")
                    if !group.files.isEmpty { PhoneCardFileRows(cardID: group.card.id, files: group.files, session: session) }
                    if !group.pictures.isEmpty || !group.recordings.isEmpty {
                        thumbs(group, pictures: pictures)
                    }
                    ForEach(group.sounds, id: \.src) { clip in sound(clip) }
                }.accessibilityElement(children: .contain).accessibilityIdentifier("task-files-card")
            }
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("task-files")
        .task(id: list.pictures.map(\.item.src) + list.recordings.map(\.item.src)) {
            await readThumbnails((list.pictures + list.recordings).map(\.item))
        }
        // A clip plays only while its tab shows, as on the Mac.
        .onDisappear { CardSound.shared.stop(card: soundKey) }
        // A picture opens full screen, where it can be read at its own size; a recording keeps its sheet (`PhoneCards`).
        .fullScreenCover(isPresented: Binding(get: { presentation.map { $0["type"].text != "demo" } ?? false },
                                              set: { if !$0 { presentation = nil } })) {
            if let presentation { CardMediaView(presentation: presentation, session: session, title: task.title) }
        }
        .sheet(isPresented: Binding(get: { presentation?["type"].text == "demo" }, set: { if !$0 { presentation = nil } })) {
            if let presentation { CardMediaView(presentation: presentation, session: session) }
        }
    }

    private func thumbs(_ group: PhoneTaskFiles.Group, pictures: [PhoneTaskFiles.Picture]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: PhoneTheme.space2) {
                ForEach(group.pictures, id: \.picture.src) { entry in
                    let picture = entry.picture
                    Button {
                        presentation = .object([
                            "type": .string("image"), "index": .number(Double(entry.index)),
                            "pictures": .array(pictures.map(Self.viewerPicture)),
                        ])
                    } label: { tile(picture.src) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(PhoneMessages.taskFilesOpenPicture(alt: picture.alt.isEmpty ? group.card.title : picture.alt))
                        .accessibilityIdentifier("task-files-picture")
                }
                ForEach(group.recordings, id: \.src) { poster in
                    if let demo = poster.demo {
                        Button { presentation = Self.recording(poster, demo: demo) } label: {
                            tile(poster.src).overlay {
                                Image(systemName: "play.fill").font(.system(size: 14)).foregroundStyle(.white)
                                    .padding(PhoneTheme.space2).background(.black.opacity(0.55), in: Circle())
                            }.overlay(alignment: .bottomTrailing) {
                                Text(CardSound.clock(demo.durationMs / 1000)).font(PhoneFont.micro).foregroundStyle(.white)
                                    .padding(.horizontal, 4).background(.black.opacity(0.55), in: RoundedRectangle(cornerRadius: 3))
                                    .padding(4)
                            }
                        }
                            .buttonStyle(.plain)
                            .accessibilityLabel(PhoneMessages.taskFilesPlayRecording(
                                caption: [demo.caption, poster.alt, group.card.title].first { !$0.isEmpty } ?? ""))
                            .accessibilityIdentifier("task-files-recording")
                    }
                }
            }
        }
    }

    /// A thumbnail at the sent pictures' tile height, drawn small from its kept copy.
    private func tile(_ src: String) -> some View {
        Group {
            if let image = thumbnails[src] { Image(uiImage: image).resizable().scaledToFit() }
            else { PhoneTheme.surface.frame(width: Self.height) }
        }
        .frame(height: Self.height)
        .clipShape(RoundedRectangle(cornerRadius: PhoneTheme.controlRadius))
        .overlay(RoundedRectangle(cornerRadius: PhoneTheme.controlRadius).strokeBorder(PhoneTheme.line))
    }

    private func sound(_ clip: PhoneTaskFiles.Sound) -> some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            HStack(spacing: PhoneTheme.space3) {
                Text(PhoneMessages.cardSoundWord()).textCase(.uppercase).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted)
                    .fixedSize()
                if !clip.caption.isEmpty {
                    Text(clip.caption).font(PhoneFont.caption).foregroundStyle(PhoneTheme.text).lineLimit(2)
                }
                Text(CardSound.clock(clip.durationMs / 1000)).font(PhoneFont.mono).foregroundStyle(PhoneTheme.muted).fixedSize()
                Spacer(minLength: 0)
                Button(PhoneMessages.taskFilesListen()) {
                    CardSound.shared.play(card: soundKey, payload: .object([
                        "src": .string(clip.src), "caption": .string(clip.caption), "durationMs": .number(clip.durationMs),
                    ]), session: session)
                }.buttonStyle(PhoneChoiceStyle(.secondary)).fixedSize().accessibilityIdentifier("task-files-listen")
            }
            if let playing = CardSound.shared.clip, playing.cardID == soundKey, playing.src == clip.src {
                CardSoundStrip(sound: CardSound.shared)
            }
        }.accessibilityElement(children: .contain).accessibilityIdentifier("task-files-sound")
    }

    private static let height: CGFloat = 60

    private static func viewerPicture(_ picture: PhoneTaskFiles.Picture) -> PhoneJSON {
        .object(["src": .string(picture.src), "alt": .string(picture.alt), "width": .number(picture.width),
                 "height": .number(picture.height), "key": .string(picture.src)])
    }

    private static func recording(_ poster: PhoneTaskFiles.Picture, demo: PhoneTaskFiles.Demo) -> PhoneJSON {
        .object([
            "type": .string("demo"), "src": .string(demo.src), "play": .bool(true), "sound": .bool(demo.sound),
            "durationMs": .number(demo.durationMs), "caption": .string(demo.caption),
            "poster": .object(["src": .string(poster.src), "alt": .string(poster.alt),
                               "width": .number(poster.width), "height": .number(poster.height)]),
        ])
    }

    /// Each picture and poster read once by its served name and drawn small; one that cannot be read keeps its blank
    /// tile, which still opens the viewer.
    private func readThumbnails(_ pictures: [PhoneTaskFiles.Picture]) async {
        let assets = CardAssets(session: session)
        for picture in pictures where thumbnails[picture.src] == nil {
            guard let url = URL(string: picture.src), let (bytes, _) = try? await assets.load(url) else { continue }
            if Task.isCancelled { return }
            if let image = PhoneSentPictureRow.small(bytes) { thumbnails[picture.src] = image }
        }
    }
}
