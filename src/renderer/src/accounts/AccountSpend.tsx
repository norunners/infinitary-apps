import * as m from "@shared/i18n/messages.generated";
import type { AccountSpend } from "@shared/quota";
import { createContext, useContext } from "react";
import { spendParts } from "./accountSpendWords";
import "./customApi.css";

/**
 * Each account's spend this month as the home's last snapshot read it
 * (`QuotaSnapshotView.spend`), for every row Settings, Intelligence draws,
 * a computer's included: the home books that computer's turns. Absent
 * outside Intelligence or from an older home, and then no row says a spend.
 */
export const AccountSpendContext = createContext<readonly AccountSpend[] | undefined>(undefined);

/**
 * One account's month on its row: nothing without the home's reading.
 * `onAddPrices`, where the row can edit its models' prices, follows the
 * words as a button that opens them.
 */
export function SpendLine({
  accountId,
  unpricedModels,
  onAddPrices,
  className,
}: {
  accountId: string;
  /** The names of its models that have no price. */
  unpricedModels?: readonly string[];
  onAddPrices?: () => void;
  className: string;
}) {
  const spend = useContext(AccountSpendContext);
  if (!spend) return null;
  const parts = spendParts(
    spend.find((row) => row.accountId === accountId),
    unpricedModels,
  );
  return (
    <span className={className} data-account-spend={accountId}>
      {parts.join(" · ")}
      {onAddPrices && unpricedModels?.length ? (
        <>
          {" · "}
          <button type="button" className="fm-custom-link fm-spend-link" onClick={onAddPrices}>
            {m.settingsSpendAddPrices()}
          </button>
        </>
      ) : null}
    </span>
  );
}
