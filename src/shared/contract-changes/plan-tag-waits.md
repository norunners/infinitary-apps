A part in a crewmate's plan card's `planParts` (`inf:work:card`), and a required action, gain the optional `moment` (only `tag`) and `moment_tag`: the tag wait a plan card's part or step names, which start_plan sets as filed work's tag moment (docs/task-graph.md, "A part or step that waits for a tag").
A home without this change drops both fields, so the part or step is filed without the tag wait and the first mate can still add it with update_task, as before.
A computer without this change never sends them, so its crewmates' plan parts and steps wait for no tag.
