import type { PolicyRules } from "@shared/managedPolicy";
import { z } from "zod";

/**
 * A key table with one key of each kind, for the reader's and the merge's
 * tests while no shipped key is a list: the switch the app ships, the remote
 * allow list the approved enterprise plan names next (its four kinds of
 * remote access), and a block list of sites by host name.
 */
export const LIST_RULES = {
  disableBrowser: { kind: "switch" },
  allowRemoteAccess: {
    kind: "allow",
    item: z.enum(["phones", "computer-windows", "work-computers", "this-computer-users"]),
  },
  blockedSites: { kind: "block", item: z.string().regex(/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/) },
} as const satisfies PolicyRules;
