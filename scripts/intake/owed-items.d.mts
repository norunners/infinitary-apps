export const BATCH_SIZE: number;
export type SavedItem = {
  number: number;
  created_at: string;
  updated_at?: string;
  closed_at?: string;
  comments?: number;
  user?: { login?: string; type?: string };
  author_association?: string;
  labels?: ({ name: string } | string)[];
  pull_request?: { url?: string };
};
export type SavedComment = {
  issue_url?: string;
  issue?: number;
  user?: { login?: string; type?: string };
  author_association?: string;
  created_at: string;
};
export type Saved = {
  open?: SavedItem[];
  closed?: SavedItem[];
  comments?: SavedComment[];
  permissions?: Record<string, string>;
  pulls?: { number: number; head?: { sha?: string }; head_sha?: string }[];
  pushes?: { head_sha: string; created_at: string }[];
};
export type OwedItems = {
  since: string | null;
  listed: number;
  noReply: number;
  batches: number[][];
  skipped: { waitingOnAuthor: number; canWrite: number; automation: number; inFlight: number; unchanged: number };
};
export function loginsToRead(saved: Saved): string[];
export function owedItems(input: Saved & { since?: string | null; inFlight?: number[]; batchSize?: number }): OwedItems;
export function parseSaved(text: string, file?: string): unknown;
export function readSaved(dir: string): Required<Saved>;
