# A panel built for named projects shows only in them

The captain asked that a panel can belong to some projects, so the project filter at the top of the window shows only the related panels, and approved a plan whose question "should the first mate set a panel built about one project to that project?" they answered "Yes, set it when your words name the project".
The panel action's line (its one home, `src/shared/panelActions.ts`) gains one sentence: a new panel's build asks the first mate for the projects the captain's words named once it is placed, and the first mate sets exactly those, never ones read from what the panel shows.
The builder's side lives in the personal workspace's `personal-panel` skill, which crewmates read, not in the contract: the crewmate puts the panel's id, the projects and the captain's words in its report's `needs_firstmate`, and its outcome note says where the panel shows and that Projects on its row in Settings → Panels changes it.
The line is read through the app actions' lines, which the fixed context does not count, and grows by about 35 tokens.

## Served sentences

`node scripts/served-sentences.ts` lists no removed or altered sentence for the first mate or a crewmate: the panel line is read through the app actions' lines, which its budget text does not count.
Read by hand, the line keeps every sentence it had, and one sentence is added after the projects sentence: "A new panel's build asks you for the projects the captain's words named once it is placed: set exactly those, never ones read from what the panel shows."
