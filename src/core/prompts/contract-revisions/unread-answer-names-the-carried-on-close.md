# The unread-answer refusal names the carried-on close

INF-10365, filed by the weekly reach audit of Nov 30 to Dec 7 (INF-10346), whose card the captain answered with "Stay soft; its refusal names the carried-on close".
In two weeks the first mate passed the `decisions` hold three times by recording the captain's reply under an answer card as an override, after starting the work that reply asked for.
The close carried on by work started with `spawn_crewmate`'s `from_card` naming that card already passes the hold, but the refusal it met named only the override.

What the first mate is now told, when its own close of an answer task is refused because the captain has not read the answer:

- Before the override sentence, the refusal names the way that passes it with no override: work the captain's reply under its card asks for, started with `spawn_crewmate` `from_card` naming that card, carries it on, and closing the answer task with why `carried_on` and `carried_by` naming that task passes the hold.
  While its crewmate's card is up the refusal names that card's id.
- Once no card of its crewmate is up, the refusal also says its crewmate's report with `finished` true passes it.
- A `carried_on` close whose carrier was not started from that card is told so.

The hold stays soft and gains no way of its own, since the same hold covers a card that still asks and a wait on the captain, which only the captain's words pass.
Home: the refusal's own words (`DoneClose.openDecision`); no tool description or core sentence changes, so the fixed context does not grow, and `node scripts/served-sentences.ts` lists no removed or altered sentence.
