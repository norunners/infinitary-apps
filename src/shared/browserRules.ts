import { z } from "zod";
import { entriesMeet, listMatches, parseUrlFilter } from "./urlFilters";

/**
 * The organization's rules for the crew's browser (docs/managed-policy.md,
 * "The crew's browser"; docs/task-browser.md, "An organization's rules"),
 * as the effective policy of the computer the browser runs on gives them,
 * held the same in every engine:
 * - `blocked`: addresses no page or frame opens at;
 * - `allowed`: when a source names it, the only addresses a page or frame
 *   opens at, a blocked one still refused;
 * - `headers`: a header added to every request to an address its rule names;
 * - `downloadsOff`: no download is saved;
 * - `httpLocked`: the captain's Open over http is never offered.
 */
export type BrowserRules = {
  blocked: readonly string[];
  allowed: readonly string[] | null;
  headers: readonly HeaderRule[];
  downloadsOff: boolean;
  httpLocked: boolean;
};

export const NO_BROWSER_RULES: BrowserRules = {
  blocked: [],
  allowed: null,
  headers: [],
  downloadsOff: false,
  httpLocked: false,
};

/** A header the organization adds to every request to an address `urls` names. */
export type HeaderRule = { urls: string[]; name: string; value: string };

/** A header's name as HTTP writes one: a token. */
const HEADER_NAME = /^[!#$%&'*+\-.^`|~\w]+$/;

/**
 * Headers the browser itself owns, which a rule may never set: a wrong one
 * would send a request somewhere else or break the connection, never limit
 * a sign-in.
 */
const BROWSER_HEADERS: ReadonlySet<string> = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "upgrade",
  "te",
  "trailer",
  "proxy-authorization",
  "proxy-connection",
  "cookie",
]);

/**
 * One rule. Its length is held by the policy's own cap on a list item
 * (`POLICY_LIST_ITEM_LENGTH_MAX` in `managedPolicy.ts`), which its text is.
 */
const headerRuleSchema = z.strictObject({
  urls: z.array(z.string().trim().min(1)).min(1),
  name: z
    .string()
    .trim()
    .regex(HEADER_NAME)
    .refine((name) => !BROWSER_HEADERS.has(name.toLowerCase())),
  value: z.string().refine((value) => !/[\r\n\0]/.test(value)),
});

/**
 * A header rule as a policy list item: the rule's JSON, its fields in one
 * order, so the same rule from two sources is one item. A source writes it
 * as an object (a profile's dictionary, a JSON object) or as that text (a
 * Windows string, as Chrome's own policies hold a list of objects).
 */
export function headerRuleText(rule: HeaderRule): string {
  return JSON.stringify({ urls: rule.urls, name: rule.name, value: rule.value });
}

/** A rule from its item's text, or undefined when the text is not one. */
export function headerRuleOf(text: string): HeaderRule | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = headerRuleSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** The item a policy key of header rules holds: text that reads as a rule. */
export const headerRuleItemSchema: z.ZodType<string> = z
  .string()
  .refine((text) => headerRuleOf(text) !== undefined);

/**
 * A header rule's addresses this version does not read, such as
 * `*.slack.com`, which Settings lists as it lists such an entry of the
 * blocked and allowed lists, and the rule without them; none left, no rule.
 */
export function headerRuleUnread(text: string): { item?: string; parts: string[] } {
  const rule = headerRuleOf(text);
  if (!rule) return { item: text, parts: [] };
  const parts = rule.urls.filter((url) => parseUrlFilter(url) === undefined);
  if (parts.length === 0) return { item: text, parts };
  const urls = rule.urls.filter((url) => !parts.includes(url));
  return { ...(urls.length > 0 ? { item: headerRuleText({ ...rule, urls }) } : {}), parts };
}

/** The rules an effective policy gives the crew's browser. */
export function browserRulesOf(policy: {
  browserBlockedUrls: readonly string[];
  browserAllowedUrls: readonly string[] | null;
  browserRequestHeaders: readonly string[];
  disableBrowserDownloads: boolean;
  disableBrowserHttpOverride: boolean;
}): BrowserRules {
  return {
    blocked: policy.browserBlockedUrls,
    allowed: policy.browserAllowedUrls,
    headers: policy.browserRequestHeaders.flatMap((text) => headerRuleOf(text) ?? []),
    downloadsOff: policy.disableBrowserDownloads,
    httpLocked: policy.disableBrowserHttpOverride,
  };
}

/** Only web addresses are the rules' to judge: a page's own `data:` or `about:` content never leaves it. */
const WEB = new Set(["http:", "https:", "ws:", "wss:"]);

/**
 * Why the organization refuses to open a page or frame at an address:
 * `blocked`, a blocked list names it, or `not-allowed`, an allowed list
 * does not. Nothing when it may open.
 */
export function pageRefusal(rules: BrowserRules, url: URL): "blocked" | "not-allowed" | undefined {
  if (!WEB.has(url.protocol)) return undefined;
  if (listMatches(rules.blocked, url)) return "blocked";
  if (rules.allowed !== null && !listMatches(rules.allowed, url)) return "not-allowed";
  return undefined;
}

/**
 * The headers the organization adds to a request to an address, or `clash`
 * naming a header two rules give different values there: the request is
 * refused rather than sent with either.
 */
export function headersFor(
  rules: BrowserRules,
  url: URL,
): { headers: { name: string; value: string }[] } | { clash: string } {
  if (!WEB.has(url.protocol) || rules.headers.length === 0) return { headers: [] };
  const byName = new Map<string, { name: string; value: string }>();
  for (const rule of rules.headers) {
    if (!listMatches(rule.urls, url)) continue;
    const key = rule.name.toLowerCase();
    const earlier = byName.get(key);
    if (earlier && earlier.value !== rule.value) return { clash: rule.name };
    byName.set(key, { name: rule.name, value: rule.value });
  }
  return { headers: [...byName.values()] };
}

/**
 * Each header two rules give different values for some address both name,
 * so Settings can say which sites the browser refuses for it: where two
 * rules' sites meet, the narrower one.
 */
export function headerClashes(rules: readonly HeaderRule[]): { name: string; urls: string[] }[] {
  const clashes = new Map<string, { name: string; urls: Set<string> }>();
  for (const [index, one] of rules.entries()) {
    for (const other of rules.slice(index + 1)) {
      if (one.name.toLowerCase() !== other.name.toLowerCase() || one.value === other.value)
        continue;
      const shared = one.urls.flatMap((url) =>
        other.urls.flatMap((each) => entriesMeet(url, each)),
      );
      if (shared.length === 0) continue;
      const key = one.name.toLowerCase();
      const clash = clashes.get(key) ?? { name: one.name, urls: new Set<string>() };
      for (const url of shared) clash.urls.add(url);
      clashes.set(key, clash);
    }
  }
  return [...clashes.values()].map(({ name, urls }) => ({ name, urls: [...urls].sort() }));
}
