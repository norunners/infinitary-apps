import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createManagedPolicy } from "./managedPolicy";

// The approved remote allow list (docs/managed-policy.md, "Remote access by
// kind"): work of one kind is cancelled the moment the list drops that kind,
// and work of a kind still allowed goes on.
it("cancels only the work of a kind the list drops, and gives a fresh signal once it returns", async () => {
  const source = scratchDir("remote-signal-");
  const file = join(source, "managed-policy.json");
  const policy = await createManagedPolicy({ standIns: { policyDir: source } });
  try {
    const phones = policy.remoteAccessSignal(["phones"]);
    const work = policy.remoteAccessSignal(["work-computers"]);
    const either = policy.remoteAccessSignal(["phones", "work-computers"]);
    writeFileSync(file, '{"allowRemoteAccess":["work-computers"]}');
    await policy.refresh();
    expect(phones.aborted).toBe(true);
    expect((phones.reason as Error).message).toBe(
      "Your organization does not allow this kind of remote connection on this computer.",
    );
    expect(work.aborted).toBe(false);
    expect(either.aborted).toBe(false);

    writeFileSync(file, '{"allowRemoteAccess":["work-computers"],"disableRemoteAccess":true}');
    await policy.refresh();
    expect(work.aborted).toBe(true);
    expect((work.reason as Error).message).toBe(
      "Your organization turned off remote access on this computer.",
    );

    rmSync(file);
    await policy.refresh();
    expect(policy.remoteAccessSignal(["phones"]).aborted).toBe(false);
  } finally {
    policy.stop();
  }
});
