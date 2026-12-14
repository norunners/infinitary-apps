import { describe, expect, it } from "vitest";
import { signingKey } from "../../../tests/helpers/policyAddressStandIn";
import { addressNamedBy, sourceOf } from "./readPolicy";

/**
 * The rule (docs/managed-policy.md, "A policy address", and the Windows
 * template's words that Disabled reads no address while the other policies
 * apply): a source on the computer names a policy address only with an
 * https address holding no user name or password and one to four Ed25519
 * keys to verify it. A source whose address keys are each left out or of
 * their form, and that gives no address, names none and keeps its other
 * values, an empty key list included, as the template's Disabled leaves it.
 * Any address key not of its form, or an address with no key, makes the
 * whole source unreadable.
 *
 * A bounded check on the real reader of a source: every combination of the
 * address, key list and refresh shapes below beside one switch. Each shape
 * carries its form and what it reads as, written from the rule, so the
 * expected answer never comes from the reader.
 */

type Address =
  | { form: "absent" }
  | { form: "bad"; value: unknown }
  | { form: "good"; value: string; reads: string };
type Keys =
  | { form: "absent" }
  | { form: "empty" }
  | { form: "bad"; value: unknown }
  | { form: "pins"; value: string[]; count: number };
type Refresh =
  | { form: "absent" }
  | { form: "bad"; value: unknown }
  | { form: "good"; value: number };

const HOST = "https://policy.example.test/infinitary.json";
const NOT_A_KEY = "bm90IGEga2V5";
const [one, two, three, four, five] = Array.from({ length: 5 }, () => signingKey().publicKey) as [
  string,
  string,
  string,
  string,
  string,
];
/** `one` as `openssl pkey -pubout -outform DER` prints it. */
const ONE_DER = Buffer.concat([
  Buffer.from("302a300506032b6570032100", "hex"),
  Buffer.from(one, "base64"),
]).toString("base64");

const ADDRESSES: [string, Address][] = [
  ["no address", { form: "absent" }],
  ["an https address", { form: "good", value: HOST, reads: HOST }],
  ["an https address with a # part", { form: "good", value: `${HOST}#copy`, reads: HOST }],
  ["an http address", { form: "bad", value: "http://policy.example.test/infinitary.json" }],
  [
    "an address with a user name and password",
    { form: "bad", value: "https://admin:pw@policy.example.test/infinitary.json" },
  ],
  ["text that is no address", { form: "bad", value: "policy.example.test" }],
  ["an empty address", { form: "bad", value: "" }],
  ["a number for an address", { form: "bad", value: 5 }],
  ["an address past 2,048 characters", { form: "bad", value: `${HOST}?${"a".repeat(2048)}` }],
];

const KEYS: [string, Keys][] = [
  ["no keys", { form: "absent" }],
  ["an empty key list", { form: "empty" }],
  ["one key", { form: "pins", value: [one], count: 1 }],
  ["one key in its DER form", { form: "pins", value: [ONE_DER], count: 1 }],
  ["four keys", { form: "pins", value: [one, two, three, four], count: 4 }],
  ["five keys", { form: "bad", value: [one, two, three, four, five] }],
  ["a key that is not Ed25519", { form: "bad", value: [NOT_A_KEY] }],
  ["a good key beside a bad one", { form: "bad", value: [one, NOT_A_KEY] }],
  ["one key as text, not a list", { form: "bad", value: one }],
  ["a list holding a number", { form: "bad", value: [5] }],
];

const REFRESHES: [string, Refresh][] = [
  ["no refresh", { form: "absent" }],
  ["a refresh of 15 minutes", { form: "good", value: 15 }],
  ["a refresh of 1440 minutes", { form: "good", value: 1440 }],
  ["a refresh of 14 minutes", { form: "bad", value: 14 }],
  ["a refresh of 1441 minutes", { form: "bad", value: 1441 }],
  ["a refresh that is not whole", { form: "bad", value: 30.5 }],
  ["a refresh as text", { form: "bad", value: "60" }],
];

/** What the rule says a source with these address keys comes to. */
function expected(
  address: Address,
  keys: Keys,
  refresh: Refresh,
): "unreadable" | "none" | { address: string; keys: number; refreshMinutes: number } {
  if (address.form === "bad" || keys.form === "bad" || refresh.form === "bad") return "unreadable";
  if (address.form === "absent") return "none";
  if (keys.form !== "pins") return "unreadable";
  return {
    address: address.reads,
    keys: keys.count,
    // docs/managed-policy.md: "60 when left out".
    refreshMinutes: refresh.form === "good" ? refresh.value : 60,
  };
}

describe("the policy address keys of a source on the computer", () => {
  it("name an address only with a key to verify it, and otherwise none or an unreadable source, over every case in the bound", () => {
    let cases = 0;
    for (const [addressName, address] of ADDRESSES)
      for (const [keysName, keys] of KEYS)
        for (const [refreshName, refresh] of REFRESHES) {
          cases++;
          const where = `${addressName}, ${keysName}, ${refreshName}`;
          const parsed: Record<string, unknown> = { disableBrowser: true };
          if (address.form !== "absent") parsed.policyAddress = address.value;
          if (keys.form === "empty") parsed.policyKeys = [];
          else if (keys.form !== "absent") parsed.policyKeys = keys.value;
          if (refresh.form !== "absent") parsed.policyRefreshMinutes = refresh.value;
          const source = sourceOf("file", "managed-policy.json", parsed);
          const named = addressNamedBy(source);
          const want = expected(address, keys, refresh);
          if (want === "unreadable") {
            expect(source.state, where).toBe("unreadable");
            expect(named, where).toBeUndefined();
            continue;
          }
          expect(source.state, where).toBe("read");
          expect(source.values, where).toEqual({ disableBrowser: true });
          expect(source.unknownKeys, where).toEqual([]);
          if (want === "none") expect(named, where).toBeUndefined();
          else
            expect(
              named && {
                address: named.address,
                keys: named.keys.length,
                refreshMinutes: named.refreshMinutes,
              },
              where,
            ).toEqual(want);
        }
    expect(cases).toBe(9 * 10 * 7);
  });
});
