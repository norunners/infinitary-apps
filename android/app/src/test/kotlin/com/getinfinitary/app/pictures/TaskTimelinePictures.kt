package com.getinfinitary.app.pictures

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.getinfinitary.app.LocalPalette
import com.getinfinitary.app.PhoneLook
import com.getinfinitary.app.PhoneTheme
import com.getinfinitary.app.TimelineContent
import com.getinfinitary.kit.PhoneTaskTime
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text

/** A working task's Timeline tab, from the desktop's own recorded read (`PhoneTaskRecord.generated.json`). */
@Composable
fun TaskTimelinePicture() = PhoneLook {
    val row = StandInComputer.recorded("PhoneTaskRecord.generated.json")["cases"].list
        .single { it["name"].text == "working, its time read" }["row"]
    Box(Modifier.fillMaxSize().background(LocalPalette.current.background).padding(PhoneTheme.space4)) {
        TimelineContent(PhoneTaskTime.read(row["time"])!!)
    }
}
