# Each task's short title, written with its title

The captain asked for crew labels that can show "a short max-3-word desc of the task", and approved INF-13224's plan, whose part task-short-title gives every task an optional short title written by whoever writes its title (docs/task-record.md, "A task's short title").

What the first mate is now told:

- `create_task` takes `short_title`: the task's name in at most three words and 24 characters, in the title's language, where a label holds only a few words; it is asked for with every title.
- `spawn_crewmate` takes the same `short_title`, as `create_task`'s.
- `update_task` takes the same `short_title`, and says that a new title without one drops the old short title.
- The start-plan guide's `changes` shape names `short_title?` beside `title?`, and that a new title without one drops the old.

What a crewmate is now told:

- `file_followup` and `start_program` take the same `short_title`, with the same words.
- A plan card's `parts` name `short_title` beside `title`: its name in at most three words and 24 characters, in the title's language.

A short title past its room is refused naming the room, its words and its length, as a title is; the refusal is the call's answer, so no served sentence repeats it.

Homes: `create_task`'s `short_title` parameter for the first mate, which `spawn_crewmate` and `update_task` point to; the same parameter on `file_followup` and `start_program` for a crewmate; `emit_card`'s `parts`; the start-plan guide.

Altered served sentences (`node scripts/served-sentences.ts`):

1. Crewmate, tool `emit_card` `parts`, and its command `infinitary-card-axi emit --parts`: "each {id (kebab-case), title (at most 64 characters), goal" now reads "each {id (kebab-case), title (at most 64 characters), short_title (its name in at most 3 words and 24 characters, in the title's language), goal". Mark: kept (says all it did, and adds the short title).
2. First mate, the start-plan guide: "title?, goal?" now reads "title? with short_title? (a new title without one drops the old), goal?". Mark: kept (says all it did, and adds the short title).

Cost: the first mate's fixed context grows by about 70 tokens across three tool parameters, and a crewmate's by about 90 across two tool parameters and the parts sentence; both stay within their budgets (`tests/firstmate-fixed-context.test.ts`, `tests/crewmate-fixed-context.test.ts`).
