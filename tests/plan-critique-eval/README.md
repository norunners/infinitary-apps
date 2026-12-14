# Plan critique eval

This eval scores the words a plan critique runs on (docs/delivery-rigor.md, "Critiquing a plan").
Each case is a plan card as it was shown, with the words that asked for it, the planner's report and the code at main then.
A correction case is a plan card version that drew a correction and changed after it; a clean case is a plan card approved with no message in its thread.
A run raises a correction when one finding, of any seriousness, names the same concern about the plan's direction or shape.

- `corrections.md` lists the cases and the concern each correction case must raise, fixed before any run.
- `build_cases2.py` builds the case folders read-only from an app's record and a clone of this repository.
- `run-one.sh` runs one critic on one case; `extract.py` pulls each run's verdict, reads and usage from its stream.

A run's scores go in the change that chose its words, not in this folder.
