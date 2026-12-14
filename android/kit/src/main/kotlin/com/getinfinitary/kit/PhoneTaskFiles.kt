package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement

/**
 * A task record's Files tab (docs/android.md, "Files on a card"; the Mac's `taskFilesOf`, src/shared/taskFiles.ts): every
 * file, picture, demo recording and sound clip the task's cards hold now, read from each card row of the detail read. A
 * row's holdings stay raw JSON on [PhoneTask.CardRow], so one the phone cannot read leaves out only that item, never the
 * record. `PhoneRecordRulesTest` replays the Mac's own lists against this one.
 */
object PhoneTaskFiles {
    /** The card an item is from, which its group's link opens; [state] is "open" or "closed", as the Cards tab has it. */
    data class Card(val id: String, val title: String, val state: String)

    /** A demo recording a picture is the poster of. */
    data class Demo(
        val src: String,
        val kind: String,
        val durationMs: Double,
        val sha256: String,
        val caption: String,
        val sound: Boolean,
    )

    /** One verified picture of a card, at its served address. */
    data class Picture(
        val src: String,
        val alt: String,
        val width: Double,
        val height: Double,
        val sha256: String?,
        val demo: Demo?,
    ) {
        companion object {
            fun of(value: JsonElement?): Picture? {
                val src = value["src"].text?.takeIf { it.isNotEmpty() } ?: return null
                val width = value["width"].numeric?.takeIf { it > 0 } ?: return null
                val height = value["height"].numeric?.takeIf { it > 0 } ?: return null
                val alt = value["alt"].text ?: ""
                val sha256 = value["sha256"].text
                val demo = value["demo"]
                if (demo.isNull) return Picture(src, alt, width, height, sha256, null)
                val source = demo["src"].text?.takeIf { it.isNotEmpty() } ?: return null
                val kind = demo["kind"].text ?: return null
                val durationMs = demo["durationMs"].numeric?.takeIf { it > 0 } ?: return null
                val demoSha = demo["sha256"].text ?: return null
                return Picture(
                    src, alt, width, height, sha256,
                    Demo(source, kind, durationMs, demoSha, demo["caption"].text ?: "", demo["sound"].flag),
                )
            }
        }
    }

    /** One sound clip of a card, at its served address. */
    data class Sound(val src: String, val caption: String, val durationMs: Double) {
        companion object {
            fun of(value: JsonElement?): Sound? {
                val src = value["src"].text?.takeIf { it.isNotEmpty() } ?: return null
                val durationMs = value["durationMs"].numeric?.takeIf { it > 0 } ?: return null
                return Sound(src, value["caption"].text ?: "", durationMs)
            }
        }
    }

    data class Entry<T>(val item: T, val card: Card)

    data class Listing(
        val files: List<Entry<PhoneCardFile>> = emptyList(),
        /** Pictures that are no recording's poster: the picture viewer steps through these. */
        val pictures: List<Entry<Picture>> = emptyList(),
        /** Recordings, each by its poster. */
        val recordings: List<Entry<Picture>> = emptyList(),
        val sounds: List<Entry<Sound>> = emptyList(),
    ) {
        /** What the tab shows beside its name. */
        val count: Int get() = files.size + pictures.size + recordings.size + sounds.size
    }

    /**
     * The list from a task's cards, given newest first as the detail read orders them: each kind in that order, then in
     * each card's own order, and the same content once, named by the newest card holding it - a file by its sha256, a
     * recording by its recording's, a picture by its sha256 or, kept before pictures carried one, by its copy, and a
     * sound clip, which keeps no digest, by its copy. One set per kind, so a file and a picture of the same bytes stay
     * two items.
     */
    fun list(cards: List<PhoneTask.CardRow>): Listing {
        val seen = HashMap<String, MutableSet<String>>()
        fun first(kind: String, key: String) = seen.getOrPut(kind) { HashSet() }.add(key)
        val files = ArrayList<Entry<PhoneCardFile>>()
        val pictures = ArrayList<Entry<Picture>>()
        val recordings = ArrayList<Entry<Picture>>()
        val sounds = ArrayList<Entry<Sound>>()
        for (row in cards) {
            val card = Card(row.id, row.title, row.state)
            for (file in PhoneCardFile.list(row.files)) if (first("file", file.sha256)) files += Entry(file, card)
            for (picture in row.pictures.list.mapNotNull(Picture::of)) {
                val demo = picture.demo
                if (demo != null) {
                    if (first("recording", demo.sha256)) recordings += Entry(picture, card)
                } else if (first("picture", picture.sha256 ?: picture.src)) {
                    pictures += Entry(picture, card)
                }
            }
            for (sound in row.sounds.list.mapNotNull(Sound::of)) if (first("sound", sound.src)) sounds += Entry(sound, card)
        }
        return Listing(files, pictures, recordings, sounds)
    }

    /** A picture in a group, with its place in the whole list's pictures, which is where the viewer opens. */
    data class Placed(val picture: Picture, val index: Int)

    /** One card's part of the list, under its link. */
    data class Group(
        val card: Card,
        val files: List<PhoneCardFile>,
        val pictures: List<Placed>,
        val recordings: List<Picture>,
        val sounds: List<Sound>,
    )

    /** The list by card, in the order of [cards], the detail read's: newest first. */
    fun groups(listing: Listing, cards: List<PhoneTask.CardRow>): List<Group> = cards.mapNotNull { row ->
        val files = listing.files.filter { it.card.id == row.id }.map { it.item }
        val pictures = listing.pictures.withIndex().filter { it.value.card.id == row.id }
            .map { Placed(it.value.item, it.index) }
        val recordings = listing.recordings.filter { it.card.id == row.id }.map { it.item }
        val sounds = listing.sounds.filter { it.card.id == row.id }.map { it.item }
        if (files.isEmpty() && pictures.isEmpty() && recordings.isEmpty() && sounds.isEmpty()) return@mapNotNull null
        val card = (listing.files.map { it.card } + listing.pictures.map { it.card } + listing.recordings.map { it.card } +
            listing.sounds.map { it.card }).first { it.id == row.id }
        Group(card, files, pictures, recordings, sounds)
    }
}
