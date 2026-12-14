package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import java.text.NumberFormat

/**
 * The computer's own update as this phone reads and starts it (`inf:home-update:*`, the frozen shape in
 * src/shared/homeUpdate.ts), the iPhone's `PhoneHomeUpdate`. The requests are answered on every major, past the
 * read-only gate, so a phone and a computer on opposite sides of a release can still bring the computer up to date
 * (docs/android.md, "Updating the computer").
 */
data class PhoneHomeUpdate(
    /** The Infinitary version the computer runs. */
    val version: String,
    val channel: String = "alpha",
    /** The newer version Update installs now; null when the computer offers nothing from afar. */
    val offered: String?,
    /** Where the update stands, an open list: a word this phone does not know shows the version alone. */
    val step: String,
    val percent: Double? = null,
    val waitingFor: List<String> = emptyList(),
    val stops: Stops = Stops(emptyList(), 0),
    /** The computer's own words for why it cannot update from here, or what went wrong. */
    val problem: String? = null,
) {
    data class Stops(val tasks: List<String>, val jobs: Int)

    /** The steps during which the update moves on by itself, so the phone reads again every few seconds. */
    val underWay: Boolean get() = step in setOf("starting", "downloading", "saving", "restarting", "resuming")

    /** The steps after which the computer quits to replace its copy: a connection that ends now is the restart. */
    val aboutToRestart: Boolean get() = step == "saving" || step == "restarting"

    /** Update starts the offered version: a newer one is offered, or the last try failed and it still is. */
    val offersUpdate: Boolean get() = offered != null && (step == "offered" || step == "failed")

    /** Update later lets the update go while it waits on running work, as the computer's own notice does. */
    val offersLater: Boolean get() = step == "saving"

    /** The line under the message box, naming the computer; null when there is nothing to say there. */
    fun line(name: String): String? = when (step) {
        "offered" -> offered?.let { PhoneMessages.`viewHomeUpdateOffered`(`name` = name, `version` = it) }
        "elsewhere" -> problem
        "starting" -> PhoneMessages.`viewHomeUpdateStarting`(`name` = name)
        "downloading" -> offered?.let { PhoneMessages.`viewHomeUpdateDownloading`(`name` = name, `version` = it) }
        "saving" -> {
            val saving = PhoneMessages.`viewHomeUpdateSaving`(`name` = name)
            if (waitingFor.isEmpty()) saving
            else saving + " " + PhoneMessages.`viewHomeUpdateWaitingFor`(`tasks` = PhoneFormats.list(waitingFor))
        }
        "restarting" -> PhoneMessages.`viewHomeUpdateRestarting`(`name` = name)
        "resuming" -> PhoneMessages.`viewHomeUpdateResuming`(`name` = name)
        "failed" -> {
            val failed = PhoneMessages.`viewHomeUpdateFailed`(`name` = name)
            if (problem.isNullOrEmpty()) failed else "$failed $problem"
        }
        else -> null
    }

    /**
     * The Settings row's second line: the line above, that the computer is up to date, or the version alone for a step
     * this phone does not know.
     */
    fun status(name: String): String =
        line(name) ?: if (step == "current") PhoneMessages.`viewHomeUpdateCurrent`(`version` = version) else version

    /** The confirmation's message: the work that finishes first, the jobs that stop, and that nothing undoes it from afar. */
    fun confirmLines(name: String): List<String> = buildList {
        add(
            if (stops.tasks.isEmpty()) PhoneMessages.`viewHomeUpdateConfirmNoTasks`()
            else PhoneMessages.`viewHomeUpdateConfirmTasks`(`tasks` = PhoneFormats.list(stops.tasks)),
        )
        if (stops.jobs > 0) {
            add(PhoneMessages.`viewHomeUpdateConfirmJobs`(`jobs` = NumberFormat.getIntegerInstance(PhoneFormats.locale).format(stops.jobs)))
        }
        add(PhoneMessages.`viewHomeUpdateConfirmNoUndo`(`name` = name))
    }

    companion object {
        /** The answer as the computer sends it; anything that is not one is an invalid reply. */
        fun read(value: JsonElement): PhoneHomeUpdate {
            val stops = value["stops"]
            return PhoneHomeUpdate(
                version = value["version"].text ?: throw PhoneError.InvalidReply,
                channel = value["channel"].text ?: "alpha",
                offered = value["offered"].text,
                step = value["step"].text ?: throw PhoneError.InvalidReply,
                percent = value["percent"].numeric,
                waitingFor = value["waitingFor"].list.mapNotNull { it.text },
                stops = Stops(stops["tasks"].list.mapNotNull { it.text }, stops["jobs"].whole ?: 0),
                problem = value["problem"].text,
            )
        }

        /** The computer answers these requests when its welcome names the change, or it speaks the major that folded it in. */
        fun supported(homeVersion: String?, changes: Set<String>): Boolean {
            val major = homeVersion?.substringBefore('.')?.toIntOrNull() ?: 0
            return major >= PhoneContract.homeUpdateFolded || PhoneContract.homeUpdate in changes
        }

        /** How long a computer restarting for an update has to come back before the phone says it has not. */
        const val RESTART_PATIENCE_MS = 180_000L

        /** How often the phone reads the update again while it moves on by itself or the versions differ. */
        const val POLL_MS = 3_000L
    }
}
