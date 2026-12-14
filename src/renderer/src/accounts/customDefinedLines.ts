import type { CustomApiView } from "@shared/customApi";
import type { CustomFileDefinition, CustomHomeConnection } from "@shared/customApiFile";
import type { FormModel } from "./CustomApiForm";

/**
 * A line the connection file or the first mate's computer defines, as the
 * form opens it on a connection already approved from it: Checked, with
 * what its check found, while that check is for the line as it stands.
 */
export function checkedFromSource(
  original: CustomApiView | undefined,
  line: CustomFileDefinition["models"][number],
): Pick<FormModel, "state" | "reasonsOnItsOwn" | "checkedOnHome"> {
  const saved =
    (original?.file ?? original?.home)?.state === "current"
      ? original?.models.find((model) => model.id === line.id && model.checked)
      : undefined;
  // The home keeps its checked model when it refuses a line's new profile or
  // cache setting, and fills a size the line leaves out; only a line it took
  // as it stands is the model that check was for.
  const taken =
    saved &&
    saved.reasoningProfile === line.reasoningProfile &&
    saved.cacheRetention === line.cacheRetention &&
    JSON.stringify(saved.statedReasoning) === JSON.stringify(line.statedReasoning) &&
    JSON.stringify(saved.requestFields) === JSON.stringify(line.requestFields) &&
    (!line.context || line.context === saved.context) &&
    (!line.output || line.output === saved.output);
  return taken
    ? { state: "ok", reasonsOnItsOwn: saved.reasonsOnItsOwn, checkedOnHome: saved.checkedOnHome }
    : {};
}

/** What the file states for a model beyond the form's own fields. */
export function fileModelFacts(defined: CustomFileDefinition | undefined, modelId: string) {
  const stated = defined?.models.find((model) => model.id === modelId);
  return {
    ...(stated?.input ? { input: stated.input } : {}),
    ...(stated?.statedReasoning ? { statedReasoning: stated.statedReasoning } : {}),
    ...(stated?.requestFields ? { requestFields: stated.requestFields } : {}),
    ...(stated?.compaction ? { compaction: stated.compaction } : {}),
  };
}

/**
 * The home's lines whose check counts there, as Use or Approve again sends
 * them, for that computer to take once its own first check passed.
 */
export function homeChecks(definition: CustomHomeConnection) {
  return definition.models.flatMap(({ homeCheck, ...line }) =>
    homeCheck?.counts
      ? [
          {
            ...line,
            readsPictures: homeCheck.readsPictures,
            reasonsOnItsOwn: homeCheck.reasonsOnItsOwn,
          },
        ]
      : [],
  );
}

/** The first model whose check counts on the first mate's computer, which Save checks first. */
export function homeAnchorId(definition: CustomHomeConnection | undefined): string | undefined {
  return definition?.models.find((line) => line.homeCheck?.counts)?.id;
}

/**
 * The lines in the order Save checks them: the first line the home checked
 * goes first, since once it passes there the others it checked may count
 * there without a check of their own.
 */
export function homeCheckedFirst(
  rows: readonly FormModel[],
  definition: CustomHomeConnection | undefined,
): FormModel[] {
  const named = rows.filter((row) => row.id.trim());
  const anchor = homeAnchorId(definition);
  return [
    ...named.filter((row) => row.id.trim() === anchor),
    ...named.filter((row) => row.id.trim() !== anchor),
  ];
}
