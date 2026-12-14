import { createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import {
  createWindowsHelloSigner,
  HELLO_KEY_STATUS,
  type WindowsHelloApi,
} from "./windowsHelloKey";

// Intent: INF-10078's approved plan, part windows-hello-approver: "A PC without
// Windows Hello keeps no key, with no Windows password fallback", and the key
// is the one Windows Hello holds. Windows Hello is a stand-in holding real
// keys; the PC's Credential Manager item is a disposable custody.
const NAME = "Infinitary Secret Approvals";
const spki = (key: KeyObject) =>
  createPublicKey(key).export({ format: "der", type: "spki" }) as Buffer;

function hello(make: () => KeyObject = () => rsa(2048)) {
  const keys = new Map<string, KeyObject>();
  const state = { supported: true as boolean | undefined, creates: 0 };
  const api: WindowsHelloApi = {
    supported: async () => state.supported,
    open: async (name) => {
      const key = keys.get(name);
      return key ? { status: HELLO_KEY_STATUS.success, publicKey: spki(key) } : { status: 2 };
    },
    create: async (name) => {
      state.creates += 1;
      const key = make();
      keys.set(name, key);
      return { status: HELLO_KEY_STATUS.success, publicKey: spki(key) };
    },
    sign: async () => ({ status: HELLO_KEY_STATUS.userCanceled }),
  };
  return { api, state, keys };
}

function rsa(modulusLength: number) {
  return generateKeyPairSync("rsa", { modulusLength }).privateKey;
}

describe("a Windows PC's approval key", () => {
  it("is made only where Windows Hello can hold it, and keeps nothing otherwise", async () => {
    for (const supported of [false, undefined]) {
      const h = hello();
      h.state.supported = supported;
      const custody = disposableCustody();
      const signer = createWindowsHelloSigner(h.api, custody, NAME);
      expect(await signer.needs?.()).toBe("windows-hello");
      expect(await signer.available()).toBe(false);
      expect(await signer.make()).toBeUndefined();
      expect(h.state.creates).toBe(0);
      expect(custody.slots.size).toBe(0);
    }

    const h = hello();
    const custody = disposableCustody();
    const signer = createWindowsHelloSigner(h.api, custody, NAME);
    expect(await signer.needs?.()).toBeUndefined();
    expect(await signer.read()).toBeNull();
    const made = await signer.make();
    const key = h.keys.get(NAME);
    if (!made || !key) throw new Error("No key was made.");
    expect(made.publicKey).toBe(spki(key).toString("base64"));
    expect(await signer.read()).toEqual(made);
  });

  it("keeps no key once Windows Hello lost it, and refuses a key the home cannot read", async () => {
    const h = hello();
    const signer = createWindowsHelloSigner(h.api, disposableCustody(), NAME);
    expect(await signer.make()).toBeDefined();
    // As after Windows Hello was reset: the next read makes the PC offer a new key.
    h.keys.clear();
    expect(await signer.read()).toBeNull();

    const small = hello(() => rsa(1024));
    const smallCustody = disposableCustody();
    const refusing = createWindowsHelloSigner(small.api, smallCustody, NAME);
    expect(await refusing.make()).toBeUndefined();
    expect(smallCustody.slots.size).toBe(0);
  });
});
