package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement

data class ActivityLine(val kind: String, val taskKey: String?, val text: String, val at: Double) {
    companion object {
        /** Its words in the phone's language from the fact beside them (`PhoneWords.line`). */
        fun read(value: JsonElement, home: String? = null): ActivityLine {
            val f = PhoneFields.of(value)
            return ActivityLine(f.string("kind"), f.stringOr("taskKey"), PhoneWords.line(f, home), f.double("at"))
        }
    }
}
