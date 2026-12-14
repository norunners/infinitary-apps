import { type ForgesView, forgeSignInViewSchema, forgesViewSchema } from "@shared/forges";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// A connection's commit identity (docs/forge.md, "Commit identity on a
// connection"; `forge-commit-identity`): a view from before reads a sign-in
// strictly, so it is never answered or pushed the identity or its revision,
// on a read, a sign-out's answer or a push; a view naming the change reads both.
it("leaves a connection's commit identity out of the sign-ins for a view without the change", async () => {
  const view: ForgesView = {
    signIns: [
      {
        host: "github.com",
        name: "GitHub",
        login: "octo-home",
        state: "ok",
        commitIdentity: { name: "Ada Example", email: "ada@example.invalid" },
        identityRevision: "c".repeat(64),
        projects: 2,
        since: 1_000,
      },
    ],
    hosts: [{ host: "github.com", name: "GitHub" }],
    flow: null,
    ended: null,
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:forges:list" || channel === "inf:forges:sign-out") return view;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const older = await connectClient(grant, { changes: [] });
  const current = await connectClient(grant, { changes: ["forge-commit-identity"] });
  const olderView = forgesViewSchema.extend({
    signIns: forgeSignInViewSchema.omit({ commitIdentity: true, identityRevision: true }).array(),
  });
  const {
    commitIdentity: _identity,
    identityRevision: _revision,
    ...withoutIdentity
  } = view.signIns[0] as ForgesView["signIns"][number];
  const stripped = { ...view, signIns: [withoutIdentity] };

  expect(olderView.parse(await older.invoke("inf:forges:list", []))).toEqual(stripped);
  expect(olderView.parse(await older.invoke("inf:forges:sign-out", ["gitlab.com"]))).toEqual(
    stripped,
  );
  expect(await current.invoke("inf:forges:list", [])).toEqual(view);
  at.events.emit("inf:forges", view);
  const pushed = await older.push((push) => push.channel === "inf:forges");
  expect(olderView.parse(pushed.payload)).toEqual(stripped);
  expect((await current.push((push) => push.channel === "inf:forges")).payload).toEqual(view);
  await older.close();
  await current.close();
});
