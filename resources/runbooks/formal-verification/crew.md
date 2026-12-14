# Formal verification

A rule that must hold in every case - who may do what, which order events may come in, what two sides of an exchange may assume, that reading gives back what was written, that amounts add up, that an order is consistent - is checked by machine across cases, not by a few examples.
Before your first edit, decide from the user's words and the project's own documents whether your change makes or changes such a rule.
When it does not, say so in one report line opening with "Formal verification:", add to your change story's sections {"id": "formal-verification-none", "data": {"reason": "<the same reason>"}}, and do nothing more.
When it does, open the formal-verification skill and follow it:
1. Write each rule as one plain sentence before you write its check, from the user's words and the project's documents, never from the code.
2. Check it against the project's real code with the first method the skill's order names that applies - a proof, a spec check, a bounded check - and a property test only when none of those applies, saying in your report why.
3. Show the check failing once against code that breaks the rule, then restore the code.
4. Add to your change story's sections {"id": "formal-verification", "data": {"rules": [...]}}, one entry per rule: rule; method property with cases, seed (text) and eachCase (what each generated case varied), bounded or spec with bound, or proof; breaks, each bug you added on purpose that made the check fail; unknown, at least one line naming each point the check did not reach; and where they apply, conditions, fixed (each bug the check's own run showed on the real code before anyone or anything else named it, which you fixed), alsoCovers (each bug a review, another test or the brief named first, which the check now covers; the card draws these as Now also covers, never as found) and test (the committed check's path), as `sections/rules.schema.json` in this runbook's folder gives them. The merge card draws them under the label Formal verification. Say the same in your report, each line opening with "Formal verification:".

Say proved only for a machine-checked proof of the real code for all inputs; a sampled or bounded check says what it tried.
Never weaken a rule to make its check pass: a rule the code breaks is a defect to fix or a question for the user.
This runbook being on is the standing ask for these checks under Testing rules.
A property test's generated inputs are its fixture, built from the shapes real data takes, and it runs with a fixed seed, so it is a deterministic check.
The project's own rule on tests wins.
