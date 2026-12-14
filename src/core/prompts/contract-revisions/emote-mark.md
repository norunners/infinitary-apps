# An emote is a mark in the words, not a tool call

INF-10096, from the captain's ask to make Infinitary clearly first in every area: a typed "hi" cost the first mate two model requests, the second only to read the emote tool's "Emote requested: greet".
A tool call needs its result served back, so any answer that emoted asked the model once more.
The `emote` tool is gone, and the first mate now writes one emote mark such as `<emote>greet</emote>` in the same answer as its words.
The host plays each mark as the words stream in and strips every mark from the closing words, so the reply line and a card thread never show one (`src/core/orchestrator/emoteMarks.ts`).
A played mark is the turn's reaction action, as the tool call was.

The rule's one home is the core: the emote sentence in the turn's closing paragraph now says how to write the mark and lists the emotes the tool's description listed.
The output-only retry's refusal no longer offers emote, since it is no tool to refuse or allow.
The tool's name, description and parameter (about 185 tokens) leave the tool surface and the core's emote sentence grows by about 135, so the fixed context shrinks by about 50 tokens, to 22,232 (`tests/firstmate-fixed-context.test.ts`).

## Removed or altered sentences

From `node scripts/served-sentences.ts`:

1. prompt: "You may call emote for one motion reaction; use it only as fitting visual acknowledgement, never instead of a required card or action."
   Moved: "For one motion reaction, write one emote mark such as <emote>greet</emote> in the same answer as your words, never in an answer of its own; the app plays it and strips it, so the captain never reads it; use it only as fitting visual acknowledgement, never instead of a required card or action."
2. tool emote: "One brief, motion-only first mate emote: greet - hello; celebrate - good news; ponder - thinking; confused - something went wrong; fidget - idle play."
   Moved: "The emotes: greet - hello; celebrate - good news; ponder - thinking; confused - something went wrong; fidget - idle play; ..."
3. tool emote: "Reply emotes play as your turn ends: nod - got it, instruction understood; salute - on it, work sent out; tick - all set, a change you made; tuck - noted, something kept; aww - captain's thanks or praise, any time."
   Moved: "... nod - got it, instruction understood; salute - on it, work sent out; tick - all set, a change you made; tuck - noted, something kept; aww - the captain's thanks or praise."
4. tool emote: "The app already nods, tucks or ticks on a captain turn's steer, note or personalize."
   Moved: the same sentence, now in the prompt.
5. tool emote · emote: "The supported character emote to perform"
   Dropped: "The supported character emote to perform", since the mark's name is the emote and the prompt lists them.

The output-only retry's refusal drops "or react with emote." and keeps the rest.
