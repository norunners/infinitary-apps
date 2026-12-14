import * as m from "@shared/i18n/messages.generated";
import { localYesAsksTo } from "@shared/localYes";
import type { HostNotifications } from "../host";
import type { LocalYes, LocalYesAsker } from "./localYes";

/**
 * The system notification that asks for the yes at this computer
 * (docs/managed-policy.md, "A yes on this computer"), with Allow and Not
 * now: posted by this computer's own process for each new ask, and taken
 * down once the ask is answered anywhere. Its buttons answer in the process
 * that posted it, so no program reaches the yes through them.
 */
export function localYesNotices(
  yes: Pick<LocalYes, "answer">,
  ask: NonNullable<HostNotifications["ask"]>,
): LocalYesAsker {
  const shown = new Map<string, { close: () => void }>();
  return {
    show: (asked) => {
      const posted = ask({
        title: m.localYesTitle({ device: asked.device }),
        body: localYesAsksTo(asked),
        actions: [m.localYesAllow(), m.localYesNotNow()],
        onAction: (index) => {
          shown.delete(asked.id);
          yes.answer({ ask: asked.id }, index === 0 ? "allow" : "not-now");
        },
      });
      if (posted) shown.set(asked.id, posted);
    },
    withdraw: (askId) => {
      shown.get(askId)?.close();
      shown.delete(askId);
    },
  };
}
