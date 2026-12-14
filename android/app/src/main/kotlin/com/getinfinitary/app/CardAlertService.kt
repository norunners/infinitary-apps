package com.getinfinitary.app

import android.app.job.JobParameters
import android.app.job.JobService
import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext

/**
 * FCM's side of card alerts (docs/android.md, "Card alerts"): each data message from the relay, each new token and
 * FCM's word that it dropped what it kept. Firebase calls these on a thread of its own and may end the process once
 * one returns, so each waits for the main thread's work to finish.
 */
class CardAlertService : FirebaseMessagingService() {
    private val alerts get() = (application as PhoneApp).alerts

    override fun onMessageReceived(message: RemoteMessage) {
        val card = message.originalPriority == RemoteMessage.PRIORITY_HIGH
        // FCM lowers a high-priority message for an app that sends many of them without showing an alert; the app
        // still posts it, and the line says why it may have come late.
        if (card && message.priority != RemoteMessage.PRIORITY_HIGH) Log.w(TAG, "FCM delivered a card push at normal priority")
        runBlocking { withContext(Dispatchers.Main) { alerts.arrived(message.data, card) } }
    }

    override fun onNewToken(token: String) {
        runBlocking { withContext(Dispatchers.Main) { alerts.pushes.tokenArrived(token) } }
    }

    /**
     * FCM keeps at most 100 messages for a phone it cannot reach and then drops them all, card pushes and withdrawals
     * alike; the relay keeps each withdrawal a day, so they count toward that limit.
     */
    override fun onDeletedMessages() = alerts.resyncSoon()

    private companion object {
        const val TAG = "CardAlerts"
    }
}

/** The resync after FCM dropped messages: each kept computer read afresh, its alerts posted or cancelled to match. */
class CardAlertResync : JobService() {
    private val scope = MainScope()
    private var running: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        running = scope.launch {
            (application as PhoneApp).home.resync()
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        running?.cancel()
        return true
    }
}
