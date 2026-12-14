import { TakeOverSection } from "../settings/TakeOverSection";
import { useShellStore } from "./store";

/**
 * Take over in a window the first mate's computer cut for Can control being
 * off (docs/view.md, "A computer that cannot control"): this computer can
 * still run the first mate, so while its work says that computer is out of
 * reach the window offers Take over beside the note, as Controlling in
 * Settings does where it can control.
 */
export function ControlOffTakeOver() {
  const mac = useShellStore((s) =>
    s.thisMac?.role === "view" && s.thisMac.controlOff === true ? s.thisMac : null,
  );
  if (!mac?.takeOver) return null;
  return (
    <div
      data-control-off-take-over=""
      style={{
        position: "absolute",
        left: "50%",
        // Under the crew in the middle of the window, never over it.
        bottom: "var(--space-8)",
        transform: "translateX(-50%)",
        width: "min(560px, calc(100% - 48px))",
        padding: "var(--space-4)",
        background: "var(--bg-1)",
        border: "1px solid var(--line-1)",
        borderRadius: "var(--radius-m)",
        pointerEvents: "auto",
      }}
    >
      <TakeOverSection name={mac.name} offer={mac.takeOver} alone />
    </div>
  );
}
