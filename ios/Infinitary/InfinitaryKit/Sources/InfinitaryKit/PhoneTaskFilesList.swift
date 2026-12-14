import Foundation

/// A task record's Files tab (docs/ios.md, "Talk and tasks"; the Mac's `taskFilesOf`, src/shared/taskFiles.ts): every
/// file, picture, demo recording and sound clip the task's cards hold now, read from each card row of the detail read.
/// A row's holdings stay raw JSON on `PhoneTask.CardRow`, so one the phone cannot read leaves out only that item, never
/// the record. `PhoneRecordRulesTests` replays the Mac's own lists against this one.
public enum PhoneTaskFiles {
    /// The card an item is from, which its group's link opens.
    public struct Card: Equatable, Sendable {
        public let id: String
        public let title: String
        /// "open" or "closed", as the Cards tab's row has it.
        public let state: String
    }

    /// A demo recording a picture is the poster of.
    public struct Demo: Equatable, Sendable {
        public let src: String
        public let kind: String
        public let durationMs: Double
        public let sha256: String
        public let caption: String
        public let sound: Bool
    }

    /// One verified picture of a card, at its served address.
    public struct Picture: Equatable, Sendable {
        public let src: String
        public let alt: String
        public let width: Double
        public let height: Double
        public let sha256: String?
        public let demo: Demo?

        init?(_ value: PhoneJSON) {
            guard let src = value["src"].text, !src.isEmpty, let width = value["width"].numeric, width > 0,
                  let height = value["height"].numeric, height > 0 else { return nil }
            self.src = src; self.alt = value["alt"].text ?? ""; self.width = width; self.height = height
            sha256 = value["sha256"].text
            let demo = value["demo"]
            if demo == .null { self.demo = nil; return }
            guard let source = demo["src"].text, !source.isEmpty, let kind = demo["kind"].text,
                  let durationMs = demo["durationMs"].numeric, durationMs > 0, let sha256 = demo["sha256"].text
            else { return nil }
            self.demo = Demo(src: source, kind: kind, durationMs: durationMs, sha256: sha256,
                             caption: demo["caption"].text ?? "", sound: demo["sound"].flag)
        }
    }

    /// One sound clip of a card, at its served address.
    public struct Sound: Equatable, Sendable {
        public let src: String
        public let caption: String
        public let durationMs: Double

        init?(_ value: PhoneJSON) {
            guard let src = value["src"].text, !src.isEmpty, let durationMs = value["durationMs"].numeric, durationMs > 0
            else { return nil }
            self.src = src; caption = value["caption"].text ?? ""; self.durationMs = durationMs
        }
    }

    public struct Entry<Item: Equatable & Sendable>: Equatable, Sendable {
        public let item: Item
        public let card: Card
    }

    public struct List: Equatable, Sendable {
        public var files: [Entry<PhoneCardFile>] = []
        /// Pictures that are no recording's poster: the picture viewer steps through these.
        public var pictures: [Entry<Picture>] = []
        /// Recordings, each by its poster.
        public var recordings: [Entry<Picture>] = []
        public var sounds: [Entry<Sound>] = []
        /// What the tab shows beside its name.
        public var count: Int { files.count + pictures.count + recordings.count + sounds.count }
    }

    /// The list from a task's cards, given newest first as the detail read orders them: each kind in that order, then
    /// in each card's own order, and the same content once, named by the newest card holding it - a file by its
    /// sha256, a recording by its recording's, a picture by its sha256 or, kept before pictures carried one, by its
    /// copy, and a sound clip, which keeps no digest, by its copy. One set per kind, so a file and a picture of the
    /// same bytes stay two items.
    public static func list(_ cards: [PhoneTask.CardRow]) -> List {
        var seen: [String: Set<String>] = [:]
        func first(_ kind: String, _ key: String) -> Bool { seen[kind, default: []].insert(key).inserted }
        var list = List()
        for row in cards {
            let card = Card(id: row.id, title: row.title, state: row.state)
            for file in PhoneCardFile.list(row.files ?? .null) where first("file", file.sha256) {
                list.files.append(Entry(item: file, card: card))
            }
            for picture in (row.pictures ?? .null).list.compactMap(Picture.init) {
                if let demo = picture.demo {
                    if first("recording", demo.sha256) { list.recordings.append(Entry(item: picture, card: card)) }
                } else if first("picture", picture.sha256 ?? picture.src) {
                    list.pictures.append(Entry(item: picture, card: card))
                }
            }
            for sound in (row.sounds ?? .null).list.compactMap(Sound.init) where first("sound", sound.src) {
                list.sounds.append(Entry(item: sound, card: card))
            }
        }
        return list
    }

    /// One card's part of the list, under its link; a picture keeps its place in the whole list's pictures, which is
    /// where the viewer opens.
    public struct Group: Equatable, Sendable {
        public let card: Card
        public var files: [PhoneCardFile] = []
        public var pictures: [(picture: Picture, index: Int)] = []
        public var recordings: [Picture] = []
        public var sounds: [Sound] = []

        public static func == (a: Group, b: Group) -> Bool {
            a.card == b.card && a.files == b.files && a.recordings == b.recordings && a.sounds == b.sounds
                && a.pictures.map(\.picture) == b.pictures.map(\.picture) && a.pictures.map(\.index) == b.pictures.map(\.index)
        }
    }

    /// The list by card, in the order of `cards`, the detail read's: newest first.
    public static func groups(_ list: List, cards: [PhoneTask.CardRow]) -> [Group] {
        var groups: [Group] = []
        func at(_ card: Card) -> Int {
            if let place = groups.firstIndex(where: { $0.card.id == card.id }) { return place }
            groups.append(Group(card: card))
            return groups.count - 1
        }
        for entry in list.files { groups[at(entry.card)].files.append(entry.item) }
        for (index, entry) in list.pictures.enumerated() { groups[at(entry.card)].pictures.append((entry.item, index)) }
        for entry in list.recordings { groups[at(entry.card)].recordings.append(entry.item) }
        for entry in list.sounds { groups[at(entry.card)].sounds.append(entry.item) }
        return cards.compactMap { card in groups.first { $0.card.id == card.id } }
    }
}
