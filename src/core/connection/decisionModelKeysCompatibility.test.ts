import { secretsViewSchema } from "@shared/secrets";
import { expect, it } from "vitest";
import { z } from "zod";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import { integrationKeys } from "../../../tests/helpers/integrationKeys";
import type { CoreDispatch } from "../dispatcher";

// Intent: INF-11679 - a native decision model's key kept in Secrets
// (`decision-model-keys.md`). A view from before the change reads a Secrets
// entry's consumer as a closed set, so it gets each answer without that
// consumer, and still sees every other entry's.

/** A Secrets entry's consumer as a view from before the change reads it. */
const olderSecrets = z.looseObject({
  entries: z.array(z.looseObject({ consumer: z.enum(["usage-report", "web-search"]).optional() })),
});

it("shows an older view a decision model's key as a kept sign-in, and a current view its consumer", async () => {
  const secrets = integrationKeys();
  const decision = await secrets.keys.keepHidden({
    label: "Jev key",
    value: Buffer.from("ts-invented-key-for-tests", "utf8"),
    consumer: "decision-models",
  });
  const search = await secrets.keys.keepHidden({
    label: "Web search: Brave Search",
    value: Buffer.from("BSA-invented-key-for-tests", "utf8"),
    consumer: "web-search",
  });
  const view = await secrets.keys.view();
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:secrets:view") return view;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  // A view reads Secrets only once it lists `secrets-from-a-view`.
  const older = await connectClient(grant, {
    changes: ["secrets-from-a-view", "web-search-services"],
  });
  const current = await connectClient(grant, {
    changes: ["secrets-from-a-view", "web-search-services", "decision-model-keys"],
  });
  const entry = (ref: string | undefined, entries: { ref: string; consumer?: string }[]) =>
    entries.find((each) => each.ref === ref);

  const read = await older.invoke("inf:secrets:view", []);
  expect(olderSecrets.safeParse(read).success).toBe(true);
  expect(entry(decision, read.entries)).toMatchObject({ label: "Jev key", kept: true });
  expect(entry(decision, read.entries)?.consumer).toBeUndefined();
  expect(entry(search, read.entries)?.consumer).toBe("web-search");

  const now = secretsViewSchema.parse(await current.invoke("inf:secrets:view", []));
  expect(entry(decision, now.entries)?.consumer).toBe("decision-models");
  await older.close();
  await current.close();
});
