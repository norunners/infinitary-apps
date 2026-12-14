import type { CustomCertificateSkip, CustomCertificateView } from "@shared/customApi";
import { customCertificateText } from "@shared/customCertificateFile";
import * as m from "@shared/i18n/messages.generated";
import { type ReactNode, useRef } from "react";
import { Button } from "../design";
import type { CustomApiClient } from "./customApiClient";
import { placeCustomApiFailure } from "./customApiFailures";

/** The most a chosen file, or the PEM text made from it, may weigh: the core's review limit. */
const MOST_BYTES = 64 * 1024;

/** The organization certificates a connection sends with Save. */
export type CertificateChoice = {
  /** What Save sends: the reviewed CA certificates as PEM, or the chosen file's own text. */
  pem: string;
  /** The saved connection's certificates stay as they are. */
  keep: boolean;
  certificates: CustomCertificateView[];
  skipped: CustomCertificateSkip[];
};

export function noCertificates(keep = false, certificates: CustomCertificateView[] = []) {
  return { pem: "", keep, certificates, skipped: [] } satisfies CertificateChoice;
}

const SKIPPED: Record<CustomCertificateSkip["reason"], () => string> = {
  server: () => m.accountsCustomApiCertificateSkippedServer(),
  expired: () => m.accountsCustomApiCertificateSkippedExpired(),
  duplicate: () => m.accountsCustomApiCertificateSkippedDuplicate(),
};

/**
 * Organization certificates for a private connection: the chosen file's CA
 * certificates to approve, each certificate left out of it with why, and
 * why a file is refused, all in the person's language.
 */
export function CustomCertificatesField({
  id,
  review,
  destination,
  choice,
  onChoice,
  approved,
  onApprove,
  onError,
  onEdited,
  error,
}: {
  id: string;
  review: CustomApiClient["review"];
  /** The address the certificates are reviewed for. */
  destination: string;
  choice: CertificateChoice;
  onChoice: (next: CertificateChoice) => void;
  approved: boolean;
  onApprove: (on: boolean) => void;
  onError: (text: string) => void;
  onEdited: () => void;
  error: ReactNode;
}) {
  // A file chosen while an earlier one is still being read replaces it.
  const latest = useRef(0);
  const refuse = (certificate: "too-large" | "unreadable" | undefined) =>
    onError(
      certificate
        ? placeCustomApiFailure("certificate-policy", {
            address: destination,
            stage: "address",
            certificate,
          }).text
        : m.accountsCustomApiCertificateUnreadable(),
    );
  const choose = async (file: File | undefined) => {
    const turn = ++latest.current;
    onEdited();
    onApprove(false);
    if (!file || file.size > MOST_BYTES) {
      onChoice(noCertificates());
      refuse("too-large");
      return;
    }
    const text = customCertificateText(new Uint8Array(await file.arrayBuffer()));
    if (turn !== latest.current) return;
    if (new TextEncoder().encode(text).length > MOST_BYTES) {
      onChoice(noCertificates());
      refuse("too-large");
      return;
    }
    onChoice({ ...noCertificates(), pem: text });
    try {
      const reviewed = await review(destination, "private", text);
      if (turn !== latest.current) return;
      if (reviewed.certificateRefusal) {
        onError(
          placeCustomApiFailure("certificate-policy", {
            address: destination,
            stage: "address",
            certificate: reviewed.certificateRefusal,
          }).text,
        );
        return;
      }
      onChoice({
        pem: reviewed.pem ?? text,
        keep: false,
        certificates: reviewed.certificates,
        skipped: reviewed.skipped ?? [],
      });
    } catch {
      // A computer on an older version throws its refusal, and its words are not the person's.
      if (turn === latest.current) refuse(undefined);
    }
  };

  return (
    <fieldset className="fm-custom-box" data-custom-certificates>
      <legend>{m.accountsCustomApiCertificatesTitle()}</legend>
      <p className="fm-custom-hint">{m.accountsCustomApiCertificatesHint()}</p>
      <label htmlFor={`${id}-ca`}>{m.accountsCustomApiChooseCertificate()}</label>
      <input
        id={`${id}-ca`}
        type="file"
        accept=".pem,.crt,.cer,.der"
        onChange={(event) => void choose(event.target.files?.[0])}
      />
      {choice.certificates.length > 0 && (
        <>
          <ul className="fm-custom-certificates">
            {choice.certificates.map((certificate) => (
              <li key={certificate.fingerprint} data-custom-certificate-reviewed>
                <p>{certificate.subject}</p>
                <p className="fm-custom-hint">
                  {m.accountsCustomApiIssuer({
                    issuer: certificate.issuer,
                    from: certificate.validFrom,
                    to: certificate.validTo,
                  })}
                </p>
                <p className="fm-custom-mono">{certificate.fingerprint}</p>
              </li>
            ))}
          </ul>
          {choice.skipped.length > 0 && (
            <div data-custom-certificates-skipped>
              <p className="fm-custom-hint">{m.accountsCustomApiCertificatesSkipped()}</p>
              <ul className="fm-custom-certificates">
                {choice.skipped.map((skip, index) => (
                  // A file may name one subject twice, so its place keeps each row apart.
                  // biome-ignore lint/suspicious/noArrayIndexKey: the list is fixed per review.
                  <li key={index} data-custom-certificate-skipped>
                    <p>{skip.subject}</p>
                    <p className="fm-custom-hint">{SKIPPED[skip.reason]()}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <label className="fm-custom-choice">
            <input
              type="checkbox"
              checked={approved}
              onChange={(event) => onApprove(event.target.checked)}
            />
            {m.accountsCustomApiApproveCertificates()}
          </label>
        </>
      )}
      {(choice.pem || choice.keep) && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            latest.current++;
            onEdited();
            onApprove(false);
            onChoice(noCertificates());
          }}
        >
          {m.accountsCustomApiRemoveCertificate()}
        </Button>
      )}
      {error}
    </fieldset>
  );
}
