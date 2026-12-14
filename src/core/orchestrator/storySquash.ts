import { createHash } from "node:crypto";
import type {
  ChangePresentation,
  ChangePresentationRecord,
  PresentationPublication,
} from "@shared/changePresentation";
import { appTool } from "../axi/appToolWords";
import {
  changeTitle,
  type Forge,
  type ForgeChange,
  presentationCommitMessage,
  presentationLines,
} from "../forge";

/** Binds a reconciliation to the public reading, including the request and code it describes. */
export function squashReading(change: ForgeChange, title = change.title): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        change.number,
        change.headSha,
        title,
        presentationLines(change.body ?? ""),
        ...(change.contributorDescriptionHash ? [change.contributorDescriptionHash] : []),
      ]),
    )
    .digest("hex");
}

/** A renewed reading never overwrites a person's text or transfers a decision to another story. */
export function publishedSquash(
  story: ChangePresentation,
  record: ChangePresentationRecord,
  region: string,
  change: ForgeChange,
  inComment: boolean,
  publicTitle = change.title,
): ForgeChange {
  const reading = squashReading(change, publicTitle);
  const approved = record.reconciledSquash;
  const expected = [story.projectText, region].filter(Boolean).join("\n\n");
  const expectedTitle =
    record.published?.observedTitle ??
    (inComment ? undefined : (record.published?.title ?? story.title));
  const squash =
    approved?.revision === story.revision && approved.reading === reading
      ? approved
      : (expectedTitle === undefined || publicTitle === expectedTitle) &&
          record.published?.contributorDescriptionHash === change.contributorDescriptionHash &&
          presentationLines(change.body ?? "") === presentationLines(expected)
        ? story.squash
        : undefined;
  if (!squash)
    throw new Error(
      `Read the current pull request text and saved story. Reconcile the squash subject and body under the project's instructions, then call ${appTool("open_change")} with presentation ${story.revision} and recovery.squash {reading: "${reading}", subject, body}. This records only the commit message; it does not edit the pull request or approve a merge.`,
    );
  const title = inComment ? story.title : change.title;
  return {
    ...change,
    ...(inComment ? { title } : {}),
    ...(squash.subject !== title ? { squashSubject: squash.subject } : {}),
    squashMessage: squash.body,
  };
}

/** A refreshed publication keeps its original comparison with the contributor's words. */
export function observedSquashSource(
  forge: Forge,
  story: ChangePresentation,
  fresh: ForgeChange | null,
  observed: PresentationPublication | undefined,
): Pick<PresentationPublication, "observedTitle" | "contributorDescriptionHash"> {
  return {
    ...(fresh && (forge.storyInComment || story.version === 1)
      ? {
          observedTitle: observed
            ? (observed.observedTitle ?? (forge.storyInComment ? undefined : observed.title))
            : changeTitle(forge.kind, fresh),
        }
      : {}),
    ...(fresh?.contributorDescriptionHash
      ? {
          contributorDescriptionHash: observed
            ? observed.contributorDescriptionHash
            : fresh.contributorDescriptionHash,
        }
      : {}),
  };
}

/** A batch displays the public title but writes the authored subject and body to Git. */
export function batchSquash(story: ChangePresentation): {
  title: string;
  body: string;
  squashSubject?: string;
} {
  if (!story.squash)
    throw new Error(
      "Prepare this older branch story again with its intended squash subject and body before delivery.",
    );
  return {
    title: story.title,
    ...(story.squash.subject !== story.title ? { squashSubject: story.squash.subject } : {}),
    body: presentationCommitMessage(story),
  };
}
