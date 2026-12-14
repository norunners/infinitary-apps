import type { PanelKeptFile, ServerModule } from "@infinitary/contracts";

/**
 * The panel-files fixture's server (tests/e2e/panel-kept-files.spec.ts):
 * it keeps the file at a path it is given, for its pages to show, and lists
 * what it kept in its store. A refusal reaches the caller in the host's words.
 */
export const actions: NonNullable<ServerModule["actions"]> = {
  keep: async (input, context) => {
    const { path, name } = input as { path: string; name?: string };
    const kept = await context.files.keep(path, name === undefined ? {} : { name });
    const before = ((await context.db.get("kept")) as PanelKeptFile[] | undefined) ?? [];
    await context.db.set("kept", [...before.filter((file) => file.id !== kept.id), kept]);
    return kept;
  },
};
