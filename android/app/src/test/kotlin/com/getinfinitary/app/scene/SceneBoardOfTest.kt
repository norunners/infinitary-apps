package com.getinfinitary.app.scene

import com.getinfinitary.kit.PhoneTaskGroup
import com.getinfinitary.kit.PhoneWords
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/**
 * The scene reads its crew from the kit's board through `SceneBoard.of`, so a fact the board carries reaches the
 * scene's group and words as the Mac's `nowGroupOf` and the iPhone's `PhoneTask.state` read it.
 */
class SceneBoardOfTest {
    /** Each message reads as its own name, so a test sees which words the scene picked without the app's resources. */
    @Before fun words() {
        PhoneWords.source = object : PhoneWords.Source {
            override fun format(name: String, fills: List<Any>, count: Int?) = name
            override fun list(items: List<String>, or: Boolean) = items.joinToString()
        }
    }

    /** A running task whose computer asks the person for a step waits on them, so its crewmate sits with the waiting. */
    @Test
    fun aRequiredActionPutsItsCrewmateWithTheWaiting() {
        val board = SceneBoards.board(1, listOf(
            SceneBoards.task("asks", extra = arrayOf("requiredAction" to mapOf("state" to "pending"))),
            SceneBoards.task("runs"),
        ))
        assertEquals(PhoneTaskGroup.`waiting`, board.groups["asks"])
        assertEquals(PhoneTaskGroup.`working`, board.groups["runs"])
    }

    /** A queued task whose start is being prepared reads Starting, as its Tasks row does. */
    @Test
    fun aPreparedStartReadsStarting() {
        val board = SceneBoards.board(1, listOf(
            SceneBoards.task("next", extra = arrayOf("status" to "open", "activity" to null, "startAttempt" to mapOf("phase" to "preparing", "since" to 1.0))),
        ))
        assertEquals("phoneWorkStateStarting", board.tasks.single().state)
    }
}
