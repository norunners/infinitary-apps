# Program parts that combine several parts' work

The captain approved INF-10622's plan, "program parts that combine several branches", and its part combine-parts builds this.
A program's Gather could return only one part's code as its branch, so work several parts changed could not ship together.

What changed for a crewmate:

- `task()`'s `from` takes a label or a list of labels. A list of two or more files a part that starts at the branch work goes into and brings in each listed part's saved work; a list of one is that label, and an empty list is no `from`. Every part `from` names is waited on as `after`'s are. Home: the Programs crew skill's dialect line, which names the rule once.
- The Gather shape says to combine several parts' code with one part `from` all their labels, returned as the `branch`. Home: the Programs crew skill's six shapes.
- A combining part's brief has a new line naming each listed part closed done with saved work, by key, title and commit, in order, asking for each as one commit of its own (for example `git merge --squash`), skipping one already in, resolving every clash and making the whole project build and pass; it names each part left out because it was dropped or saved nothing. Home: the builder's brief (`renderMergeFromLine`).

The first mate's served text is unchanged: no tool description, parameter, wake or core line moves, so its fixed context is the same size.
The skill is read on demand and is outside the crewmate's fixed context.
