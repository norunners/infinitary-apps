import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** The relay's own words on each card push (docs/phone-push.md), which a push the phone does not open keeps. */
const RELAY_WORDS = "A card is ready";

/** A letter box: 32 bytes in base64url. */
const BOX = /^[A-Za-z0-9_-]{43}$/;

/** An Apple push address, and an FCM registration token, as the relay takes each (docs/phone-push.md). */
const APNS_TOKEN = /^(?:[0-9a-f]{2}){32,100}$/;
const FCM_TOKEN = /^[A-Za-z0-9_:-]{64,512}$/;

/**
 * One message the relay would send through FCM HTTP v1's messages:send for an Android phone: data holding only the
 * sealed text (or a grant) and a format number, a card push at high priority and a withdrawal at normal, each kept
 * for a day, and a grant at normal priority kept ten minutes (docs/phone-push.md, "An Android phone").
 */
export type FcmMessage = {
  kind: "grant" | "push" | "withdraw";
  /** What the computer posted for a card push or withdrawal, as it arrived. */
  posted?: Record<string, unknown>;
  message: {
    token: string;
    data: Record<string, string>;
    android: { priority: "HIGH" | "NORMAL"; ttl: string };
  };
};

/**
 * INF-4794: a stand-in for Infinitary's push relay beside the phone test home (docs/phone-push.md). The phone asks
 * it for a grant and the home's real phone sender posts each sealed card to it; it answers as the relay does and
 * hands each card push to the part's simulator as Apple would (`push`). The grant alone comes in its answer, since a
 * simulator delivers no background push. It reads no card: what the home posts stays
 * sealed for the phone, and a simulated push runs no notification part, so the simulator shows the relay's words.
 * A request naming `service: "fcm"` stands for an Android phone: it takes an FCM token, answers as the relay does and
 * records the FCM message the relay would send (`fcm`) instead of reaching any phone.
 */
export async function startPhonePushRelay(
  push?: (payload: Record<string, unknown>) => Promise<void>,
) {
  let asks = 0;
  let pushes = 0;
  const fcm: FcmMessage[] = [];
  // INF-5275: the newest letter in each box, as the relay keeps it (docs/phone-push.md, "Letters").
  const boxes = new Map<string, string>();
  const problems: string[] = [];
  const server = createServer(async (request, response) => {
    try {
      let body = "";
      for await (const chunk of request) {
        body += chunk.toString();
        if (body.length > 8192) throw new Error("A relay request is too large");
      }
      const value = JSON.parse(body) as Record<string, unknown>;
      // A computer reads its box with the box alone, as the relay asks: the letter waiting, or 204 for none.
      if (request.method === "POST" && request.url === "/v1/letter/read") {
        if (typeof value.box !== "string" || !BOX.test(value.box))
          throw new Error("A letter read must name a box");
        const sealed = boxes.get(value.box);
        if (sealed === undefined) response.writeHead(204).end();
        else
          response
            .writeHead(200, { "content-type": "application/json" })
            .end(JSON.stringify({ sealed }));
        return;
      }
      // A request without a service is Apple's, as every one was before Android phones.
      const service = value.service ?? "apns";
      if (service !== "apns" && service !== "fcm")
        throw new Error("A relay request must name a known service");
      const android = service === "fcm";
      if (typeof value.token !== "string" || !(android ? FCM_TOKEN : APNS_TOKEN).test(value.token))
        throw new Error("A relay request must name a push address");
      if (android && value.environment !== "production")
        throw new Error("An Android phone's push address is always production");
      const token = value.token;
      if (request.method === "POST" && request.url === "/v1/register") {
        asks += 1;
        // As the relay: a grant for this address, valid for 30 days. The relay sends it by a background push, which
        // a simulator refuses ("Notification has no user visible content"), so this one answers with it instead.
        const expiry = Math.floor(Date.now() / 1000) + 30 * 86_400;
        const grant = `${expiry}.${randomBytes(32).toString("base64url")}`;
        if (android)
          fcm.push({
            kind: "grant",
            message: {
              token,
              data: { grant, v: "1" },
              android: { priority: "NORMAL", ttl: "600s" },
            },
          });
        response
          .writeHead(202, { "content-type": "application/json" })
          .end(JSON.stringify({ grant }));
        return;
      }
      if (
        android &&
        request.method === "POST" &&
        (request.url === "/v1/push" || request.url === "/v1/withdraw") &&
        typeof value.sealed === "string" &&
        typeof value.grant === "string"
      ) {
        const card = request.url === "/v1/push";
        fcm.push({
          kind: card ? "push" : "withdraw",
          posted: value,
          message: {
            token,
            data: { sealed: value.sealed, v: "1" },
            // A withdrawal is kept for a day too: FCM drops a normal message with no time to live for a dozing phone.
            android: { priority: card ? "HIGH" : "NORMAL", ttl: "86400s" },
          },
        });
        response.writeHead(204).end();
        return;
      }
      if (
        request.method === "POST" &&
        request.url === "/v1/push" &&
        typeof value.sealed === "string"
      ) {
        pushes += 1;
        response.writeHead(202).end();
        await push?.({
          aps: { alert: { body: RELAY_WORDS }, sound: "default", "mutable-content": 1 },
          sealed: value.sealed,
        });
        return;
      }
      if (request.method === "POST" && request.url === "/v1/letter") {
        if (typeof value.box !== "string" || !BOX.test(value.box))
          throw new Error("A letter must name a box");
        if (typeof value.grant !== "string" || typeof value.environment !== "string")
          throw new Error("A letter must carry the phone's grant");
        if (
          typeof value.sealed !== "string" ||
          value.sealed.length === 0 ||
          value.sealed.length > 1024
        )
          throw new Error("A letter must be sealed and short");
        boxes.set(value.box, value.sealed);
        response.writeHead(204).end();
        return;
      }
      response.writeHead(404).end();
    } catch (error) {
      problems.push((error as Error).message);
      if (!response.headersSent) response.writeHead(400).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/push`;
  return {
    /** Where the home posts each sealed card; the phone asks for its grant beside it. */
    url,
    state: () => ({
      relay: url,
      words: RELAY_WORDS,
      asks,
      pushes,
      letters: boxes.size,
      problems: [...problems],
      // Each message the relay would have sent an Android phone through FCM, oldest first, which the Android push
      // journey hands its app as FCM would deliver it.
      fcm: [...fcm],
    }),
    /** Each message the relay would have sent an Android phone through FCM, oldest first. */
    fcm: () => [...fcm],
    /** Whether a letter waits in this box. */
    holds: (box: string) => boxes.has(box),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
