import { CONNECTION_PORT } from "@shared/connection";
import type { ReachAtAnswer } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { useEffect, useRef, useState } from "react";
import { Button, Input } from "../design";
import { focusWithRing } from "../design/focus";
import { SettingError } from "./settingRows";

/**
 * Reach <name> at another address, under the Controlling row while the
 * first mate is out of reach (design skill `components/devices/RemoteControl`,
 * docs/view.md "Out of reach: another address"): the button opens a field
 * and Try it, which this computer dials pinned to the first mate's key. Enter
 * tries it and Escape closes the field, which gives focus back to the button.
 */
export function ReachAnotherAddress({
  name,
  away,
}: {
  name: string;
  /** The first mate is out of reach: the button is offered. */
  away: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [trying, setTrying] = useState(false);
  const [answer, setAnswer] = useState<ReachAtAnswer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The reached line stays once the first mate is back, until this tab closes.
  if (!away && answer?.outcome !== "reached") return null;
  return (
    <ReachAnotherAddressView
      name={name}
      open={open && away}
      draft={draft}
      trying={trying}
      answer={answer}
      problem={problem}
      onOpen={() => {
        setAnswer(null);
        setProblem(null);
        setOpen(true);
      }}
      onDraft={(next) => {
        setDraft(next);
        // An answer names the address it was for; a new address has none yet.
        setAnswer(null);
        setProblem(null);
      }}
      onCancel={() => {
        setOpen(false);
        setAnswer(null);
        setProblem(null);
      }}
      onTry={() => {
        setTrying(true);
        setAnswer(null);
        setProblem(null);
        void window.infinitary.devices
          .reachAt(draft)
          .then((found) => {
            setAnswer(found);
            if (found.outcome === "reached") setOpen(false);
          })
          .catch((error: unknown) =>
            setProblem(error instanceof Error ? error.message : String(error)),
          )
          .finally(() => setTrying(false));
      }}
    />
  );
}

export type ReachAnotherAddressViewProps = {
  name: string;
  open: boolean;
  draft: string;
  trying: boolean;
  answer: ReachAtAnswer | null;
  /** Try it failed before it could say what answered there. */
  problem?: string | null;
  onOpen: () => void;
  onDraft: (draft: string) => void;
  onCancel: () => void;
  onTry: () => void;
};

export function ReachAnotherAddressView({
  name,
  open,
  draft,
  trying,
  answer,
  problem = null,
  onOpen,
  onDraft,
  onCancel,
  onTry,
}: ReachAnotherAddressViewProps) {
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open && opener.current) focusWithRing(opener.current);
    wasOpen.current = open;
  }, [open]);
  const said = answer && answerWords(answer, name);
  const line = said && (
    <div
      className="fm-devices-aside-say"
      role={answer?.outcome === "reached" ? "status" : "alert"}
      data-tone={answer?.outcome === "reached" ? undefined : "warn"}
      data-reach-answer={answer?.outcome}
    >
      {said}
    </div>
  );
  if (!open)
    return (
      <div className="fm-devices-reach" data-reach-another="">
        {answer?.outcome !== "reached" && (
          <Button ref={opener} variant="secondary" size="sm" onClick={onOpen}>
            {m.settingsControllingReachOpen({ name })}
          </Button>
        )}
        {line}
      </div>
    );
  return (
    <form
      className="fm-devices-reach fm-devices-box"
      data-reach-another="open"
      onSubmit={(event) => {
        event.preventDefault();
        if (!trying && draft.trim()) onTry();
      }}
    >
      <label className="fm-devices-question" htmlFor="reach-another-address">
        {m.settingsControllingReachLabel({ name })}
      </label>
      <div className="fm-devices-aside-say">
        {m.settingsControllingReachHint({ port: String(CONNECTION_PORT), name })}
      </div>
      {line}
      <SettingError error={problem} />
      <div className="fm-devices-aside-actions">
        <Input
          id="reach-another-address"
          mono
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder={m.settingsControllingReachPlaceholder()}
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }}
          style={{ flex: 1, minWidth: 220, width: "auto" }}
        />
        <Button
          type="submit"
          size="sm"
          disabled={!draft.trim()}
          pending={trying}
          pendingLabel={m.settingsControllingReachTrying()}
        >
          {m.settingsControllingReachTry()}
        </Button>
        <Button variant="ghost" size="sm" type="button" disabled={trying} onClick={onCancel}>
          {m.settingsDevicesCancel()}
        </Button>
      </div>
    </form>
  );
}

function answerWords(answer: ReachAtAnswer, name: string): string {
  const address = answer.at ?? "";
  switch (answer.outcome) {
    case "reached":
      return m.settingsControllingReachReached({ name, address });
    case "other-key":
      return m.settingsControllingReachOtherKey({ name, address });
    case "no-answer":
      return m.settingsControllingReachNoAnswer({ address });
    case "not-an-address":
      return m.settingsControllingReachNotAddress();
    case "no-route":
      return m.settingsControllingReachNoRoute({ name });
  }
}
