import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { readPolicySources, systemPolicyIo } from "./readPolicy";

// The approved enterprise controls plan's reader on a Mac
// (docs/managed-policy.md, "Sources"): a configuration profile's managed
// preferences, read as a file with this Mac's own plutil, for the whole
// computer and for this account. Listed in scripts/mac-unit-tests.ts: only a
// Mac has plutil.

/** A managed preferences file as a profile for the domain leaves it, as XML. */
const PROFILE = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>PayloadUUID</key>
	<string>6F1B8E5C-7D1A-4B8B-9A55-3C2B7E1A0D44</string>
	<key>disableBrowser</key>
	<true/>
	<key>disableRemoteAccess</key>
	<false/>
	<key>updateChannel</key>
	<string>stable</string>
</dict>
</plist>
`;

const ACCOUNT_PROFILE = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>disableRemoteAccess</key>
	<true/>
</dict>
</plist>
`;

/** A profile value JSON cannot hold, which plutil refuses to convert. */
const DATED_PROFILE = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>disableBrowser</key>
	<date>2026-12-01T00:00:00Z</date>
</dict>
</plist>
`;

const FILE = "com.getinfinitary.infinitary.plist";

describe.runIf(process.platform === "darwin")("a Mac configuration profile", () => {
  it("reads the computer's and this account's profile, binary as the system writes it", async () => {
    const folder = scratchDir("policy-profiles-");
    const user = userInfo().username;
    mkdirSync(join(folder, user));
    writeFileSync(join(folder, FILE), PROFILE);
    writeFileSync(join(folder, user, FILE), ACCOUNT_PROFILE);
    execFileSync("/usr/bin/plutil", ["-convert", "binary1", join(folder, FILE)]);
    expect(await readPolicySources({ profiles: { folder, user } }, systemPolicyIo())).toEqual([
      {
        kind: "mac-profile",
        location: join(folder, FILE),
        state: "read",
        values: { disableBrowser: true, disableRemoteAccess: false },
        unknownKeys: ["updateChannel"],
      },
      {
        kind: "mac-profile-user",
        location: join(folder, user, FILE),
        state: "read",
        values: { disableRemoteAccess: true },
        unknownKeys: [],
      },
    ]);
  });

  it("reads no source where no profile is", async () => {
    const folder = scratchDir("policy-no-profile-");
    expect(
      await readPolicySources(
        { profiles: { folder, user: userInfo().username } },
        systemPolicyIo(),
      ),
    ).toEqual([]);
  });

  it.each([
    ["holds a date", DATED_PROFILE],
    ["is not a property list", "not a plist"],
  ])("reads a profile that %s as unreadable", async (_, text) => {
    const folder = scratchDir("policy-bad-profile-");
    writeFileSync(join(folder, FILE), text);
    expect(
      await readPolicySources({ profiles: { folder, user: "nobody-here" } }, systemPolicyIo()),
    ).toEqual([
      {
        kind: "mac-profile",
        location: join(folder, FILE),
        state: "unreadable",
        values: {},
        unknownKeys: [],
      },
    ]);
  });
});
