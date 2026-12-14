package com.getinfinitary.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.annotation.VisibleForTesting
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhonePushArrival
import com.getinfinitary.kit.PhonePushEffects
import com.getinfinitary.kit.PhonePushHeld
import com.getinfinitary.kit.PhonePushNotice
import com.getinfinitary.kit.PhonePushPermission
import com.getinfinitary.kit.PhonePushRelay
import com.getinfinitary.kit.PhonePushSeal
import com.getinfinitary.kit.PhonePushShown
import com.getinfinitary.kit.PhonePushes
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailabilityLight
import com.google.android.gms.tasks.Task
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * Card alerts on this phone (docs/android.md, "Card alerts"): `PhonePushes` with Android's and Firebase's effects, the
 * one Cards channel, and the alerts the messaging service posts. Used on the main thread.
 */
class CardAlerts(private val context: Context) {
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val answers = context.getSharedPreferences("card-alerts", Context.MODE_PRIVATE)
    private val store = CardAlertStore(context.noBackupFilesDir)
    private val relay = PhonePushRelay()

    /** Android 13's own question, which only a window can ask; MainActivity sets it while it is created. */
    var asker: (suspend () -> Boolean)? = null

    /** Whether the app is in front with this computer shown and in reach, whose Home already shows its cards. */
    var inFront: (computer: String?) -> Boolean = { false }

    val pushes = PhonePushes(object : PhonePushEffects {
        override fun permission(): PhonePushPermission = when {
            !answers.getBoolean(WANTED, false) -> PhonePushPermission.NotAsked
            enabled() -> PhonePushPermission.On
            else -> PhonePushPermission.Off
        }

        override fun available(): Boolean = standIn != null || !isolated &&
            GoogleApiAvailabilityLight.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS

        override suspend fun askPermission(): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return enabled()
            return asker?.invoke() ?: false
        }

        override fun askedPerson(): Boolean = answers.contains(WANTED)

        override fun noteAskedPerson(answer: Boolean) { answers.edit().putBoolean(WANTED, answer).apply() }

        override suspend fun token(): String? {
            standIn?.let { return it.token }
            val messaging = FirebaseMessaging.getInstance()
            messaging.isAutoInitEnabled = true
            return messaging.token.awaited()
        }

        override suspend fun dropToken() {
            if (standIn != null || isolated) return
            val messaging = FirebaseMessaging.getInstance()
            messaging.isAutoInitEnabled = false
            messaging.deleteToken().awaited()
        }

        override suspend fun post(path: String, body: String): Int? = standIn?.post?.invoke(path, body) ?: relay.post(path, body)

        override fun load(): PhonePushHeld? = store.read()

        override fun save(held: PhonePushHeld) = store.write(held)

        override fun shown(): List<PhonePushShown> = manager.activeNotifications.filter { it.notification.channelId == CHANNEL }.map {
            val extras = it.notification.extras
            PhonePushShown(it.tag ?: "", extras.getString(CARD), extras.getString(PUSH), extras.getString(COMPUTER))
        }

        override fun remove(ids: List<String>) = ids.forEach { manager.cancel(it, ID) }

        override fun now(): Long = System.currentTimeMillis()

        override suspend fun wait(ms: Long) = delay(ms)
    })

    init {
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, PhoneMessages.`phonePushChannel`(), NotificationManager.IMPORTANCE_HIGH),
        )
    }

    private fun enabled(): Boolean =
        manager.areNotificationsEnabled() && manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE

    /**
     * One FCM data message from the relay, opened with each kept computer's key; no network call. `card` says the relay
     * sent it at high priority, as it sends only a card push, so text no kept key opens still posts the relay's words.
     */
    suspend fun arrived(data: Map<String, String>, card: Boolean) {
        when (val arrival = PhonePushSeal.arrival(data, pushes.computers())) {
            is PhonePushArrival.Grant -> pushes.grantArrived(arrival.grant)
            is PhonePushArrival.Card -> post(arrival.notice)
            is PhonePushArrival.Withdraw -> pushes.withdraw(arrival.withdrawal, arrival.computer)
            PhonePushArrival.Unopened -> if (card && !inFront(null)) post(null)
            PhonePushArrival.Unknown -> {}
        }
    }

    /**
     * Posts one alert: a card's title and words, tagged by its computer, card and push, whose tap opens that card on
     * that computer; or, for a push no kept key opened, the relay's words alone, whose tap opens the app.
     */
    fun post(notice: PhonePushNotice?) {
        if (notice != null && inFront(notice.computer)) return
        val tag = notice?.let { "${it.computer} ${it.cardId} ${it.push.orEmpty()}" } ?: "unopened ${System.currentTimeMillis()}"
        val open = Intent(context, MainActivity::class.java).setAction(OPEN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        notice?.let { open.putExtra(CARD, it.cardId).putExtra(COMPUTER, it.computer) }
        val tap = PendingIntent.getActivity(context, tag.hashCode(), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val alert = android.app.Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.card_alert)
            .setContentTitle(notice?.title ?: PhoneMessages.`phonePushCardReady`())
            .setAutoCancel(true)
            .setContentIntent(tap)
            .setCategory(android.app.Notification.CATEGORY_MESSAGE)
        notice?.let { shown ->
            if (shown.body.isNotEmpty()) alert.setContentText(shown.body).setStyle(android.app.Notification.BigTextStyle().bigText(shown.body))
            shown.subtitle?.let(alert::setSubText)
            alert.extras.putString(CARD, shown.cardId)
            alert.extras.putString(COMPUTER, shown.computer)
            shown.push?.let { alert.extras.putString(PUSH, it) }
        }
        runCatching { manager.notify(tag, ID, alert.build()) }
    }

    /**
     * FCM dropped the messages it kept for this phone: a job reads each kept computer afresh once a network is there
     * (`CardAlertResync`), so its alerts match its cards again.
     */
    fun resyncSoon() {
        val job = JobInfo.Builder(RESYNC_JOB, ComponentName(context, CardAlertResync::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .build()
        context.getSystemService(JobScheduler::class.java).schedule(job)
    }

    /** What a journey hands the app instead of FCM's token and the relay's address: an emulator journey never reaches either. */
    class StandIn(val token: String, val post: suspend (path: String, body: String) -> Int?)

    companion object {
        const val CHANNEL = "cards"
        const val OPEN = "com.getinfinitary.app.OPEN_CARD"
        const val CARD = "com.getinfinitary.app.card"
        const val COMPUTER = "com.getinfinitary.app.computer"
        const val PUSH = "com.getinfinitary.app.push"
        private const val ID = 1
        private const val RESYNC_JOB = 7101
        private const val WANTED = "wanted"

        /** Set by the push journey before the app takes its first step on alerts. */
        @VisibleForTesting
        var standIn: StandIn? = null

        /**
         * Set by every emulator journey: alerts read as unavailable unless the journey set a stand-in, so no alert ask
         * covers Home in a journey that did not ask for alerts and none reaches FCM or the relay, as the iPhone's
         * isolated phone checks leave pushes out.
         */
        @VisibleForTesting
        @Volatile
        var isolated = false
    }
}

/** A Play services task's result, or null when it failed. */
private suspend fun <T> Task<T>.awaited(): T? = suspendCancellableCoroutine { done ->
    addOnCompleteListener { task -> done.resume(if (task.isSuccessful) task.result else null) }
}
