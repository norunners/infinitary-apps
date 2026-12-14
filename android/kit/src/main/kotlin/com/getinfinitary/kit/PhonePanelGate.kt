package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement

/**
 * What a panel's parent page may ask the computer for (docs/android.md, "Panels"), the iPhone's `PanelWebHost.pageAsks`
 * and `owns`: what the panel reads and does, never its files, the panel list or the status mark's buttons, which native
 * code asks for itself; and an ask that names a panel names this one.
 */
object PhonePanelGate {
    /** The channels the parent page may ask on. */
    val pageAsks: Set<PhonePanelRequest> = PhonePanelRequest.entries.toSet() - setOf(
        PhonePanelRequest.`pluginsFiles`, PhonePanelRequest.`pluginsLibrary`, PhonePanelRequest.`pluginsRetry`,
        PhonePanelRequest.`pluginsUpdate`, PhonePanelRequest.`pluginsAskAgain`, PhonePanelRequest.`pluginsAskFirstmate`,
        PhonePanelRequest.`pluginsPersonalList`, PhonePanelRequest.`shellPreferences`, PhonePanelRequest.`pluginsAppPanels`,
        PhonePanelRequest.`pluginsAppPanelFiles`, PhonePanelRequest.`pluginsKeptFile`,
    )

    /**
     * The channel a page's ask may go on for [panel], or null when it may not: one of [pageAsks], and its own background
     * work, integrations, store and setting change only. A setting change goes only from a page mounted with a grant
     * ([granted], the settings it was handed), and a task move or pin only from a panel that moves tasks.
     */
    fun allows(channel: String?, args: List<JsonElement>, panel: PhonePanel, granted: List<String>): PhonePanelRequest? {
        val request = channel?.let(PhonePanelRequest::of)?.takeIf { it in pageAsks } ?: return null
        val owns = when (request) {
            PhonePanelRequest.`pluginsInvoke`, PhonePanelRequest.`pluginsIntegrations` -> args.firstOrNull().text == panel.id
            PhonePanelRequest.`pluginsDb` -> args.firstOrNull()["extensionId"].text == panel.id
            PhonePanelRequest.`pluginsSettingsChange` -> args.firstOrNull().text == panel.id && granted.isNotEmpty()
            PhonePanelRequest.`taskRun`, PhonePanelRequest.`taskPin` -> panel.moves
            else -> true
        }
        return request.takeIf { owns }
    }
}
