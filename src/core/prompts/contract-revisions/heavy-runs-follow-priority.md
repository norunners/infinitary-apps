# Heavy runs follow task priority

INF-10591's approved plan, part 1 (the captain's "only runs of its own priority pass it"): a computer's heavy-run line starts waiting runs by their task's priority, then by the time they joined.
`create_task`'s `priority` parameter now also says that P0 to P3 name 0 to 3, so a person's "P0" reaches the parameter as 0; its home stays that one parameter description.
The heavy-run line-wait wake's run facts carry `priority` when the run's task is not normal (2), read from the line that holds the run; a normal run's facts are unchanged.
The first mate's fixed context grows by 5 tokens, to 22,333 (`tests/firstmate-fixed-context.test.ts`).
