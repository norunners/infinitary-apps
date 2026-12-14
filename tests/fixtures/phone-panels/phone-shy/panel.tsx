import type { PanelProps, StoreValue } from "@infinitary/contracts";
import { useEffect, useState } from "react";

/**
 * The phone's panel that decides for itself whether it shows (ios/Infinitary/InfinitaryUITests/PhoneJourney+Panels.swift,
 * INF-3830 piece 2, the captain's answer W3 (c)): it is on its rail only while its own store's "show" is true, so the
 * phone's Panels tab appears only once it says it shows, and leaves when it says it does not. It writes what it said to
 * its store, so the computer hears that its page ran on the phone.
 * Its frame also tries what the panel's frame must never reach (docs/android.md, "Panels"): Android's message bridge,
 * which only the trusted parent page is given, the network, the parent page's own origin and a socket, and says what
 * it reached, so the phone's journey reads the sandbox from inside it.
 */
export default function Panel({ id, rail, store }: PanelProps) {
  const [show, setShow] = useState<StoreValue | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const read = () => void store.get("show").then((value) => live && setShow(value));
    read();
    const off = store.subscribe(() => read());
    return () => {
      live = false;
      off();
    };
  }, [store]);
  useEffect(() => {
    if (!rail) return;
    const shown = show === true;
    if (shown) rail.show(true);
    else rail.show(false, "Nothing to show yet");
    // What it said goes to its store too, so the computer hears that its page ran.
    void store.set("said", shown);
  }, [rail, show, store]);
  const [reach, setReach] = useState("Checking what it reaches");
  useEffect(() => {
    let live = true;
    // no-cors, so an answer from anywhere resolves: only the frame's policy refusing the request rejects it.
    const fetched = (url: string, what: string) =>
      fetch(url, { mode: "no-cors" }).then(
        () => what,
        () => null,
      );
    // A socket to a host that runs none fails either way, so only the policy's own report of refusing it counts.
    const socket = new Promise<string | null>((done) => {
      const refused = (event: SecurityPolicyViolationEvent) => {
        if (event.blockedURI.startsWith("wss://example.com")) done(null);
      };
      document.addEventListener("securitypolicyviolation", refused);
      try {
        new WebSocket("wss://example.com/");
      } catch {
        // Some engines refuse it at once by throwing, after reporting the violation.
      }
      setTimeout(() => done("a socket"), 5_000);
    });
    void Promise.all([
      "panelHostAndroid" in window ? "the message bridge" : null,
      fetched("https://example.com/", "the network"),
      fetched(
        "https://appassets.androidplatform.net/assets/cards/PanelHost.generated.js",
        "the parent page",
      ),
      socket,
    ]).then((reached) => {
      const open = reached.filter((what): what is string => what !== null);
      if (live)
        setReach(open.length > 0 ? `Reaches ${open.join(", ")}` : "Reaches nothing outside");
    });
    return () => {
      live = false;
    };
  }, []);
  return (
    <div data-fixture={id}>
      <p style={{ margin: 0 }}>Shy is showing</p>
      <p style={{ margin: 0 }}>{reach}</p>
    </div>
  );
}
