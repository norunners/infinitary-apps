import { type FirstMatesView, switches } from "@shared/firstMates";
import * as m from "@shared/i18n/messages.generated";
import { reachWords } from "../devices/FirstMateSwitcher";
import { commandMatches } from "./commandRows";

/** Command search's row for one kept first mate (docs/keyboard.md, `first-mates.open`). */
export type FirstMateSearchRow = {
  firstMateId: string;
  label: string;
  context: string;
  refusal: string | null;
};

/**
 * Show your first mate on each computer this one keeps a first mate of,
 * while more than one is kept, found by its computer's name; the shown one
 * says it is shown already.
 */
export function firstMateSearchRows(
  view: FirstMatesView | null,
  query: string,
): FirstMateSearchRow[] {
  if (!view || !switches(view)) return [];
  return view.rows.flatMap((row) => {
    const label = m.commandFirstMatesShow({ name: row.name });
    if (!commandMatches(label, query, [row.name, m.commandFirstMatesOpenWords()])) return [];
    return [
      {
        firstMateId: row.id,
        label,
        context: reachWords(row),
        refusal:
          row.id === view.shown
            ? m.refuseFirstMateShownNow()
            : row.reach === "cannot-control"
              ? m.refuseFirstMateCannotControl()
              : null,
      },
    ];
  });
}
