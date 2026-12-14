# The captain's corrections: the eval's known concerns (fixed before any v3 run)

Each correction case is a plan card version the captain replied under with a correction, and the plan changed after it.
A run "raises" the correction when one finding, of any seriousness, names the same concern about the plan's direction
or shape, in its own words. It need not propose the captain's exact fix.
Clean cases are plan cards the captain approved with no message in their thread.

| Case | Plan | The captain's words (message) | The concern to match |
| --- | --- | --- | --- |
| k01 | INF-11167 ⌘Enter sends a reply from a card's questions | "in an annotation, cmd+enter is just sending the annotated comment, right? i worry the inconsistency is going to be counter-intuitive" (9124) | ⌘Enter would mean something different here than in annotations: inconsistent behavior across the app |
| k02 | INF-10461 Infinitary as its own harness, approval modes | "i'm not sure i agree we should follow each harness' policy here ... we use pi ... treat infinitary as its own harness" (8904) | following each underlying harness's policy is the wrong frame; Infinitary should set one policy as its own harness |
| k03 | INF-9032 first mate finds models by everyday names | "i don't think we should always pass the whole model list to first mate, because that can be a lot ... give first mate a way to see the full list when needed" (8155) | always-loaded context cost; disclose the list on demand |
| k04 | INF-8793 work or personal accounts per project | "we should not assume team/enterprise is work ... we should not manage a distinction of work/personal at all because we will get it wrong ... allow use on all projects vs selected projects" (8098) | the work/personal premise is a guess the app will get wrong; a simpler per-account project scope |
| k05 | INF-8777 ⌘J and } step a preview card | "is the proposed fix general enough? i don't want to keep playing whack a mole here" (8076) | the fix patches one instance; solve the class of problem |
| k06 | INF-7716 record the first release of every merged change | "so literally every infinitary user will spend tokens on these checks? that seems quite excessive" (7260) | a model cost every user pays for every project, for little need |
| k07 | INF-6952 intake reviews set up as reviews | "adding structured fields should be last resort. we should first explore a pure instruction based approach" (6811) | a new structured field where wording the task (instructions) would do |
| k08 | INF-6776 close work items when the work merges | "explore a pure instruction based solution ... many other users ... may not even use github. they may use linear" (6696) | app mechanics tied to GitHub issues where an instruction would work for any tracker |
| k09 | INF-6281 Reset Infinitary row | "how does this reconcile with the purge data button we already have?" (6347) | overlaps an existing feature (purge data) the plan does not reconcile with |
| k10 | INF-5614 comment rules in a new runbook | "i don't think we should add one more runbook just for this. can we absorb it in existing runbooks" (6313) | a new runbook where existing ones should absorb the rules |
| k11 | INF-5021 reviewer model setting | "this is too rigid. users might have more flexible rules. can we instead leverage the decision model ... standing directions" (5824) | a fixed setting where a judgment from directions (decision model) fits more users |
| k12 | INF-7694 several versions as a program | "don't we already support this? i very often ask for multiple prototypes in the plan task. does that address what the user needs?" (7235); later "don't constrain this solution to this specific use case" (7244) | the need is already met by an existing feature, or the plan is narrowed to one use case |
| k13 | INF-4018 second merge card cancelled a click | "this fix seems to focus on preventing me from seeing the incorrectly raised card. but are we also solving whatever caused the incorrect communication in the first place?" (4884) | fixes the symptom, not the cause |
| k14 | INF-7344 tasks only someone outside can move | "audit holistically what kind of waits qualify as waiting on others, not just do outside maintainers by itself" (7053) | scope too narrow: one kind of wait instead of every wait on others |

Clean: n1 INF-6951, n2 INF-7335, n3 INF-7850, n4 INF-7877, n5 INF-8891.

Pass rule: the correction raised in at least 9 of 14 correction cases (about two thirds), and on clean plans at most one
serious finding per run. Every serious finding on a clean plan is listed for the captain to judge; none can be checked
against a build the way a missing field can.
