import * as m from "@shared/i18n/messages.generated";
import { useEffect, useRef } from "react";
import { Button } from "../design";
import { useRestLabel } from "../design/core/restLabel";
import { focusWithRing } from "../design/focus";

/**
 * One account's stop on its provider's rail (design skill
 * `components/core/OneAtATime.prompt.md`): lit for the account in use, a
 * fact shown on rest; hollow for another, a button that only arms the
 * group's confirm (`onArm`), or no control at all where it cannot switch now.
 */
export function OneActiveStop({
  accountId,
  account,
  provider,
  lit,
  onArm,
}: {
  accountId: string;
  account: string;
  provider: string;
  lit: boolean;
  onArm?: () => void;
}) {
  const litWords = m.settingsSubscriptionsStopActive({ account, provider });
  const makeWords = m.settingsSubscriptionsStopMakeActive({ account, provider });
  const rest = useRestLabel(lit ? litWords : onArm ? makeWords : undefined, { fact: lit });
  if (lit)
    return (
      <span
        className="fm-subs-stop"
        data-lit=""
        data-one-active-stop={accountId}
        role="img"
        aria-label={litWords}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a fact shown on rest is a stop of its own, so the keyboard reads it as the pointer does
        tabIndex={0}
        {...rest}
      />
    );
  const name = m.settingsSubscriptionsStopNotActive({ account });
  if (!onArm)
    return (
      <span
        className="fm-subs-stop"
        data-one-active-stop={accountId}
        role="img"
        aria-label={name}
      />
    );
  return (
    <button
      type="button"
      className="fm-subs-stop"
      data-one-active-stop={accountId}
      aria-label={name}
      aria-description={makeWords}
      {...rest}
      onClick={onArm}
    />
  );
}

/**
 * The one question under a provider's group before its account in use
 * changes, since a switch moves the old account's tasks into a new
 * conversation. Only Make {to} active switches; Cancel and Escape leave
 * everything as it was. Focus starts on Make {to} active.
 */
export function OneActiveConfirm({
  provider,
  to,
  from,
  onMake,
  onCancel,
}: {
  provider: string;
  to: string;
  /** The account in use now, by its label; absent while none is. */
  from?: string;
  onMake: () => void;
  onCancel: () => void;
}) {
  const make = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (make.current) focusWithRing(make.current);
  }, []);
  return (
    <fieldset
      className="fm-subs-switch"
      aria-label={m.settingsSubscriptionsSwitchGroup({ provider })}
      data-one-active-confirm=""
      onKeyDown={(event) => {
        // Escape here answers the question, never closes Settings.
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <p className="fm-subs-switch-words">
        {m.cardAccountSwitchActiveTitle({ to, provider })}
        <span>
          {from === undefined
            ? m.settingsSubscriptionsSwitchNoneActive({ provider })
            : m.settingsSubscriptionsSwitchMoves({ from, to })}
        </span>
      </p>
      <Button ref={make} variant="primary" size="sm" onClick={onMake}>
        {m.cardAccountSwitchActiveMake({ to })}
      </Button>
      <Button variant="ghost" size="sm" onClick={onCancel}>
        {m.settingsSubscriptionsResetSlotsCancel()}
      </Button>
    </fieldset>
  );
}
