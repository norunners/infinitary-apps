import {
  type CustomCertificateRefusal,
  customApiFailureCategorySchema,
  customCertificateRefusalSchema,
  customNetworkLabel,
} from "@shared/customApi";
import { describe, expect, it } from "vitest";
import { placeCustomApiFailure } from "./customApiFailures";

const address = "https://gateway.example.com/team";

describe("where a custom connection's failure is told", () => {
  it("places every category somewhere, with words and never a raw state", () => {
    for (const category of customApiFailureCategorySchema.options)
      for (const stage of ["address", "list", "check"] as const) {
        const placed = placeCustomApiFailure(category, {
          address: "https://gateway.example.com/v1",
          stage,
          model: "gpt-4.1",
          listed: true,
        });
        if (placed.noList) continue;
        expect(placed.text).not.toMatch(/incompatible|key-rejected|unreachable|untested/);
        expect(placed.text.length).toBeGreaterThan(10);
      }
  });

  it("puts reaching the server at the address, and offers /v1 when nothing answered", () => {
    expect(placeCustomApiFailure("network", { address, stage: "list" })).toEqual({
      at: "address",
      text: "Could not reach gateway.example.com. Check that it is running and that you are on its network.",
    });
    expect(placeCustomApiFailure("not-found", { address, stage: "list" })).toEqual({
      at: "address",
      text: "Nothing answered at gateway.example.com/team/models. Many servers end in /v1.",
      fix: "https://gateway.example.com/team/v1",
      noList: true,
    });
    // Already versioned: a missing list just means there is none to read.
    expect(
      placeCustomApiFailure("not-found", { address: `${address}/v1`, stage: "list" }),
    ).toMatchObject({ noList: true });
    expect(
      placeCustomApiFailure("address", {
        address: `${address}/chat/completions`,
        stage: "address",
        suggestion: address,
      }),
    ).toMatchObject({ at: "address", fix: address });
  });

  it("makes a 404 the model's only when the model list answered", () => {
    expect(
      placeCustomApiFailure("not-found", { address, stage: "check", model: "m1", listed: true }),
    ).toEqual({ at: "row", text: "This server doesn't offer m1." });
    expect(
      placeCustomApiFailure("not-found", { address, stage: "check", model: "m1", listed: false }),
    ).toMatchObject({ at: "address", fix: "https://gateway.example.com/team/v1" });
  });

  it("puts a refused key at the key, and says a key is needed when none was sent", () => {
    expect(placeCustomApiFailure("key-rejected", { address, stage: "list", keyed: true })).toEqual({
      at: "key",
      text: "The server refused this key.",
    });
    expect(placeCustomApiFailure("key-rejected", { address, stage: "list", keyed: false })).toEqual(
      { at: "key", text: "This server needs a key." },
    );
    expect(placeCustomApiFailure("access-refused", { address, stage: "check" }).at).toBe("key");
  });

  it("puts a model's own failures on its row and the server's troubles above Save", () => {
    const row = (category: Parameters<typeof placeCustomApiFailure>[0]) =>
      placeCustomApiFailure(category, { address, stage: "check", model: "m1", listed: true });
    expect(row("incompatible")).toMatchObject({ at: "row", text: expect.stringMatching(/^m1 /) });
    expect(row("timeout")).toEqual({ at: "row", text: "m1 took too long to answer the test." });
    expect(row("limits")).toEqual({
      at: "row",
      text: "This server doesn't list this model's sizes. Enter its context and output tokens.",
    });
    expect(row("rate-limit").at).toBe("save");
    expect(row("server").at).toBe("save");
  });

  // #352, claim 4: a check that runs out of time says which reasoning level it reached.
  it("names the reasoning level a check ran out of time at", () => {
    expect(
      placeCustomApiFailure("timeout", {
        address,
        stage: "check",
        model: "claude-opus-5-5",
        timedOutAt: { level: "xhigh", reached: 4, levels: 5 },
      }),
    ).toEqual({
      at: "row",
      text: "claude-opus-5-5 took too long to answer the test at the Extra high reasoning level, level 4 of 5.",
    });
  });

  // INF-6842: a provider's refusal said "Try again in a moment", which never helps.
  it("tells a refusal above Save with the server's reason and no retry", () => {
    const reason = "Turn on the Global region setting in your console to use it.";
    expect(
      placeCustomApiFailure("server", { address, stage: "check", status: 400, reason }),
    ).toEqual({
      at: "save",
      text: "The server refused the request. It said: “Turn on the Global region setting in your console to use it.”",
    });
    expect(placeCustomApiFailure("server", { address, stage: "check", status: 422 })).toEqual({
      at: "save",
      text: "The server refused the request. Check this connection's settings with its provider.",
    });
    // A 5xx, or an older computer that sends no status, keeps the passing-trouble words.
    for (const status of [500, undefined])
      expect(placeCustomApiFailure("server", { address, stage: "check", status })).toEqual({
        at: "save",
        text: "The server could not complete the request. Try again in a moment.",
      });
  });

  // #328 and #352: a gateway that refuses a Claude profile's settings answers the same request without them.
  it("tells a refusal of the profile's settings at the line's Reasoning field, naming the profile", () => {
    const profiles = [
      {
        id: "anthropic/claude-opus-5-5",
        label: "Claude Opus 5.5 · anthropic",
        protocol: "anthropic-messages" as const,
        cacheRetentions: ["none" as const],
      },
    ];
    const refused = {
      address,
      stage: "check" as const,
      status: 400,
      settingsRefused: true,
      profile: "anthropic/claude-opus-5-5",
      profiles,
    };
    expect(
      placeCustomApiFailure("server", {
        ...refused,
        reason: "thinking: Extra inputs are not permitted",
      }),
    ).toEqual({
      at: "row",
      reasoning: true,
      text: "The server refused the settings Claude Opus 5.5 · anthropic sends, and answered without them. It said: “thinking: Extra inputs are not permitted”",
    });
    // A profile the form no longer lists is named by its id.
    expect(placeCustomApiFailure("server", { ...refused, profiles: [] })).toEqual({
      at: "row",
      reasoning: true,
      text: "The server refused the settings anthropic/claude-opus-5-5 sends, and answered without them.",
    });
  });

  it("offers an organization's certificate only on an organization network", () => {
    expect(
      placeCustomApiFailure("certificate", { address, stage: "list", network: "private" }),
    ).toMatchObject({ at: "address", askCertificate: true });
    expect(
      placeCustomApiFailure("certificate", { address, stage: "list", network: "public" })
        .askCertificate,
    ).toBeUndefined();
  });

  // Outside issue #352, claim 1: a refused certificate file says why, under the field.
  it("words each certificate file refusal under the certificates field", () => {
    const words: [CustomCertificateRefusal, string][] = [
      [
        "unreadable",
        "This file holds no certificate that can be read. Choose a CA certificate saved as PEM or DER.",
      ],
      ["private-key", "This file holds a private key. Choose a file with only the CA certificate."],
      [
        "pkcs7",
        "This is a PKCS #7 bundle. Export the CA certificate on its own as a .cer or .pem file.",
      ],
      [
        "server-only",
        "This file holds only a server's own certificate. Choose the CA certificate that issued it.",
      ],
      ["expired", "Every CA certificate in this file has expired or is not valid yet."],
      [
        "too-many",
        "This file holds more than 8 CA certificates. Choose a file with only the ones this server needs.",
      ],
      ["duplicate", "This file holds the same certificate more than once."],
      ["too-large", "Choose a public CA file no larger than 64 KiB."],
    ];
    expect(words.map(([reason]) => reason).sort()).toEqual(
      [...customCertificateRefusalSchema.options].sort(),
    );
    for (const [certificate, text] of words)
      expect([
        certificate,
        placeCustomApiFailure("certificate-policy", { address, stage: "address", certificate }),
      ]).toEqual([certificate, { at: "certificates", text }]);
  });

  it("names each network in the person's words", () => {
    expect(customNetworkLabel("local")).toBe("On this computer");
    expect(customNetworkLabel("private")).toBe("Your organization's network");
    expect(customNetworkLabel("public")).toBe("Public internet");
  });
});

