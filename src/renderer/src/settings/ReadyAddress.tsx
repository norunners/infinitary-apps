import { CONNECTION_PORT } from "@shared/connection";
import { typedDialAddress } from "@shared/devices";
import type { MoveLeave } from "@shared/firstMateRoles";
import type { HomeMoveReady } from "@shared/homeMove";
import * as m from "@shared/i18n/messages.generated";
import { useId, useRef, useState } from "react";
import { Button, Input } from "../design";

export function ReadyAddress({
  deviceId,
  name,
  leave,
  accept,
}: {
  deviceId: string;
  name: string;
  leave: MoveLeave;
  accept: (address: string, ready: HomeMoveReady) => void;
}) {
  const field = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const close = () => {
    if (checking) return;
    setOpen(false);
    setDraft("");
    setProblem(null);
    opener.current?.focus();
  };
  const check = async () => {
    if (checking) return;
    const address = typedDialAddress(draft, CONNECTION_PORT);
    if (!address) {
      setProblem(m.settingsControllingReachNotAddress());
      return;
    }
    setChecking(true);
    setProblem(null);
    try {
      const ready = await window.infinitary.devices.homeMove.ready(deviceId, leave, address);
      if (ready.addressCheck === "reached") accept(address, ready);
      else if (ready.addressCheck === "other-key")
        setProblem(m.settingsControllingReachOtherKey({ name, address }));
      else if (ready.addressCheck === "no-answer")
        setProblem(m.settingsControllingReachNoAnswer({ address }));
      else setProblem(m.settingsDevicesMoveCouldNot({ device: name }));
    } catch {
      setProblem(m.settingsDevicesMoveCouldNot({ device: name }));
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="fm-devices-reach" data-ready-address="">
      <Button
        variant="secondary"
        size="sm"
        ref={opener}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {m.devicesMoveGiveAddress()}
      </Button>
      {open && (
        <form
          className="fm-devices-box fm-devices-ready-address-form"
          onSubmit={(event) => {
            event.preventDefault();
            void check();
          }}
        >
          <label className="fm-devices-question" htmlFor={field}>
            {m.settingsDevicesAddressTitle()}
          </label>
          <div className="fm-devices-aside-actions">
            <Input
              id={field}
              mono
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder={m.settingsControllingReachPlaceholder()}
              readOnly={checking}
              value={draft}
              style={{ flex: 1, minWidth: 220, width: "auto" }}
              onChange={(event) => {
                setDraft(event.currentTarget.value);
                setProblem(null);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                close();
              }}
            />
            <Button
              size="sm"
              type="submit"
              disabled={!draft.trim()}
              pending={checking}
              pendingLabel={m.devicesFirstMatesChecking()}
            >
              {m.devicesMoveCheckAddress()}
            </Button>
          </div>
          {problem && (
            <div className="fm-devices-aside-say" data-tone="warn" role="alert">
              {problem}
            </div>
          )}
        </form>
      )}
    </div>
  );
}
