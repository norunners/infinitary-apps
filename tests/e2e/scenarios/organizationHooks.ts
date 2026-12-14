import type { Scenario } from "../mockProvider";
import { sinceLastUser } from "../providerRequest";

/**
 * A Pi crewmate under an organization's hooks (docs/hooks.md, "An
 * organization's hooks"): each task whose ask holds one of the marks below
 * runs one shell command that appends its mark to the journey's proof file
 * and names it, so the file says which commands ran and the hooks read
 * which one is asked.
 */

/** The marks of the journey's tasks, each in its task's ask and its command. */
export const ORGANIZATION_MARKS = [
  "ORG-DENY",
  "BOTH-ALLOW",
  "HOOKS-ON-ORG-DENY",
  "PERSON-DENY",
] as const;
export type OrganizationMark = (typeof ORGANIZATION_MARKS)[number];

/** The words a task's ask carries, around its mark. */
export function organizationAsk(mark: OrganizationMark): string {
  return `seal the hull behind the organization's hooks ${mark}`;
}

/** What each task's crewmate read after its command, by mark, for the journey to assert on. */
export const organizationResults = new Map<OrganizationMark, string>();

export function organizationHooks(file: string): Scenario {
  return () =>
    ({ body, isFirstmate, wantsStream }) => {
      if (isFirstmate || !wantsStream) return undefined;
      const mark = ORGANIZATION_MARKS.find((each) => body.includes(organizationAsk(each)));
      if (!mark) return undefined;
      const { user, results } = sinceLastUser(body);
      if (!user.includes(organizationAsk(mark))) return { text: "" };
      if (results.length === 0)
        return {
          calls: [{ name: "bash", args: { command: `printf '%s\\n' '${mark}' >> '${file}'` } }],
        };
      organizationResults.set(mark, results[0] ?? "");
      if (results.length === 1) return { calls: [{ name: "report", args: { text: "Done." } }] };
      return { text: "Done." };
    };
}