// INF-3100: the refusal named no answer and no cause, so a person behind a
// fake-IP proxy could not tell why opencode.ai was refused. The captain asked
// that the form say what DNS answered.
describe("a refused destination says what DNS answered", () => {
  it("names each answer with its network, and why a reserved one appears", () => {
    expect(
      placeCustomApiFailure("destination", {
        address,
        stage: "address",
        answers: [
          { address: "198.18.0.42", kind: "reserved" },
          { address: "2606:4700:10::6814:2011", kind: "public" },
        ],
        exceptionOffered: true,
      }),
    ).toEqual({
      at: "address",
      text: `Infinitary can't send to this address. DNS answered 198.18.0.42 (reserved) and 2606:4700:10::6814:2011 (${customNetworkLabel("public").toLowerCase()}). A reserved answer often comes from a proxy app or a DNS filter that answers for every name.`,
    });
  });

  it("says answers span networks, and that no exception reaches this computer", () => {
    const placed = placeCustomApiFailure("destination", {
      address,
      stage: "address",
      who: "Mac mini",
      answers: [
        { address: "104.20.32.17", kind: "public" },
        { address: "10.0.0.5", kind: "private" },
        { address: "127.0.0.1", kind: "local" },
      ],
    });
    expect(placed.text).toBe(
      "Infinitary can't send to this address. DNS answered 104.20.32.17 (public internet), 10.0.0.5 (your organization's network) and 127.0.0.1 (on Mac mini). They point to more than one kind of network. Infinitary makes no exception for an answer that points to Mac mini, a link-local or a cloud metadata address.",
    );
  });

  it("keeps the general sentence for a literal address no DNS answered", () => {
    expect(
      placeCustomApiFailure("destination", {
        address: "http://169.254.169.254/v1",
        stage: "address",
      }).text,
    ).toBe(
      "Infinitary can't send to this address: it points to a reserved address, or to more than one kind of network.",
    );
  });
});
