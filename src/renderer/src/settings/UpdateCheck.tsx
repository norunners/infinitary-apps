import * as m from "@shared/i18n/messages.generated";
import { useEffect, useState } from "react";
import { UpdateStepButtons, UpdateStepText, useUpdateStep } from "../app/UpdateStepView";
import { refreshUpdateStatus, turnOffPasswordFree, useUpdateState } from "../app/updateState";
import { Button } from "../design";
import { PasswordFreeLine } from "./PasswordFreeLine";
import { SettingError } from "./settingRows";

/**
 * The update row's two pieces on the Version row in Settings → General
 * (docs/alpha.md "Update channels"): the ladder's line under the version,
 * and the step's buttons in the row's control, drawn from the same step as
 * the top-right update notice (../app/UpdateStepView.tsx). Every state names its
 * next step beside a button that takes it; installing still waits for its
 * own click.
 */

export function UpdateRowLine() {
  const { step } = useUpdateStep();
  useEffect(() => {
    void refreshUpdateStatus();
  }, []);
  if (!step) return null;
  return (
    <div
      style={{
        marginTop: "var(--space-2)",
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-3)",
      }}
    >
      <UpdateStepText step={step} />
      <PasswordFree />
    </div>
  );
}

/**
 * Updates with no password on a deb or rpm whose package ships its own
 * updater (docs/linux-packages.md, "Updates with no password"). While
 * Install asks for the password, a tick beside it gives the one yes with
 * that install, and the line gives it at the computer with no screen; once
 * given, the row says so with Turn off.
 */
function PasswordFree() {
  const status = useUpdateState((state) => state.status);
  const allow = useUpdateState((state) => state.allowPasswordFree);
  const busy = useUpdateState((state) => state.busy);
  const problem = useUpdateState((state) => state.passwordFreeProblem);
  const [turningOff, setTurningOff] = useState(false);
  const free = status?.passwordFree;
  if (!free) return null;
  if (free.on)
    return (
      <div
        data-password-free="on"
        style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
          <div style={{ flex: 1, fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
            {m.updatePasswordFreeOn()}
          </div>
          <Button
            size="sm"
            variant="ghost"
            pending={turningOff}
            disabled={busy}
            onClick={() => {
              setTurningOff(true);
              void turnOffPasswordFree().finally(() => setTurningOff(false));
            }}
          >
            {m.updatePasswordFreeTurnOff()}
          </Button>
        </div>
        <SettingError error={problem} />
      </div>
    );
  const offered = status?.install?.asksPassword === true;
  return (
    <div
      data-password-free="off"
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}
    >
      {offered && (
        <label
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: "var(--space-2)",
            fontSize: "var(--text-sm)",
            color: "var(--fg-1)",
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            data-password-free-allow=""
            checked={allow}
            disabled={busy}
            onChange={(event) =>
              useUpdateState.setState({ allowPasswordFree: event.target.checked })
            }
            style={{ marginTop: 2, accentColor: "var(--accent)" }}
          />
          <span>
            {m.updatePasswordFreeAsk()}
            <span style={{ display: "block", color: "var(--fg-3)" }}>
              {m.updatePasswordFreeAskHint()}
            </span>
          </span>
        </label>
      )}
      <PasswordFreeLine lead={m.updatePasswordFreeLine()} line={free.line} />
      <SettingError error={problem} />
    </div>
  );
}

export function UpdateRowControl() {
  const { step } = useUpdateStep();
  if (!step) return null;
  // Check for updates, or the next step where it is not offered, is what command
  // search's Check for updates focuses.
  return <UpdateStepButtons step={step} hook />;
}
