import type { AccountView } from "@shared/accounts";
import type { CustomApiView } from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import type { QuotaProviderView } from "@shared/quota";
import { QuotaMicroMeter } from "../design";
import { measuredAgeText, rowView } from "../settings/accountRows";

/**
 * A connection's Reader tag (docs/custom-api.md, "An allowance reader"),
 * for its head, wherever the connection is saved.
 */
export function CustomReaderTag({ view }: { view: CustomApiView }) {
  if (!view.allowanceReader) return null;
  return (
    <span
      className="fm-custom-tag"
      title={m.settingsSubscriptionsReaderTagTitle()}
      data-reader-tag=""
    >
      {m.settingsSubscriptionsReaderTag()}
    </span>
  );
}

/**
 * What a connection's allowance reader last read, on the computer that keeps
 * the connection: its windows with their age, or why the last run read none,
 * drawn as an account row draws them (`rowView`). A connection with a
 * spending budget and no reader draws its budget's window the same way
 * (docs/custom-api.md, "A spending budget"). Nothing without either.
 */
export function CustomAllowance({
  view,
  account,
  row,
}: {
  view: CustomApiView;
  account: AccountView | undefined;
  row: QuotaProviderView | undefined;
}) {
  if (!account || (!view.allowanceReader && !row?.budget)) return null;
  const now = Date.now();
  const reading = rowView(
    view.allowanceReader ? { ...account, allowanceReader: view.allowanceReader } : account,
    row,
    now,
  );
  return (
    <div className="fm-custom-allowance" data-custom-allowance="">
      {reading.meters.map((meter) => (
        <QuotaMicroMeter
          key={meter.id}
          label={meter.label}
          {...(meter.percent !== undefined ? { percentRemaining: meter.percent } : {})}
          pace={meter.pace}
          {...(meter.resetText ? { resetText: meter.resetText } : {})}
          {...(meter.clock !== undefined ? { clockPercent: meter.clock } : {})}
          stale={reading.kind === "stale"}
        />
      ))}
      {reading.verdict && (
        <span className="fm-custom-allowance-note" data-tone={reading.verdict.tone}>
          {reading.verdict.text}
        </span>
      )}
      {reading.kind === "ok" && row?.measuredAt !== undefined && (
        <span className="fm-custom-allowance-note">{measuredAgeText(row.measuredAt, now)}</span>
      )}
      {reading.stateText && (
        <span className="fm-custom-allowance-note" data-tone={reading.stateTone}>
          {reading.stateText}
        </span>
      )}
    </div>
  );
}
