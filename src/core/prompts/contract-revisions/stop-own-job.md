# Stop one's own background job

An investigation of a slow rebuild found a Pi crewmate waiting an hour on its own earlier test job, which held its working copy: nothing it could run stopped one job, since the job manager stopped jobs only for a whole task or at quit, and the job's heavy run had taken its own place in the line, out of reach of its group. The captain approved part H of that plan: a crewmate stops one of its own background jobs by its id.

The command is served in three places: the bash tool's job receipt (`backgroundJobReceipt`, `src/core/pi/bashWords.ts`), served only to a shell that has the load command; the load command's own help and `cancel` description; and a timed wait's steer about a job the job manager runs, which names the job's id and the cancel. The stopped job's end is the existing `job-exit` wake, worded as a job the crewmate stopped. The first mate's fixed prompt is unchanged; a receipt grows by about 15 tokens by the app's characters-per-four estimate.

## Served sentence ledger

- Added to the job receipt: To stop it early, run `infinitary-load-axi cancel <job id>`.
- Added to the job-exit wake: background job <id> stopped: you stopped "<command>" after <duration>, and it exited <code>.
- Altered in the timed wait's steer, for a job the job manager runs: if it is stuck or waiting on something that will not come, stop it with `infinitary-load-axi cancel <job id>` and say so. The steer also names the job's id; a Claude client's background task keeps "stop it and say so".
- Altered in the load command's help: Use `infinitary-load-axi cancel <id>` to stop one of this task's runs, waiting or running, or one of its background jobs whose start named this command, by that id; never stop a run by its command text or a process number.
- Altered in the load command's `cancel` description: it also stops one of this task's own background jobs whose start named this command, by the id it gave, reaches the groups of the programs the job started, and its end reaches the crewmate once.

`node scripts/served-sentences.ts` lists no removed or altered sentence in either fixed prompt: every line above is a tool answer, a command's help or a wake, outside the prompts it measures.
