# A crew-stopped task the captain keeps waiting records their stop

An outside request (#1001) showed the card saying a task is standing still coming back again and again after the person moved the task to the backlog, said to keep it paused and chose Leave it.
Its reproduction found that the next-move wake for a task its crew stopped told the first mate to put the stop to the captain on a card, but never said to record the captain's answer when they say to keep it waiting, so nothing marked the task as stopped by the captain and the question kept coming back.
The next-move wake for other parked work already says to record that stop with `update_task` `captain_stop`.

What the first mate is now told:

- The next-move wake for a task its crew stopped says, after putting the stop to the captain on a card naming it, that when they say to keep it waiting the first mate records that with `update_task` `captain_stop` true.

Home: the next-move wake for a task its crew stopped; the general next-move wake keeps its own sentence on `captain_stop`.
That wake's sentence "otherwise put the stop to the captain on a card naming it in task_id, or drop it with update_task drop and a reason if it is no longer needed" is altered only by the added clause; its meaning is otherwise kept.
The first mate's fixed context does not grow: a wake is served only when it comes, and this one gains about twenty tokens.
