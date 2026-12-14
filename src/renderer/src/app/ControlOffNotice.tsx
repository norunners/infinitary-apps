import * as m from "@shared/i18n/messages.generated";
import { useState } from "react";
import { Button } from "../design";
import { NoticeStrip } from "./NoticeStrip";
import { useShellStore } from "./store";

/**
 * The note in a computer's own window whose work takes work for another
 * computer's first mate that turned off its Can control your first mate
 * (docs/view.md, "A computer that cannot control"): under the input, it
 * says so and where to turn it on; once it is on again, it offers Control it
 * from here, which follows that first mate with no new link.
 */
export function ControlOffNotice({ width }: { width: string }) {
  const workFor = useShellStore((s) =>
    s.thisMac?.role === "home" ? s.thisMac.workFor : undefined,
  );
  const [following, setFollowing] = useState(false);
  if (!workFor) return null;
  return (
    <NoticeStrip
      width={width}
      role="status"
      data-control-off-notice={workFor.control ? "on" : "off"}
    >
      <div style={{ minWidth: 0, flex: 1, fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
        {workFor.control
          ? m.viewControlOnAgain({ name: workFor.name })
          : m.viewPillControlOff({ name: workFor.name })}
      </div>
      {workFor.control && (
        <Button
          variant="secondary"
          size="sm"
          pending={following}
          onClick={() => {
            setFollowing(true);
            void window.infinitary.devices
              .controlFromHere()
              .catch(() => {})
              .finally(() => setFollowing(false));
          }}
        >
          {m.devicesJoinControl()}
        </Button>
      )}
    </NoticeStrip>
  );
}
