import {
  CUSTOM_API_MAX_CERTIFICATES,
  CUSTOM_TOKEN_FAILURE,
  type CustomApiAnswer,
  type CustomApiFailureCategory,
  type CustomCapabilityProfile,
  type CustomCertificateRefusal,
  type CustomCheckTimeout,
  type CustomNetworkMode,
  customNetworkLabel,
} from "@shared/customApi";
import { HERE } from "@shared/deviceNames";
import { formatList, formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { reasoningWord } from "@shared/reasoning";

/** Where a failure is told: beside the field at fault, on a model's row, or above Save. */
export type CustomApiFailurePlace =
  | "address"
  | "http"
  | "key"
  | "headers"
  | "certificates"
  | "models"
  | "row"
  | "save";

export type PlacedFailure = {
  at: CustomApiFailurePlace;
  text: string;
  /** An address the person can take with one press, such as the same one ending in /v1. */
  fix?: string;
  /** The list did not answer: Save goes on without it, and Fetch says the list is unavailable. */
  noList?: boolean;
  /** An organization's own certificate could fix it, so the form offers to add one. */
  askCertificate?: boolean;
  /** On the row, at its Reasoning field: the server refused the settings its profile sends. */
  reasoning?: true;
};

export type FailureContext = {
  /** The address as entered or canonical; its host and path go into the sentence. */
  address: string;
  /** `address`: preparing or reading the network; `list`: the model list; `check`: a model's test. */
  stage: "address" | "list" | "check";
  model?: string;
  /** Whether the server's model list answered, which makes a 404 the model's. */
  listed?: boolean;
  /** Whether a key goes with the request, typed or kept from the saved connection. */
  keyed?: boolean;
  tokenCommand?: boolean;
  /** The network the address was read as, for where a certificate can be added. */
  network?: CustomNetworkMode;
  /** An operation address's base, offered in its place. */
  suggestion?: string;
  /** `destination`: what DNS answered for the name, read with the live line. */
  answers?: readonly CustomApiAnswer[];
  /** `destination`: whether an exception for this address can be made. */
  exceptionOffered?: boolean;
  /** `server`: the HTTP status the server answered with; a 4xx there is a refusal. */
  status?: number;
  /** A refusal's own reason, as the core cut and checked it. */
  reason?: string;
  /** The computer that reads the address, as the form names it. Absent, this Mac. */
  who?: string;
  /** `certificate-policy`: why the chosen certificate file was refused whole. */
  certificate?: CustomCertificateRefusal;
  /** `server`: the check was answered without the profile's reasoning and cache fields. */
  settingsRefused?: boolean;
  /** The line's profile, by id; `profiles` gives the name the form shows for it. */
  profile?: string;
  profiles?: readonly CustomCapabilityProfile[];
  /** `timeout`: the reasoning level whose own time ran out, and which of the checked levels it was. */
  timedOutAt?: CustomCheckTimeout;
};

const CERTIFICATE_REFUSAL: Record<CustomCertificateRefusal, () => string> = {
  unreadable: () => m.accountsCustomApiCertificateRefusedUnreadable(),
  "private-key": () => m.accountsCustomApiCertificateRefusedPrivateKey(),
  pkcs7: () => m.accountsCustomApiCertificateRefusedPkcs7(),
  "server-only": () => m.accountsCustomApiCertificateRefusedServerOnly(),
  expired: () => m.accountsCustomApiCertificateRefusedExpired(),
  "too-many": () =>
    m.accountsCustomApiCertificateRefusedTooMany({
      count: formatNumber(CUSTOM_API_MAX_CERTIFICATES),
    }),
  duplicate: () => m.accountsCustomApiCertificateRefusedDuplicate(),
  "too-large": () => m.accountsCustomApiCertificateTooLarge(),
};

/** The words that show a person's exception for an address, on its line and its connection. */
export const CUSTOM_EXCEPTION_WORDS = {
  get line() {
    return m.accountsCustomApiExceptionLine();
  },
  get tag() {
    return m.accountsCustomApiExceptionTag();
  },
} as const;

function answerWords(answer: CustomApiAnswer, who?: string): string {
  if (answer.kind === "reserved")
    return m.accountsCustomApiAnswerReserved({ address: answer.address });
  const label = customNetworkLabel(answer.kind, who);
  return m.accountsCustomApiAnswerKind({
    address: answer.address,
    kind: `${label.charAt(0).toLowerCase()}${label.slice(1)}`,
  });
}

/**
 * The refused destination, saying what DNS answered when the name was read:
 * a reserved answer, or answers in more than one kind of network.
 */
export function destinationWords(
  context: Pick<FailureContext, "answers" | "exceptionOffered" | "who">,
): string {
  const answers = context.answers ?? [];
  if (!answers.length) return m.accountsCustomApiDestinationRefused();
  const reserved = answers.some((answer) => answer.kind === "reserved");
  const answered = formatList(answers.map((answer) => answerWords(answer, context.who)));
  if (context.exceptionOffered)
    return reserved
      ? m.accountsCustomApiDestinationReserved({ answered })
      : m.accountsCustomApiDestinationMixed({ answered });
  const here = context.who ?? HERE.this;
  return reserved
    ? m.accountsCustomApiDestinationReservedNever({ answered, here })
    : m.accountsCustomApiDestinationMixedNever({ answered, here });
}

function hostAndPath(address: string): { host: string; where: string; base: string } {
  try {
    const url = new URL(address.trim());
    const path = url.pathname.replace(/\/+$/, "");
    return { host: url.host, where: `${url.host}${path}`, base: `${url.origin}${path}` };
  } catch {
    const trimmed = address.trim();
    return { host: trimmed, where: trimmed, base: trimmed };
  }
}

function withV1(base: string): string | undefined {
  return /\/v\d+$/i.test(base) ? undefined : `${base}/v1`;
}

/**
 * Turns a typed failure category into a plain sentence at the place it can be
 * fixed. The category is the core's; the words and the place are the form's.
 */
export function placeCustomApiFailure(
  category: CustomApiFailureCategory,
  context: FailureContext,
): PlacedFailure {
  const { host, where, base } = hostAndPath(context.address);
  const model = context.model ?? m.accountsCustomApiThisModel();
  const check = context.stage === "check";
  const operation = context.stage === "list" ? "models" : "chat/completions";
  switch (category) {
    case "address":
      return context.suggestion
        ? {
            at: "address",
            text: m.accountsCustomApiOperationAddress(),
            fix: context.suggestion,
          }
        : {
            at: "address",
            text: m.accountsCustomApiFullAddress(),
          };
    case "destination":
      return {
        at: "address",
        text: destinationWords(context),
      };
    case "network":
      return {
        at: "address",
        text: m.accountsCustomApiUnreachable({ host }),
      };
    case "timeout":
    case "stalled":
      return check
        ? {
            at: "row",
            text: context.timedOutAt
              ? m.accountsCustomApiTestSlowAtLevel({
                  model,
                  level: reasoningWord({ level: context.timedOutAt.level }),
                  reached: formatNumber(context.timedOutAt.reached),
                  levels: formatNumber(context.timedOutAt.levels),
                })
              : m.accountsCustomApiTestSlow({ model }),
          }
        : { at: "address", text: m.accountsCustomApiHostSlow({ host }) };
    case "certificate":
      return context.network === "private"
        ? {
            at: "address",
            text: m.accountsCustomApiCertificateAdd({ host }),
            askCertificate: true,
          }
        : { at: "address", text: m.accountsCustomApiCertificate({ host }) };
    case "redirect":
      return {
        at: "address",
        text: m.accountsCustomApiRedirect(),
      };
    case "not-found": {
      if (check && context.listed)
        return { at: "row", text: m.accountsCustomApiNotOffered({ model }) };
      const fix = withV1(base);
      // A missing list is no failure on its own: some servers have none. When
      // the address lacks a version, it is offered the one many servers use.
      if (context.stage === "list" && !fix) return { at: "models", text: "", noList: true };
      return {
        at: "address",
        text: fix
          ? m.accountsCustomApiNothingAnsweredV1({ where, operation })
          : m.accountsCustomApiNothingAnswered({ where, operation }),
        ...(fix ? { fix } : {}),
        ...(context.stage === "list" ? { noList: true } : {}),
      };
    }
    case "key-rejected":
      return {
        at: "key",
        text: context.keyed ? m.accountsCustomApiKeyRefused() : m.accountsCustomApiKeyNeeded(),
      };
    case "access-refused":
      return {
        at: "key",
        text: m.accountsCustomApiAccessRefused(),
      };
    case "credential":
      if (context.tokenCommand)
        return {
          at: "key",
          text: CUSTOM_TOKEN_FAILURE.message,
        };
      return {
        at: "key",
        text: m.accountsCustomApiKeyFormat(),
      };
    case "header":
      return {
        at: "headers",
        text: m.accountsCustomApiHeaders(),
      };
    case "certificate-policy":
      return {
        at: "certificates",
        text: context.certificate
          ? CERTIFICATE_REFUSAL[context.certificate]()
          : m.accountsCustomApiCertificatePolicy(),
      };
    case "rate-limit":
      return {
        at: "save",
        text: m.accountsCustomApiRateLimit(),
      };
    case "server":
      if (check && context.settingsRefused && context.profile) {
        const profile =
          context.profiles?.find((entry) => entry.id === context.profile)?.label ?? context.profile;
        return {
          at: "row",
          reasoning: true,
          text: context.reason
            ? m.accountsCustomApiProfileRefusedSaid({ profile, reason: context.reason })
            : m.accountsCustomApiProfileRefused({ profile }),
        };
      }
      // A 4xx is the server's answer, not a passing trouble: no retry is offered.
      if (context.status !== undefined && context.status >= 400 && context.status < 500)
        return {
          at: "save",
          text: context.reason
            ? m.accountsCustomApiRefusedSaid({ reason: context.reason })
            : m.accountsCustomApiRefused(),
        };
      return {
        at: "save",
        text: m.accountsCustomApiServer(),
      };
    case "malformed":
    case "oversized":
      if (check)
        return {
          at: "row",
          text:
            category === "malformed"
              ? m.accountsCustomApiMalformed({ model })
              : m.accountsCustomApiOversized({ model }),
        };
      return context.stage === "list"
        ? { at: "models", text: "", noList: true }
        : { at: "save", text: m.accountsCustomApiPrepareFailed() };
    case "incompatible":
      return check
        ? {
            at: "row",
            text: m.accountsCustomApiIncompatible({ model }),
          }
        : { at: "models", text: m.accountsCustomApiModelOnce() };
    case "limits":
    case "context-limit":
      return {
        at: "row",
        text: m.accountsCustomApiLimits(),
      };
    case "cancelled":
    case "closed":
      return { at: "save", text: m.accountsCustomApiCancelled() };
  }
}
