# A conversation page for one project

A request for a page of the conversation (`inf:conversation:thread`) may carry `projectId`, the project a window or the phone is focused on.
The page then holds only the rounds about that project and the rounds about no project, and reads on past the rest so it stays full (docs/project-focus.md).
A home from before ignores the field and answers every project's rounds, as it did.
