# Hand new coverage to the work it tests

INF-12216 part 3: nine new journeys were attributed to main although main had no such tests. The `check_change` diagnosis parameter distinguishes evidence of the same test failing on untouched main from the job's status. Adding the test makes its failure an own regression; editing an existing test still rules out a flake but does not erase its main baseline.

The delivery runbook owns the repair choice: make the new test pass for this change, or remove it and hand it to the owner of the unbuilt work it needs. The report names the owner, the story names the missing coverage, and pre-existing tests keep the project's removal rules. `file_followup` admits deferred coverage with no owner without filing a failure on main. These are crewmate instructions, not a new host verdict or merge permission.

At four characters per token, the tool descriptions add about 42 tokens; the enabled delivery runbook adds about 140 more. The first mate's instructions do not grow.
