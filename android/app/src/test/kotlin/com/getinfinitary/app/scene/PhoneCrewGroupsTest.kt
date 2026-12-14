package com.getinfinitary.app.scene

import com.getinfinitary.kit.bool
import com.getinfinitary.kit.get
import com.getinfinitary.kit.isNull
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Port the crew scene's painters and replay the desktop traces from generate-phone-scene.ts. The iPhone's own intent
 * (PhoneCrewGroupsTests): grouping the crew animation by project (docs/crew-orbits.md, "Grouping by project") seats each
 * crewmate in the group the desktop's own rule picks (src/renderer/src/character/crew/crewGroups.ts), read for rosters
 * across the captain's answers on the middle ring and an away computer.
 */
class PhoneCrewGroupsTest {
    init { SceneFixtures.install() }

    @Test
    fun thePhonesGroupsMatchTheDesktopsForEachRoster() {
        val readings = SceneFixtures.readings("PhoneCrewGroups")
        val projects = readings["projects"].list.map { PhoneCrewGroups.Project(it["id"].text!!, it["name"].text!!, it["builtIn"].bool!!) }
        val rosters = readings["rosters"].list
        assertTrue(rosters.isNotEmpty())
        for (roster in rosters) {
            val name = roster["name"].text!!
            val projectOf = roster["crew"].list.mapNotNull { m -> m["project"].text?.let { m["id"].text!! to it } }.toMap()
            val crew = roster["crew"].list.map { PhoneCrewGroups.Crew(it["id"].text!!, it["computer"].text!!, it["away"].bool!!) }
            val plan = PhoneCrewGroups.plan(roster["grouping"].text!!, projects, { projectOf[it] }, roster["focus"].text, crew)
            val desktop = roster["plan"].takeUnless { it.isNull }
            assertEquals(name, desktop?.get("middle")?.text, plan?.middle)
            assertEquals(name, desktop?.get("groups")?.list?.map { it["id"].text }, plan?.groups?.map { it.id })
            assertEquals(name, desktop?.get("groups")?.list?.map { it["name"].text }, plan?.groups?.map { it.name })
            val groups = roster["groups"].takeUnless { it.isNull }
            if (plan == null || groups == null) {
                assertNull(name, plan); assertNull(name, groups); continue
            }
            for (member in crew) {
                assertEquals("$name, ${member.id}", groups[member.id].text, PhoneCrewGroups.group(plan, projects, { projectOf[it] }, member))
            }
        }
    }

    private fun task(id: String, project: String, parent: String? = null, program: Boolean = false) =
        SceneBoards.task(id, project).apply {
            parent?.let { put("parentId", it) }
            if (program) put("program", true)
        }

    private val piers = listOf(
        mapOf("id" to "north", "name" to "north-pier", "repo" to mapOf("name" to "north-pier", "kind" to "git")),
        mapOf("id" to "south", "name" to "south-pier", "repo" to mapOf("name" to "south-pier", "kind" to "git")),
    )

    /**
     * docs/crew-orbits.md, "Grouping by project": a program draws once, where its live parts run, as the desktop's
     * routePrograms. The phone's focus moves north-pier's live part from its project's group to the first mate's ring, and
     * its program moves with it instead of keeping a copy in the group it left.
     */
    @Test
    fun aProgramDrawsOnceWhereItsLivePartsRunWhenTheFocusMovesThem() {
        val board = SceneBoards.board(
            1, listOf(task("survey", "north", program = true), task("north-part", "north", parent = "survey"), task("south-crew", "south")), piers,
        )
        val cache = PhoneSceneRoster.Cache()
        fun drawnAt(focus: String?) = cache.read(board, emptyList(), "Mac", true, 1, 1, "project", focus)
            .computers.filter { c -> c.programs.any { it.id == "survey" } }.map { it.id }
        assertEquals("Two projects' crew and no focus: north-pier keeps its own group", listOf("project:north"), drawnAt(null))
        assertEquals("Focused on north-pier, its program sits with the first mate alone", listOf("home"), drawnAt("north"))
        assertEquals("At All projects it goes back to north-pier's group alone", listOf("project:north"), drawnAt(null))
    }

    /**
     * docs/crew-orbits.md, "Grouping by project", as the desktop lists only the plan's groups: a program between stages
     * keeps the group its parts last ran in, draws nothing while the focus makes that project the middle, and comes back to
     * the group at All projects, never drawn alone in a group the plan does not have.
     */
    @Test
    fun aProgramBetweenStagesDrawsNothingWhileItsGroupLeavesThePlan() {
        val cache = PhoneSceneRoster.Cache()
        val running = SceneBoards.board(
            1,
            listOf(task("survey", "north", program = true), task("north-part", "north", parent = "survey"), task("north-crew", "north"), task("south-crew", "south")),
            piers,
        )
        val between = SceneBoards.board(2, listOf(task("survey", "north", program = true), task("north-crew", "north"), task("south-crew", "south")), piers)
        fun read(board: SceneBoard, revision: Int, focus: String?): Pair<List<String>, List<String>> {
            val roster = cache.read(board, emptyList(), "Mac", true, 1, revision, "project", focus)
            return roster.computers.map { it.id } to roster.computers.filter { c -> c.programs.any { it.id == "survey" } }.map { it.id }
        }
        assertEquals(listOf("project:north"), read(running, 1, null).second)
        assertEquals("Between stages it keeps north-pier's group", listOf("project:north"), read(between, 2, null).second)
        val focused = read(between, 2, "north")
        assertEquals("Focused on north-pier, no group is left for north-pier alone", listOf("home", "project:south"), focused.first)
        assertEquals("Its group left the plan, so the program draws nothing, as on the desktop", emptyList<String>(), focused.second)
        assertEquals("At All projects it is back in north-pier's group", listOf("project:north"), read(between, 2, null).second)
    }
}
