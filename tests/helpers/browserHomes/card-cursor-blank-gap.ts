import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

const ID = "card-cursor-blank-gap";
export const asked: HomeRead[] = [["inf:cards:thread", [ID]]];

export const CURSOR_BLANK_GAP_TITLE = "Repair merges on its own";

const picture = (label: string) =>
  `<figure style="margin:0" aria-label="${label}"><svg viewBox="0 0 300 40" width="300" height="40"><rect x="4" y="8" width="220" height="10" rx="3" fill="var(--fg-3)"></rect><rect x="4" y="24" width="140" height="8" rx="3" fill="var(--line-2)"></rect></svg></figure>`;

/**
 * A merge story's shape, one block per line: a Before and After table whose
 * cells hold only pictures, then the Checked heading. The line break between
 * the table's section and the heading lays out at no size.
 */
const BODY = `<h3>Why</h3>
<p>A fix for a held batch waited for a click whenever its repair changed the approved work.</p>
<h3>Before and after</h3>
<section><table><thead><tr><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody><tr><td>${picture("The activity line before")}</td><td>${picture("The activity line after")}</td></tr><tr><td></td><td>${picture("The activity line for a task you approved")}</td></tr></tbody></table></section>
<h3>Checked</h3>
<p>Five of five scenarios ran live in the product.</p>
`;

export default async function seed(userDataDir: string): Promise<void> {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: ID,
      author: "firstmate",
      meta: "firstmate",
      title: CURSOR_BLANK_GAP_TITLE,
      body: BODY,
      actions: [{ id: "done", label: "Got it", variant: "primary", default: true }],
      priority: 30,
      status: "ready",
      createdAt: Date.now(),
    });
  } finally {
    db.close();
  }
}
