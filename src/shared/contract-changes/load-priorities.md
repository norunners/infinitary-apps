The `inf:computer:load` order gains an optional `priorities` map: each of that computer's tasks whose priority is not normal (2), by task id, to its priority from 0 (urgent) to 3 (low).
A computer that runs work with this change starts waiting heavy runs by that priority, then by join time, and names a run's priority in its line facts when it is not 2.
Each run in the order's answer, and in every load snapshot, gains an optional `priority`, present only when it is not 2.
An older computer reads past the map and keeps starting runs in the order they joined.
An older home sends no map, so every task on a newer computer's line reads as normal and its runs start in the order they joined.
