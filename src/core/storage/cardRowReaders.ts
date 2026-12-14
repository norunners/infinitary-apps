import { type CardFile, cardFileSchema } from "@shared/cardFiles";
import { cardReadsSchema, cardViewsSchema } from "@shared/cardReads";
import {
  type Card,
  type LiveAttachment,
  liveAttachmentSchema,
  oneMergeEffect,
} from "@shared/cards";
import { type RiskAssessment, riskAssessmentSchema } from "@shared/risk";
import { z } from "zod";

/** A card row's JSON columns that read leniently: one that no longer parses leaves its part off the card. */
type CardRowJson = {
  attachment_json: string | null;
  files_json: string | null;
  live_reads_json: string | null;
  risk_json: string | null;
};

/**
 * A row's live attachment, read on its own: one that no longer reads as an
 * attachment is left off its card rather than taking the card with it.
 */
export function attachmentOf(row: CardRowJson): LiveAttachment | undefined {
  if (!row.attachment_json) return undefined;
  try {
    const parsed = liveAttachmentSchema.safeParse(JSON.parse(row.attachment_json));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A row's files for the captain, read on their own like its attachment:
 * ones that no longer read are left off the card rather than taking it along.
 */
export function filesOf(row: CardRowJson): CardFile[] | undefined {
  if (!row.files_json) return undefined;
  try {
    const parsed = z.array(cardFileSchema).min(1).safeParse(JSON.parse(row.files_json));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A row's risk assessment, read on its own like its attachment: one that no
 * longer reads is left off its card rather than taking the card with it.
 */
export function riskOf(row: CardRowJson): RiskAssessment | undefined {
  if (!row.risk_json) return undefined;
  try {
    const parsed = riskAssessmentSchema.safeParse(JSON.parse(row.risk_json));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A row's live reads and views, read on their own like its attachment: a
 * value that no longer reads is left off its card rather than taking the
 * card with it, and the card draws without live data.
 */
export function liveReadsOf(row: CardRowJson): Pick<Card, "reads" | "sql"> {
  if (!row.live_reads_json) return {};
  try {
    const parsed = z
      .object({ reads: cardReadsSchema.optional(), sql: cardViewsSchema.optional() })
      .safeParse(JSON.parse(row.live_reads_json));
    if (!parsed.success) return {};
    const { reads, sql } = parsed.data;
    return { ...(reads?.length ? { reads } : {}), ...(sql?.length ? { sql } : {}) };
  } catch {
    return {};
  }
}

export type CardRevision = {
  cardId: string;
  revision: number;
  title: string;
  body: string;
  actions: Card["actions"];
  createdAt: number;
  replacedAt: number;
  replacedBy: string;
  model?: string;
  modelEffort?: Card["modelEffort"];
};

export type RevisionRow = {
  card_id: string;
  revision: number;
  title: string;
  body: string;
  actions_json: string;
  created_at: number;
  replaced_at: number;
  replaced_by: string;
  model: string | null;
  model_effort: Card["modelEffort"] | null;
};

export function revisionOf(row: RevisionRow): CardRevision {
  return {
    cardId: row.card_id,
    revision: row.revision,
    title: row.title,
    body: row.body,
    actions: oneMergeEffect(JSON.parse(row.actions_json)),
    createdAt: row.created_at,
    replacedAt: row.replaced_at,
    replacedBy: row.replaced_by,
    ...(row.model ? { model: row.model } : {}),
    ...(row.model_effort ? { modelEffort: row.model_effort } : {}),
  };
}
