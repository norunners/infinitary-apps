# Contributing

Infinitary Labs, Inc. licenses its own Infinitary source code and documentation under the MIT License (see `LICENSE` and `NOTICE`). Third-party material retains its own terms and notices.
[`infinitary-apps`](https://github.com/infinitary-labs/infinitary-apps) is the home for source, issues, pull requests and releases, not a mirror.
For a large change, open an issue to discuss it before sending a pull request.

## Contributor License Agreement

Before a contribution from outside the maintainers can be merged, its author accepts the [Contributor License Agreement](CLA.md).
You accept once, and it covers that contribution and every later one.
To accept, reply to your pull request with exactly this sentence:

> I agree that my submission is governed by the Contributor License Agreement

The pull request's "Contributor License Agreement" check then records your GitHub account, the pull request and the agreement's version in the project's public record issue, and passes.
Until you accept, the check fails and leaves one comment saying how.
Only the pull request's author can accept, and a new version of the agreement asks again.

Material that is not your own work goes in a separate submission (section 3 of the agreement): keep the copyright and license information it came with, and in the pull request's description write "Submission containing materials of a third party:" followed by the third party's name and any licenses or other restrictions you know of.

The maintainers' crew reviews an outside pull request only when it answers an issue labeled `accepted` or `pr-welcome`, or fixes a problem the crew confirms on `main`, so open an issue first for anything else.
The project's checks run on an outside pull request only after the crew has read the change and a maintainer has approved its runs, for each new version, and every one of them runs on GitHub's machines; how an outside pull request is checked and merged is in `docs/public-ci.md`, "Outside contributors".
A pull request adds a release note under `release-notes/changes/` when people using the app will notice the change, or an exclusion with a reason when they will not; a note for a feature, improvement or removal also names the docs site pages the pull request updated in `docsSite`, or says why none needs to in `noDocsSite`. The release-note check fails until it has them (`docs/release-notes.md`).

## Infinitary's Careful review

Raise an outside pull request with Infinitary at the Careful rigor level: an independent review, and live validation that the review accepted, of the pull request's newest version.
Open it from your own copy of the project with Infinitary, which writes its story and a record at the end of the description; after each later push, let Infinitary review and validate that version too, so the record names it.
A push that only rewords, reorders or squashes commits keeps the same files, so it keeps its review and live validation, and the record names the new version without another review.
The pull request's "PR raised with Infinitary's Careful review" check reads that record and passes; until then it fails and leaves one comment saying why.
A record written by another tool does not count (`docs/public-ci.md`, "The Careful review check"). Infinitary writes that record only for a project whose checks name it, as this project's Careful review check does.

## What happens after you open an issue or pull request

Open an issue from one of its forms: a problem, an idea or a question.
Inside the app, `/feedback` in the message box writes a problem or an idea for you, with the app's diagnostics and no personal details.
An issue opened from a form or with `/feedback`, and a new pull request from your own copy of the project, is labeled `needs triage` until the maintainers' crew answers, usually within two working days. Each answer opens with a line saying an AI agent working for the project's maintainer wrote it; a plain answer goes out under the maintainer's standing direction, and anything unusual waits for the maintainer.

The answer says what happens next, with a label:

- `accepted`: the project takes it on. A problem is reproduced before it is fixed, so it is accepted only once the maintainers' crew has made it happen on the version named in the answer; until then its first answer says it was read and keeps `needs triage`. An idea that rests on a number, such as lower cost or fewer tokens, is measured first: its first answer asks you what you measured and on what, unless you already said, and it is accepted only once the maintainers' crew has reproduced that measurement on the project's own records and the maintainers chose to build on it. If the maintainers later stop the work without shipping it, a new answer says so and closes the issue as declined.
- `released`: the release named in the answer holds the work, and the answer thanks you and closes the issue if it is still open.
- `pr-welcome`: the maintainers will not plan the issue themselves, but a pull request for it is welcome; the issue stays open.
- `waiting on author`: the answer asks you for something, such as more detail, the steps for a problem that did not happen when the maintainers' crew tried it, or a change. Your reply, or a new version of your pull request, puts it back in line.
- `duplicate`, declined or answered: the issue or pull request is closed, and the answer says why.

A pull request also waits on you while its "Contributor License Agreement" or "PR raised with Infinitary's Careful review" check fails; each check's comment says what it needs.
Once a maintainer approves its runs, a check that fails on your version labels it `waiting on author` with one automatic comment linking each failed check's log; the comment says when `main` is failing too, so a failure may not be yours. A new push, or a rerun that passes, puts it back in line.
When every check that failed also fails on `main`, the comment says so and nothing waits on you: a maintainer can run them again once `main` passes.
Leave "Allow edits by maintainers" on: the crew reviews a pull request only when it is on, and once your pull request is accepted, the maintainers' crew may bring it up to date with `main` on your own branch, so it still merges as yours. The crew does this only when the update leaves your change's behavior as it was, says what it changed in a comment first, and the "PR raised with Infinitary's Careful review" check reads that comment, so you need not raise the update again. Anything more comes back to you as a request.
Once a maintainer approves your pull request, it may wait for the project's next batch of changes: you see the approving review at once, the batch's own pull request links yours, and yours reads merged once that batch merges, with your commits on `main` unchanged under a merge commit. A push after the approval leaves the approved commits in the batch and the newer ones in your pull request for a new review.
Something that waits on you gets one reminder after 14 days, and closes 14 days after that reminder; you are welcome to pick it up again in a new one that links the old.
Each account without write access to the project may have at most 3 pull requests open at a time, drafts not counted, so please finish or close one before opening a fourth.

## How the code is worked on

`AGENTS.md` and the pages under `docs/` it points to (`docs/README.md`) are the project's own account of how it is built, tested and released, and they apply to people as much as to agents. The short version:

- Before merge, finish the smallest relevant proof for the current version; `docs/testing.md` says what each change runs and where.
- Weakening, skipping or deleting a test that was there before the change requires the captain's approval.
- Passing checks never grants merge permission.
- All UI work follows the design skill under `.claude/skills/infinitary-design/`.
- Commit subjects and pull request titles use `type(scope): summary` or `type: summary`, optionally with `!` and a `BREAKING CHANGE` footer. Types are `feat`, `fix`, `chore`, `test`, `refactor`, `docs`, and `perf`; scopes are open-ended. `feat`, `fix` and breaking changes drive release versions, so do not call a fix a feature to force a release.
- A pull request says why it is needed, what changed, what stood before and after, how it was verified, its risks, required actions and unfinished work.
  Infinitary-authored new pull and merge requests share the completion card's saved story (`docs/forge.md`, "Saved change stories"): public GitHub and GitLab carry native attachments, while other description hosts carry text and keep media on the card.
  Plain branches and local-only changes keep the same story on their completion card; existing PRs that predate stories keep the five-heading format.
  Evidence files are never committed; release-note hero pictures remain part of the change.

## Translations

The maintainers' crew writes every catalog language for each change that adds or rewords English, in the app catalog and on the docs site (`docs/i18n.md`, "Translating").
Native speakers are welcome to send corrections as pull requests touching only their language's lines (under `src/shared/i18n/messages/<tag>/` or `docs-site/src/content/docs/<tag>/`) and its glossary (`.claude/skills/infinitary-design/copy/glossary/<tag>.md`).
When a correction changes a term in the glossary, update every place that uses that term in the same pull request so the wording stays consistent.
A new language is welcome as one pull request once its issue is accepted: its catalog folder, its docs site pages and words, its phone strings and its glossary (`docs/i18n.md`, "Adding a language").
The maintainers' crew keeps that pull request up to date with `main`, writing your language for whatever `main` added meanwhile, and writes it in every later change once it merges (`docs/outside-intake.md`, "Carrying it to the merge").

## Reporting a security issue

Write privately to Infinitary Labs, Inc. at help@getinfinitary.com rather than opening an issue.
