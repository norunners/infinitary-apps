# Website work is the crew's, done in a task's browser

INF-10718's nightly audit (finding 2, which the captain chose to start) found account setup on websites reaching the captain as steps to do by hand four times in one day: a Google Play developer account step, a payments profile the captain answered was "in my infinitary-business repo", an eight-step Workspace card that drew six thread questions, and a Workers Paid step the captain had already done.
The crew's task browser could do all of it but the sign-ins and the two purchases.

What the crew and the first mate are now told:

- The fleet-work text (both personas): before asking the captain for a fact, search their saved knowledge and their projects for it; work on a website, such as opening an account or filling in a profile, is the crew's, done in a task's own browser, where the captain gives only a sign-in, a code, a payment or a choice, never steps to follow by hand.
- The card contract's plan declaration (answer crewmates): its example of a step only the captain can give no longer names an account.
- `emit_card`'s `required_actions` description: check whether the criterion already holds and declare no step already done; a step takes an optional `site`, the host of the website it is done on, so the captain can hand it to a task's browser.
- The about line of a reply on a step's card (a per-turn fact, not the fixed context): for a step that names a site, its "Do it in the crew's browser" choice asks the crew to do the step on that site in a task's browser; the first mate starts a crewmate task with the step's words, which asks the captain there only for a sign-in, a code, a payment or a choice, then drops the step with `replaced_by` naming it.

The host holds the rest: a step whose actions all complete by hand and that names a site gets the "Do it in the crew's browser" choice on its card, which, like It failed, reaches its thread and completes nothing.

Homes: the website and fact rules are the fleet-work text's, the step's fields and the criterion check are the `required_actions` description's, the plan example is the card contract's, and the click's handling is the step card's about line.
The words cost about 75 more tokens in each persona's fixed prompt and about 50 more on the `required_actions` description, which every role's emit_card carries; the about line grows by about 60 tokens only on a reply under a step that names a site.

Served sentences altered (`node scripts/served-sentences.ts`, plus the answer-only card contract the budget reading does not serve):

1. tool emit_card · required_actions: "… completion (manual with label, or device-version with deviceId and minVersion), and on a plan card's step only, when?" now names "optional site (the host of the website a step is done on, such as example.com, so the captain can hand it to a task's browser)" before the when. Mark: kept, one field added.
2. tool emit_card · required_actions: "Check available access and tools first; keep crew work with the crew …" now reads "Check available access and tools first, and whether the criterion already holds: declare no step already done; keep crew work with the crew …". Mark: kept, one check added.
3. command infinitary-card-axi emit · --required-actions: the same two sentences, served from the same description. Mark: kept, as 1 and 2.
4. card contract, plan declaration: "… each step only the captain alone can give, such as a purchase, an account or a request in their name, …" now reads "such as a purchase or a request in their name". Mark: dropped "an account", the change the captain chose: opening an account is crew work in a task's browser, with the captain's sign-in.
