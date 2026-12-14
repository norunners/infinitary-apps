# A task's first tag reads the host's tags and says when it cannot

Finding 1 of INF-12051's nightly session audit, which the captain chose to start: three times they asked to hear when merged work reached an alpha, every alpha held it, and no note came.
Each watch read `first_tag`, which read the tags kept in the project's folder; the app's own fetches skip tags, so the folder's newest tag was several alphas old and the read answered null.

A merged task's by-key `tasks` read now works `first_tag` out with the same reader as a tag wait: it lists the tags of the project's origin, fetches only the commits of matching tags the folder lacks, and tests ancestry.
When origin's tags cannot be read, the row gives `first_tag_unread` with git's reason instead of `first_tag`, so a failed read never looks like work no tag holds yet.

The first mate is now told that a read giving `first_tag_unread` could not read the project's tags, to say so and why, and never to say the work has not shipped.

Each rule this revision adds names its one home:

- Answering from `first_tag_unread`: the core, beside the sentence on answering from `first_tag`.

The new sentence adds about 30 tokens to the fixed context.
