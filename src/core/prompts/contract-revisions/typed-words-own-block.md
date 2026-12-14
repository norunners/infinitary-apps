# The captain's typed words reach the model as a text block of their own

The captain approved a plan to make Infinitary fit outside measuring tools, which replay a recorded conversation by matching the words a person typed against a whole text block of the request.
Until now the first mate's input was one string: the context block, any wakes, then `[user]` and the captain's words, so no text block ever held the words alone.
A crewmate's Crewmate tab line and card thread reply were one string with their lead the same way.

What the first mate and a crewmate are now served:

- The words of a captain turn, a Crewmate tab line and a thread reply are a text block of their own, after the block that holds the context, the frame header and the `[user]` label, or the lead.
  The renderer marks the words (U+2064 on each side, `typedWords`), and each backend cuts its user text into text blocks at the marks and drops them (`servedTextBlocks`).
- A note the host adds after the words, such as pictures that could not be kept, follows in a block of its own.
- The blocks joined are the text served before, byte for byte, so no served sentence is added, removed or reworded, and the served frame's segments, headers and origins are unchanged.

The stored input keeps the marks: the inbox row's words, a Pi or Antigravity session record, a read's hash and an order to another computer hold one string, while a Claude session record holds the text blocks it sent. The readers that take words from a stored input drop the marks first, and the Crewmate transcript joins a user entry's text blocks with nothing between them, so it reads every backend's record alike.

Considered and not built: a typed list of blocks through the session contract. Every session, its stand-ins and the order to another computer would carry a new shape, where a mark in the one string crosses all of them unchanged.

Homes: the captain-turn, crewmate-tab-line and thread-reply wakes.
The fixed context does not grow.
