# Each progress dot's word names its step

An outside request (#413) showed a task's progress line with each step's state, such as Done or Next, under its dot instead of the step's name.
INF-10977's plan, which the captain approved, served new words for that dot after a check on real crewmates (INF-10979): with them, gpt-6.2-astra wrote no state or shifting word under a dot in 4 sessions, against 2 of 4 with the old words.

What a crewmate is now told:

- `note_progress`'s `plan` item `short`: the step's own name in a word or two, such as Tests or Push; it stays the same while the step moves and differs from the other steps' words; its dot already shows done, current or next, so it never names a state, nor a form like Reviewing or Confirmed.
- `note_progress`'s description: the captain sees one dot per item with its word under it, and the whole list.

Home: the `short` field's description, in the one `note_progress` entry that serves Pi, Claude and the command form; the description's sentence only says what the captain sees.
A crewmate's fixed context grows by about 67 tokens; the first mate's is unchanged, since it does not carry `note_progress`.

Served sentences altered (`node scripts/served-sentences.ts`):

- "The captain sees dots and a list: under eight items, one current at a time." became "The captain sees one dot per item with its word under it, and the whole list: under eight items, one current at a time." Kept, meaning widened: it now names one dot per item and its word.
- "A word or two under its dot" became the `short` description above. Kept, meaning widened: it still asks for a word or two and now says what the word names.
