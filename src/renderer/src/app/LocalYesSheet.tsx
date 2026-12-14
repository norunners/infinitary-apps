import * as m from "@shared/i18n/messages.generated";
import { type LocalYesAnswer, type LocalYesAsk, localYesAsksTo } from "@shared/localYes";
import { useState } from "react";
import { ConsentDialog } from "../design/core/ConsentDialog";
import { useLocalYes } from "./useLocalYes";

/** Which run an ask came from: this computer's own first mate, or the work it runs for another. */
type Source = "home" | "work";

/**
 * The yes at this computer (docs/managed-policy.md, "A yes on this
 * computer"): while another device waits for one, the window here shows its
 * ask over everything, naming the device, what it asks to do and for how
 * long. Focus starts on Not now and Tab reaches Allow, so the keyboard
 * answers it as the pointer does; Escape and Not now both refuse the ask.
 * Its own first mate's asks come first, then the work's it runs for another.
 */
export function LocalYesSheet() {
  const { home, work, setHome, setWork } = useLocalYes();
  const [failed, setFailed] = useState(false);

  const asks: { source: Source; ask: LocalYesAsk }[] = [
    ...(home?.asks ?? []).map((ask) => ({ source: "home" as const, ask })),
    ...(work?.state?.asks ?? []).map((ask) => ({ source: "work" as const, ask })),
  ];
  const first = asks[0];
  if (!first) return null;
  const { source, ask } = first;

  const answer = (said: LocalYesAnswer) => {
    const api = window.infinitary.localYes;
    const sent =
      source === "home"
        ? api.answer(ask.id, said).then((state) => {
            setHome(state);
            return true;
          })
        : api.work.answer(ask.id, said).then((state) => {
            setWork(state);
            return !state.failed;
          });
    void sent.then((ok) => setFailed(!ok)).catch(() => setFailed(true));
  };

  return (
    <div data-local-yes-sheet={ask.kind}>
      <ConsentDialog
        key={ask.id}
        title={m.localYesTitle({ device: ask.device })}
        facts={[
          [m.localYesDevice(), ask.device],
          [m.localYesAsksTo(), localYesAsksTo(ask)],
          [m.localYesFor(), ask.kind === "update" ? m.localYesForUpdate() : m.localYesForHours()],
        ]}
        act={m.localYesAllow()}
        onAct={() => answer("allow")}
        onClose={() => answer("not-now")}
      >
        <p style={{ margin: 0, color: "var(--fg-3)", fontSize: "var(--text-sm)" }}>
          {m.localYesWhy()}
        </p>
        {failed && (
          <p role="alert" style={{ margin: 0, color: "var(--danger)", fontSize: "var(--text-sm)" }}>
            {m.localYesNoAnswer()}
          </p>
        )}
      </ConsentDialog>
    </div>
  );
}
