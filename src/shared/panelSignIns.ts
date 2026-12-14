import { z } from "zod";

/**
 * A Claude sign-in email the home knows, on its own computer or one that runs
 * work, with the name a panel, a card and the published views call its
 * account ("Account 3"). The home lays the list on each quota reading it
 * keeps (`QuotaSnapshotView.panelSignInNames`, `panelSignInNames` in
 * src/core/quota/panelAccountLabels.ts).
 */
export const panelSignInNameSchema = z.object({
  signIn: z.string().min(1),
  name: z.string().min(1),
});
export type PanelSignInName = z.infer<typeof panelSignInNameSchema>;

/**
 * The last argument of a read a panel or a card makes (`inf:feed:recent`,
 * `inf:tasks:detail`): the home answers it with each Claude sign-in email
 * written as its account's name (`panelNamed`), as the published views do.
 * The app's own Activity and task record read without it, and keep the email.
 */
export const panelReadSchema = z.object({ panel: z.literal(true) });
export type PanelRead = z.infer<typeof panelReadSchema>;

const ADDRESS_BEFORE = "(?<![\\w.%+-])";
const ADDRESS_AFTER = "(?![\\w%+-]|\\.\\w)";

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Writes each sign-in a line holds as its account's name. A sign-in counts
 * only whole: inside a longer address ("jsam@example.com" holding
 * "sam@example.com", or "sam@example.com.au") it is someone else's, and is
 * left as written. Of two sign-ins that start at one place the longer wins,
 * and letter case is ignored, as an address's is.
 */
export function panelNamer(names: readonly PanelSignInName[]): (text: string) => string {
  const byAddress = new Map<string, string>();
  for (const { signIn, name } of names) {
    const address = signIn.toLowerCase();
    if (!byAddress.has(address)) byAddress.set(address, name);
  }
  if (byAddress.size === 0) return (text) => text;
  const alternatives = [...byAddress.keys()].sort((a, b) => b.length - a.length).map(escaped);
  const pattern = new RegExp(
    `${ADDRESS_BEFORE}(?:${alternatives.join("|")})${ADDRESS_AFTER}`,
    "gi",
  );
  return (text) => text.replace(pattern, (found) => byAddress.get(found.toLowerCase()) ?? found);
}

/**
 * A read's answer as a panel or a card is handed it: every string in it, at
 * any depth, named by `panelNamer`. A saved fact's fills (`said`) are named
 * with its English, since a reader words the line from them; keys are kept.
 */
export function panelNamed<T>(value: T, names: readonly PanelSignInName[]): T {
  if (names.length === 0) return value;
  const name = panelNamer(names);
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return node.includes("@") ? name(node) : node;
    if (Array.isArray(node)) return node.map(walk);
    if (node !== null && typeof node === "object")
      return Object.fromEntries(Object.entries(node).map(([key, held]) => [key, walk(held)]));
    return node;
  };
  return walk(value) as T;
}
