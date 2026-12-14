A standing direction may name the task whose finish retires it: a direction change takes an optional `until` naming that task, and a direction's row and each revision in its history carry `until` with the task's id and key.
An older side never sends `until`, and reads a direction without it as one that only a change retires.
