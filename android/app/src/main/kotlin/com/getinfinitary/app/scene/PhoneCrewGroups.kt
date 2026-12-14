package com.getinfinitary.app.scene

import com.getinfinitary.kit.PhoneComputerPresence

/**
 * Grouping the crew animation by project (docs/crew-orbits.md, "Grouping by project"), while the computer's Appearance
 * groups it so: a port of the desktop's src/renderer/src/character/crew/crewGroups.ts (`groupPlanOf`, `groupOf`),
 * replayed against that rule's own readings in PhoneCrewGroupsTest.
 *
 * - A crewmate whose computer is away (out of reach, or not known to be in reach) stays in that computer's frozen group.
 * - The built-in projects, Scratch and the app's own workspace, always sit with the first mate.
 * - So does the middle project: the only project of the person's own with crew, else the phone's project focus, else none.
 * - Every other crewmate sits in its project's group.
 * - A crewmate whose project the board does not name yet keeps its computer's group.
 */
object PhoneCrewGroups {
    const val HOME = "home"

    /** A project group's id is this, then the project's id: never a computer's id. */
    const val PREFIX = "project:"

    data class Project(val id: String, val name: String, val builtIn: Boolean)
    data class Crew(val id: String, val computer: String, val away: Boolean)
    data class Group(val id: String, val name: String)
    data class Plan(
        /** The project that orbits the first mate at full size, or none. */
        val middle: String?,
        /** The project groups that hold crew, in the board's order. */
        val groups: List<Group>,
    )

    /** Scratch (no repository) or the app's own workspace (a `personal` repository), as the desktop's `builtInProject`. */
    fun builtIn(project: SceneBoard.Project): Boolean = !project.repo || project.repoKind == "personal"

    /** The plan for this roster, or null for grouping by computer: the switch is off, or the board names no projects. */
    fun plan(grouping: String, projects: List<Project>, projectOf: (String) -> String?, focus: String?, crew: List<Crew>): Plan? {
        if (grouping != "project" || projects.isEmpty()) return null
        val byId = LinkedHashMap<String, Project>(); for (p in projects) byId.putIfAbsent(p.id, p)
        val own = HashSet<String>()
        for (member in crew) if (!member.away) {
            val project = byId[projectOf(member.id) ?: ""]
            if (project != null && !project.builtIn) own += project.id
        }
        val focused = focus?.let { byId[it] }
        val middle = if (own.size == 1) own.first() else focused?.let { if (it.builtIn) null else it.id }
        return Plan(middle, projects.filter { it.id in own && it.id != middle }.map { Group(PREFIX + it.id, it.name) })
    }

    /** The group a crewmate sits in under `plan`; a project the board does not name keeps its computer. */
    fun group(plan: Plan, projects: List<Project>, projectOf: (String) -> String?, member: Crew): String {
        if (member.away) return member.computer
        val project = projects.firstOrNull { it.id == projectOf(member.id) } ?: return member.computer
        return if (project.builtIn || project.id == plan.middle) HOME else PREFIX + project.id
    }

    /** Each active crewmate's group on this board, by task id, and the plan; null groups everyone by computer. */
    fun read(
        board: SceneBoard?, tasks: List<SceneTask>, presence: List<PhoneComputerPresence>, grouping: String, focus: String? = null,
    ): Pair<Plan, Map<String, String>>? {
        if (board == null) return null
        val projects = board.projects.map { Project(it.id, it.name, builtIn(it)) }
        val projectOf = HashMap<String, String>(); for (task in tasks) projectOf.putIfAbsent(task.id, task.projectId)
        val crew = tasks.map { task ->
            val computer = PhoneSceneRoster.computerID(task)
            Crew(task.id, computer, computer != HOME && presence.firstOrNull { it.id == computer }?.inReach != true)
        }
        val plan = plan(grouping, projects, { projectOf[it] }, focus, crew) ?: return null
        val groups = LinkedHashMap<String, String>()
        for (member in crew) groups.putIfAbsent(member.id, group(plan, projects, { projectOf[it] }, member))
        return plan to groups
    }
}
