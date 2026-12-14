# Formal verification

Read each rule the change states against the user's words and the project's documents, never against the code.
Each of these is a finding:
- a rule that restates what the code does instead of what the user asked;
- a check whose expected answer comes from the code under test;
- a check with no recorded failure against code that breaks its rule;
- a spec check with no test tying it to the real code;
- a check of a written spec declared as method bounded, which says the real code ran;
- a later method in the skill's order used where an earlier one applied, with no reason in the report, such as a property test for an order of events with no spec check;
- a claim word stronger than its method, such as proved for a sampled, bounded or spec check;
- a fixed entry the check's own run did not find first, such as a bug a review, another test or the brief named before the check ran, which belongs in alsoCovers;
- a change that makes or changes a rule that must hold in every case and states none.

A rule the user's words leave unsettled is a question for the user, not a finding to fix by choosing.
The project's own rule on tests wins over this section.
