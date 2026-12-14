import { X509Certificate } from "node:crypto";
import {
  CUSTOM_API_MAX_CERTIFICATES,
  type CustomApiReview,
  type CustomCertificateRefusal,
  type CustomCertificateSkip,
  type CustomCertificateView,
} from "@shared/customApi";
import { cutText } from "@shared/textCut";
import { CustomApiError, type CustomNetworkMode } from "./customApiPolicy";

const MAX_PEM_BYTES = 64 * 1024;

export type { CustomCertificateView };

/**
 * A certificate file refused whole, with why as a closed reason. Its message
 * stays the category's; a caller hands the reason on and the form words it.
 */
export class CustomCertificateRefused extends CustomApiError {
  constructor(readonly certificate: CustomCertificateRefusal) {
    super("certificate-policy");
  }
}

export type CustomCertificateFileReview = {
  certificates: CustomCertificateView[];
  /** Certificates in the file that are neither shown for approval nor saved. */
  skipped: CustomCertificateSkip[];
  /** The kept CA certificates alone, as PEM: what a connection saves. */
  pem: string;
};

/**
 * A chosen file: its valid CA certificates for review, and each other
 * certificate named with why it is left out. Local, bounded, sends nothing.
 */
export function reviewCustomApiCertificateFile(pem: string): CustomCertificateFileReview {
  const { kept, skipped } = readBundle(pem);
  return {
    certificates: kept.map(view),
    skipped,
    pem: kept.map((certificate) => certificate.toString()).join(""),
  };
}

/** The review a form shows: a refused file comes back as its reason, never as a thrown message. */
export function reviewCustomApiCertificateChoice(
  pem: string,
): Pick<CustomApiReview, "certificates" | "skipped" | "pem" | "certificateRefusal"> {
  try {
    return reviewCustomApiCertificateFile(pem);
  } catch (error) {
    if (error instanceof CustomCertificateRefused)
      return { certificates: [], certificateRefusal: error.certificate };
    throw error;
  }
}

/** Saved material, which holds only valid CA certificates: anything else refuses it. */
export function reviewCustomApiCertificates(pem: string): CustomCertificateView[] {
  return strictCertificates(pem).map(view);
}

export type CustomCertificateApproval = {
  pem: string;
  /** The identities reviewed and explicitly approved for this connection. */
  fingerprints: readonly string[];
};

/** No global trust edits, remote downloads, client keys or certificate bypass. */
export function approvedCustomApiCertificates(
  approval: CustomCertificateApproval | undefined,
  mode: CustomNetworkMode,
): string[] {
  if (!approval) return [];
  if (mode !== "private") throw new CustomApiError("certificate-policy");
  const certificates = strictCertificates(approval.pem);
  const actual = certificates.map((certificate) => certificate.fingerprint256);
  if (
    actual.length !== approval.fingerprints.length ||
    actual.some((fingerprint, index) => fingerprint !== approval.fingerprints[index])
  ) {
    throw new CustomApiError("certificate-policy");
  }
  return certificates.map((certificate) => certificate.toString());
}

function view(certificate: X509Certificate): CustomCertificateView {
  return {
    subject: safeIdentity(certificate.subject),
    issuer: safeIdentity(certificate.issuer),
    fingerprint: certificate.fingerprint256,
    validFrom: certificate.validFromDate.toISOString(),
    validTo: certificate.validToDate.toISOString(),
  };
}

const STRICT_REFUSAL: Record<CustomCertificateSkip["reason"], CustomCertificateRefusal> = {
  server: "server-only",
  expired: "expired",
  duplicate: "duplicate",
};

function strictCertificates(pem: string): X509Certificate[] {
  const { kept, skipped } = readBundle(pem);
  const first = skipped[0];
  if (first) throw new CustomCertificateRefused(STRICT_REFUSAL[first.reason]);
  return kept;
}

