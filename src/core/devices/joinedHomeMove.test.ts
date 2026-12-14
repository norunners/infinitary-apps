import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { writeHomeNumber } from "./homeNumber";
import { createKeyIdentity, loadOrCreateHomeIdentity } from "./identity";
import { JoinedHome } from "./joinedHome";

// docs/helper.md, “Through the home's SSH”: a moved notice changes only the route of the matching destination.
it("keeps the tunnel for every other destination, home key and home number", () => {
  const own = createKeyIdentity("Paired work computer");
  const other = createKeyIdentity("Another home");
  for (const sameHome of [true, false]) {
    for (const to of ["mini", "studio"]) {
      for (const number of [1, 2, 3, 4]) {
        const home = scratchDir("inf-move-route-");
        const devices = join(home, "devices");
        const pin = loadOrCreateHomeIdentity(devices).pin;
        writeHomeNumber(devices, 3);
        const store = new JoinedHome(join(home, "work"));
        const joined = store.join(
          {
            kind: "mac",
            at: "127.0.0.1:21442",
            via: "ssh",
            deviceId: "mini",
            homeKey: sameHome ? pin : other.pin,
            key: own.key,
            cert: own.cert,
          },
          1000,
          "MacBook Pro",
        );
        store.moveWorkHere({ to, homeNumber: number }, 47623);
        const local = sameHome && to === "mini" && number === 3;
        const kept = store.read();
        expect(
          { at: kept?.grant.at, via: kept?.grant.via },
          `${sameHome}, ${to}, ${number}`,
        ).toEqual(
          local ? { at: "127.0.0.1:47623", via: undefined } : { at: joined.grant.at, via: "ssh" },
        );
        expect(kept?.grant.deviceId).toBe(joined.grant.deviceId);
        expect(kept?.grant.key === own.key && kept?.grant.cert === own.cert).toBe(true);
        expect(kept?.grant.homeKey).toBe(joined.grant.homeKey);
        expect(kept?.joinedAt).toBe(joined.joinedAt);
      }
    }
  }
});
