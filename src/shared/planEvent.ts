import { z } from "zod";

/**
 * An outside event a part's or a step's card waits for, named as an
 * Automation event rule names one (docs/automation.md, "Events"), such as
 * another project's release; `why` says in a few words what it is, for the
 * wait line. It imports nothing but zod, since plain Node loads it through
 * `requiredActions.ts`.
 */
export const planEventSchema = z.object({
  integration: z.string().trim().min(1).max(100),
  event: z.string().trim().min(1).max(100),
  filter: z.record(z.string(), z.string().max(500)).optional(),
  why: z.string().trim().min(1).max(120),
});
export type PlanEvent = z.infer<typeof planEventSchema>;