const BEGIN = /^-----BEGIN ([A-Z0-9 ]+)-----$/;
// Lines an export tool writes around a certificate: OpenSSL's PKCS #12
// attribute bag and its subject and issuer lines, and comment lines.
const BAG = /^Bag Attributes\b/;
const NAME_LINE = /^(subject|issuer)\s*=/;
// PKCS #7 signedData's object identifier (1.2.840.113549.1.7.2) as DER bytes,
// which opens a .p7b saved in binary form.
const PKCS7_SIGNED_DATA = Buffer.from("06092a864886f70d010702", "hex");

function readBundle(pem: string): {
  kept: X509Certificate[];
  skipped: CustomCertificateSkip[];
} {
  if (typeof pem !== "string") throw new CustomCertificateRefused("unreadable");
  if (Buffer.byteLength(pem) > MAX_PEM_BYTES) throw new CustomCertificateRefused("too-large");
  // A key or a PKCS #7 bundle anywhere in the file names the file, whatever else it holds.
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(pem))
    throw new CustomCertificateRefused("private-key");
  if (/-----BEGIN (PKCS7|CMS)-----/.test(pem)) throw new CustomCertificateRefused("pkcs7");
  const blocks: string[] = [];
  let open: string[] | undefined;
  let inBag = false;
  for (const raw of pem.replace(/^﻿/, "").split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (open) {
      open.push(line);
      if (line === "-----END CERTIFICATE-----") {
        blocks.push(open.join("\n"));
        open = undefined;
      }
      continue;
    }
    if (!line) continue;
    const begin = BEGIN.exec(line);
    if (begin) {
      if (begin[1] !== "CERTIFICATE") throw new CustomCertificateRefused("unreadable");
      open = [line];
      inBag = false;
      continue;
    }
    if (BAG.test(line)) {
      inBag = true;
      continue;
    }
    if ((inBag && /^\s/.test(raw)) || NAME_LINE.test(line) || line.startsWith("#")) continue;
    throw new CustomCertificateRefused("unreadable");
  }
  if (open || blocks.length === 0) throw new CustomCertificateRefused("unreadable");

  const now = Date.now();
  const seen = new Set<string>();
  const kept: X509Certificate[] = [];
  const skipped: CustomCertificateSkip[] = [];
  for (const block of blocks) {
    const certificate = parse(block);
    const fingerprint = certificate.fingerprint256;
    const subject = safeIdentity(certificate.subject);
    if (seen.has(fingerprint)) skipped.push({ subject, reason: "duplicate" });
    else {
      seen.add(fingerprint);
      if (!certificate.ca) skipped.push({ subject, reason: "server" });
      else if (
        certificate.validFromDate.getTime() > now ||
        certificate.validToDate.getTime() <= now
      )
        skipped.push({ subject, reason: "expired" });
      else kept.push(certificate);
    }
  }
  if (kept.length === 0)
    throw new CustomCertificateRefused(
      skipped.some((skip) => skip.reason === "expired") ? "expired" : "server-only",
    );
  if (kept.length > CUSTOM_API_MAX_CERTIFICATES) throw new CustomCertificateRefused("too-many");
  return { kept, skipped };
}

function parse(block: string): X509Certificate {
  try {
    return new X509Certificate(block);
  } catch {
    // Native parsing errors can quote submitted material, so only a reason leaves here.
    const der = Buffer.from(block.replace(/-----[A-Z ]+-----|\s/g, ""), "base64");
    const opening = der.subarray(0, 32);
    throw new CustomCertificateRefused(
      opening.includes(PKCS7_SIGNED_DATA) ? "pkcs7" : "unreadable",
    );
  }
}

function safeIdentity(identity: string): string {
  // Identity is shown as text by callers, never markup, a URL or an action.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Certificate identity is untrusted display text.
  return cutText(identity.replace(/[\u0000-\u001f\u007f]/g, " "), 512);
}
