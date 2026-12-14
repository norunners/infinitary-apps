import { secretsViewSchema } from "@shared/secrets";
import { webSearchView, webSearchViewSchema } from "@shared/webSearch";
import { expect, it } from "vitest";
import { z } from "zod";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import { integrationKeys } from "../../../tests/helpers/integrationKeys";
import type { CoreDispatch } from "../dispatcher";

// Search services a person adds with their own key (`web-search-services.md`):
// a view from before the change reads a Secrets entry's consumer and the Web
// search list's row ids as closed sets, so it gets each answer without what
// it cannot read, and still sees every other entry and row.

/** A Secrets entry's consumer and the list's rows as a view from before the change reads them. */
const olderSecrets = z.looseObject({
  entries: z.array(z.looseObject({ consumer: z.enum(["usage-report"]).optional() })),
});
const olderWebSearch = z.strictObject({
  rows: z.array(z.strictObject({ id: z.enum(["codex", "claude", "exa"]), allowed: z.boolean() })),
});

async function setup() {
  const secrets = integrationKeys();
  const search = await secrets.keys.keepHidden({
    label: "Web search: Brave Search",
    value: Buffer.from("BSA-invented-key-for-tests", "utf8"),
    consumer: "web-search",
  });
  const report = await secrets.keys.keepHidden({
    label: "Usage reporting: Authorization",
    value: Buffer.from("Bearer invented-token", "utf8"),
    consumer: "usage-report",
  });
  const view = await secrets.keys.view();
  const list = webSearchView({ added: ["brave"], exa: false }, (row) => row === "codex", {
    refused: () => true,
    canKeep: true,
  });
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:secrets:view") return view;
      if (channel === "inf:settings:web-search:get") return list;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  return { grant: await at.join(), search, report, list };
}

it("shows an older view a search service's key as a kept sign-in, and a current view its consumer", async () => {
  const { grant, search, report } = await setup();
  // A view reads Secrets only once it lists `secrets-from-a-view`.
  const older = await connectClient(grant, { changes: ["secrets-from-a-view"] });
  const current = await connectClient(grant, {
    changes: ["secrets-from-a-view", "web-search-services"],
  });
  const read = await older.invoke("inf:secrets:view", []);
  expect(olderSecrets.safeParse(read).success).toBe(true);
  const entry = (ref: string | undefined, entries: { ref: string; consumer?: string }[]) =>
    entries.find((each) => each.ref === ref);
  expect(entry(search, read.entries)).toMatchObject({ kept: true });
  expect(entry(search, read.entries)?.consumer).toBeUndefined();
  expect(entry(report, read.entries)?.consumer).toBe("usage-report");
  const now = secretsViewSchema.parse(await current.invoke("inf:secrets:view", []));
  expect(entry(search, now.entries)?.consumer).toBe("web-search");
  await older.close();
  await current.close();
});

it("lists an older view the Web search list without the added services, and a current view with them", async () => {
  const { grant, list } = await setup();
  const older = await connectClient(grant, { changes: [] });
  const current = await connectClient(grant, { changes: ["web-search-services"] });
  const read = await older.invoke("inf:settings:web-search:get", []);
  expect(olderWebSearch.safeParse(read).success).toBe(true);
  expect(read).toEqual({
    rows: [
      { id: "codex", allowed: true },
      { id: "exa", allowed: false },
    ],
  });
  expect(
    webSearchViewSchema.parse(await current.invoke("inf:settings:web-search:get", [])),
  ).toEqual(list);
  await older.close();
  await current.close();
});
