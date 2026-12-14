import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { basename } from "node:path";
import type { AuditBody } from "@shared/auditEvents";
import type { HostDownloadOffer, HostDownloadTarget } from "../host";

/** Where a task browser's audit events go (docs/audit-stream.md): the computer's own sender. */
export type BrowserAudit = (taskId: string, body: AuditBody) => void;

/**
 * The sender while something takes the audit stream (a managed setup with
 * logs, or a home that hears the stream), so a download is read back for its
 * hash, and a page crossed to the home, only then; with no `auditing`, always
 * the sender.
 */
export function auditSender(options: {
  audit?: BrowserAudit;
  auditing?: () => boolean;
}): BrowserAudit | undefined {
  return options.audit && (options.auditing?.() ?? true) ? options.audit : undefined;
}

/**
 * Hears one download for the audit stream: its start as the host offers
 * it, and its end with the saved file's SHA-256 once it completed. `saved`
 * is where the evidence folder took it, or nothing where it could not, which
 * ends it at once as `not-saved`.
 */
export function auditDownload(
  audit: (body: AuditBody) => void,
  offer: HostDownloadOffer,
  saved: HostDownloadTarget | undefined,
): HostDownloadTarget | undefined {
  const file = saved ? basename(saved.path) : offer.name;
  const at = { url: offer.url, file };
  audit({ name: "browser.download", phase: "start", ...at, bytes: offer.bytes });
  if (!saved) {
    audit({ name: "browser.download", phase: "end", ...at, bytes: 0, outcome: "not-saved" });
    return undefined;
  }
  return {
    path: saved.path,
    done: (outcome) => {
      saved.done(outcome);
      const ended = { name: "browser.download" as const, phase: "end" as const, ...at };
      if (outcome.state !== "completed") {
        audit({ ...ended, bytes: outcome.bytes, outcome: outcome.state });
        return;
      }
      void sha256Of(saved.path).then((sha256) =>
        audit({
          ...ended,
          bytes: outcome.bytes,
          outcome: "completed",
          ...(sha256 ? { sha256 } : {}),
        }),
      );
    },
  };
}

/** A file's SHA-256 in hex, read in a stream; nothing where it cannot be read. */
function sha256Of(path: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", () => resolve(undefined))
      .on("end", () => resolve(hash.digest("hex")));
  });
}
