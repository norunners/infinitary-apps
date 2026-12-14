package com.getinfinitary.app

import android.app.Application
import com.getinfinitary.kit.PhoneFormats
import com.getinfinitary.kit.PhoneWords
import kotlinx.coroutines.MainScope

/**
 * The process: the kit reads its words from the app's resources and its dates' patterns from Android's, and one
 * PhoneHome and its card alerts outlive each activity.
 */
class PhoneApp : Application() {
    lateinit var home: PhoneHome
        private set
    lateinit var appearance: PhoneAppearance
        private set
    lateinit var alerts: CardAlerts
        private set
    /** The system's question before each Secrets approval, asked in whichever window is on screen. */
    val approvalPrompt = ApprovalPrompt()
    /** This phone's one Secrets approval key, which every computer it joined enrolls on its own. */
    val approvalKeys by lazy { KeystoreApprovalKeys(this, approvalPrompt) }

    override fun onCreate() {
        super.onCreate()
        PhoneWords.source = ResourceWords(resources, packageName)
        // Every copy an opened card file left when the app was last closed over its viewer.
        CardFileViewer.store(this).sweep()
        PhoneFormats.skeletons = { skeleton, locale -> android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton) }
        appearance = PhoneAppearance(PreferencesSaved(this))
        alerts = CardAlerts(this)
        home = PhoneHome(
            this, MainScope(), packageManager.getPackageInfo(packageName, 0).versionName,
            alerts = alerts, prompt = approvalPrompt, approvals = approvalKeys,
        )
    }
}
