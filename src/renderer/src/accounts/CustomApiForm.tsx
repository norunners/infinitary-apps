import { type AccountBudget, type BudgetPeriod, budgetCounts, SPEND_PERIODS } from "@shared/budget";
import {
  CUSTOM_API_MAX_HEADERS,
  type CustomApiAddress,
  type CustomApiConnectInput,
  type CustomApiView,
  type CustomCapabilityProfile,
  type CustomListedModel,
  type CustomNetworkMode,
  type CustomStatedReasoning,
  customDefaultCacheRetention,
  customExactProfile,
  customNetworkLabel,
} from "@shared/customApi";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useShellStore } from "../app/store";
import { Button, IconButton, StatusDot, type StatusDotTone } from "../design";
import { useModalKeys } from "../design/core/modalKeys";
import { focusWithRing } from "../design/focus";
import { useFirstMatePlace } from "../devices/useFirstMatePlace";
import {
  CUSTOM_EXCEPTION_WORDS,
  destinationWords,
  type FailureContext,
  type PlacedFailure,
  placeCustomApiFailure,
} from "./customApiFailures";
import "./customApi.css";
import type { CustomFileDefinition, CustomHomeConnection } from "@shared/customApiFile";
import { HERE } from "@shared/deviceNames";
import { formatList, formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { BUDGET_PERIOD_WORDS, typedBudgetUsd } from "../settings/BudgetSheet";
import { FirstmateChoice } from "./CustomApiFirstmate";
import { CustomCacheField } from "./CustomCacheField";
import {
  type CertificateChoice,
  CustomCertificatesField,
  noCertificates,
} from "./CustomCertificatesField";
import { CustomCheckedOnHome } from "./CustomCheckedOnHome";
import { CustomListedModels } from "./CustomModelPicker";
import { CustomModelPrice, type PriceText, priceText, typedCost } from "./CustomModelPrice";
import { CustomProfileSizes, CustomSizeFields } from "./CustomModelSizes";
import {
  CustomReaderApproval,
  CustomReaderField,
  useFocusReaderOnArrival,
} from "./CustomReaderField";
import {
  CustomListedLevels,
  CustomReasoningDetail,
  CustomReasoningHint,
  CustomReasoningPicker,
  CustomReasoningRefused,
  canFindCustomReasoning,
} from "./CustomReasoningStatus";
import { type CustomApiClient, hereClient } from "./customApiClient";
import {
  checkedFromSource,
  fileModelFacts,
  homeAnchorId,
  homeCheckedFirst,
  homeChecks,
} from "./customDefinedLines";
import { checkForSave } from "./customSaveChecks";
import { asPrepared, RemoveFailing, useSavePlan } from "./customSavePlan";
import { FormInput } from "./FormInput";

type RowState = "run" | "ok" | "bad";
const emptyModel = (): FormModel => ({ id: "", context: 0, output: 0, uiId: crypto.randomUUID() });
export type FormModel = {
  id: string;
  context: number;
  output: number;
  uiId: string;
  state?: RowState;
  /**
   * A check that still stands saw it reason with no reasoning setting sent.
   * Dropped once the line or the connection's checked settings change.
   */
  reasonsOnItsOwn?: boolean;
  /** Its check that counts is the first mate's computer's; shown only while the line is Checked. */
  checkedOnHome?: boolean;
  reasoningProfile?: string;
  reasoningChoice?: "find" | "own";
  statedReasoning?: CustomStatedReasoning;
  /** A person chose this line's profile, or it was saved: an exact ID match never replaces it. */
  profileChosen?: boolean;
  cacheRetention?: "none" | "short" | "long";
  name?: string;
  prices?: PriceText;
};
/** A line nobody chose a profile for takes its exact catalog match, or none. */
function withExactProfile(
  row: FormModel,
  protocol: CustomApiView["protocol"],
  profiles: readonly CustomCapabilityProfile[],
): FormModel {
  if (row.profileChosen) return row;
  const pick = customExactProfile(profiles, protocol, row.id);
  if (pick === row.reasoningProfile) return row;
  return { ...row, reasoningProfile: pick, cacheRetention: customDefaultCacheRetention(protocol) };
}
/** `saved`: a secret value the owner already holds; left empty, it is kept at the same address. */
const emptyHeader = () => ({
  name: "",
  value: "",
  secret: true,
  saved: false,
  uiId: crypto.randomUUID(),
});
type FormHeader = ReturnType<typeof emptyHeader>;
type Field =
  | "name"
  | "address"
  | "http"
  | "key"
  | "reader"
  | "headers"
  | "certificates"
  | "models"
  | "budget"
  | "save";
type Errors = Partial<Record<Field, string>>;
type RowError = { text: string; at: "id" | "sizes" | "model" | "price" | "reasoning" };
/** An approval holds for the address it was given for, and returns with that address. */
type Approvals = { http?: string; storage?: string; certificates?: string; exception?: string };

const sizesUnknown = () => placeCustomApiFailure("limits", { address: "", stage: "check" }).text;
const ROW_DOT: Record<RowState | "none", { tone: StatusDotTone; readonly label: string }> = {
  none: {
    tone: "ring",
    get label() {
      return m.accountsCustomApiRowNotChecked();
    },
  },
  run: {
    tone: "busy",
    get label() {
      return m.accountsCustomApiRowChecking();
    },
  },
  ok: {
    tone: "ok",
    get label() {
      return m.accountsCustomApiRowChecked();
    },
  },
  bad: {
    tone: "danger",
    get label() {
      return m.accountsCustomApiRowFailed();
    },
  },
};
/** The address as typed, the key an approval is remembered under. */
const addressKey = (value: string) => value.trim().replace(/\/+$/, "");
/** The host an address names, as the exception's words call it. */
const hostOf = (value: string) => {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
};
/** Marks where a part drawn in its own type sits in a sentence, so the sentence stays one message. */
const PART_MARK = "\u0000";
const aroundPart = (text: string): [string, string] => {
  const [before = "", after = ""] = text.split(PART_MARK);
  return [before, after];
};

/**
 * Add and Edit, in one dialog at every entry point. Save reads the address's
 * network, reaches the server, fills blank sizes from its model list, tests
 * each model whose check no longer counts and saves. A failure stays on the
 * form beside the field at fault. No key or header enters the shell store.
 */
export function CustomApiForm({
  original,
  readerDraft,
  fromFile,
  fromHome,
  firstSetup = false,
  onClose,
  onSaved,
  client,
  place,
  openPrice,
  budget,
}: {
  original?: CustomApiView;
  /** A command to review in place of the saved allowance reader; nothing saves it until Save and approval. */
  readerDraft?: string;
  /**
   * A connection the connection file defines, approved here: the file sets its
   * name, address, protocol, visible headers and models, so those stay locked,
   * and each computer types only its own key, secret header values and any
   * size the file leaves out.
   */
  fromFile?: { name: string; definition: CustomFileDefinition };
  /**
   * One of the first mate's computer's own connections, used on the computer
   * `place` names: its account id there and what it says now, locked as a
   * file's are, while that computer types its own key and secret values.
   */
  fromHome?: { name: string; definition: CustomHomeConnection };
  /** First setup asks which model Firstmate answers with once the connection is saved. */
  firstSetup?: boolean;
  onClose: () => void;
  onSaved?: () => void;
  /** Absent, the form talks to this Mac. A computer's client keeps the key there. */
  client?: CustomApiClient;
  /**
   * The computer the form is for. Absent, this Mac. `who` names it in the
   * form's words; `on` is the title's place ("on Mac mini", "as Builder").
   */
  place?: { who: string; on: string };
  /** A saved model's ID whose Name and price opens, in view and focused, when the form does (a row's Add prices). */
  openPrice?: string;
  /**
   * The connection's spending budget (docs/custom-api.md, "A spending
   * budget"), offered on the first mate's computer's own saved connections:
   * saved once the connection is, and asked for no more while a reader is set.
   */
  budget?: {
    current: AccountBudget | undefined;
    save: (budget: AccountBudget | null) => Promise<unknown>;
  };
}) {
  const api = client ?? hereClient;
  const apiRef = useRef(api);
  apiRef.current = api;
  // The first mate keeps its connections where it lives.
  const home = useFirstMatePlace();
  const who = place?.who ?? home.this;
  const [profiles, setProfiles] = useState<CustomCapabilityProfile[]>([]);
  const [profileFailure, setProfileFailure] = useState(false);
  const id = useId();
  const defined = (fromFile ?? fromHome)?.definition;
  const locked = Boolean(defined);
  const [label, setLabel] = useState(defined?.label ?? original?.label ?? "");
  const [baseUrl, setBase] = useState(defined?.baseUrl ?? original?.baseUrl ?? "");
  const [protocol, setProtocol] = useState<CustomApiView["protocol"]>(
    defined?.protocol ?? original?.protocol ?? "openai-completions",
  );
  // The first ask starts the live catalogs' download; a protocol change asks
  // again, so models that landed meanwhile are listed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a protocol change is the cue to ask again.
  useEffect(() => {
    let active = true;
    void api
      .profiles()
      .then((rows) => {
        if (active) setProfiles(rows);
      })
      .catch(() => {
        if (active) setProfileFailure(true);
      });
    return () => {
      active = false;
    };
  }, [api, protocol]);
  const [key, setKey] = useState("");
  const [keyRemoved, setKeyRemoved] = useState(false);
  const [auth, setAuth] = useState(original?.tokenCommand ? "command" : "key");
  const [command, setCommand] = useState(original?.tokenCommand?.command ?? "");
  const [refreshSeconds, setRefreshSeconds] = useState(
    original?.tokenCommand?.refreshSeconds ?? 300,
  );
  const [reader, setReader] = useState(
    original?.tokenCommand && readerDraft !== undefined
      ? readerDraft
      : (original?.allowanceReader ?? ""),
  );
  useFocusReaderOnArrival(id, Boolean(original?.tokenCommand && readerDraft !== undefined));
  const [budgetAmount, setBudgetAmount] = useState(
    budget?.current ? String(budget.current.usd) : "",
  );
  const [budgetEvery, setBudgetEvery] = useState<BudgetPeriod>(budget?.current?.period ?? "month");
  const [headers, setHeaders] = useState<FormHeader[]>(
    (defined?.headers ?? original?.headers)?.map((header) => ({
      ...emptyHeader(),
      name: header.name,
      value: header.value ?? "",
      secret: header.secret,
      // A secret this computer already keeps for the same header stays kept.
      saved:
        header.secret &&
        (!defined ||
          Boolean(
            original?.headers.some(
              (kept) => kept.secret && kept.name.toLowerCase() === header.name.toLowerCase(),
            ),
          )),
    })) ?? [],
  );
  const [headersOpen, setHeadersOpen] = useState(Boolean((defined ?? original)?.headers.length));
  // After Add or Remove, the keyboard lands on that row's name, a neighbor's, or the section.
  const focusHeaderRow = useRef<number | undefined>(undefined);
  const headersSummary = useRef<HTMLElement>(null);
  useEffect(() => {
    const at = focusHeaderRow.current;
    if (at === undefined) return;
    focusHeaderRow.current = undefined;
    const row = Math.min(at, headers.length - 1);
    const target =
      (row >= 0 ? document.getElementById(`${id}-header-name-${row}`) : null) ??
      headersSummary.current;
    if (target) focusWithRing(target);
  }, [headers, id]);
  const [models, setModels] = useState<FormModel[]>(
    defined?.models.map((line) => ({
      reasoningProfile: line.reasoningProfile,
      statedReasoning: line.statedReasoning,
      name: line.name,
      prices: priceText(line.cost),
      profileChosen: true,
      cacheRetention: line.cacheRetention,
      id: line.id,
      context: line.context,
      output: line.output,
      uiId: crypto.randomUUID(),
      // Status and tag together, from the check the home still holds for this line.
      ...checkedFromSource(original, line),
    })) ??
      original?.models.map(
        ({
          id,
          context,
          output,
          checked,
          reasonsOnItsOwn,
          checkedOnHome,
          reasoningProfile,
          reasoningChoice,
          statedReasoning,
          cacheRetention,
          name,
          cost,
        }) => ({
          reasoningProfile,
          reasoningChoice,
          statedReasoning,
          name,
          prices: priceText(cost),
          profileChosen: true,
          cacheRetention,
          id,
          context,
          output,
          uiId: crypto.randomUUID(),
          ...(checked ? { state: "ok" as const, reasonsOnItsOwn, checkedOnHome } : {}),
        }),
      ) ??
      [],
  );
  // Profiles arrive after the form opens: lines typed meanwhile take their match then.
  useEffect(() => {
    setModels((rows) => {
      const next = rows.map((row) => withExactProfile(row, protocol, profiles));
      return next.some((row, index) => row !== rows[index]) ? next : rows;
    });
  }, [profiles, protocol]);
  // After Add by hand or a remove, the keyboard lands on that row's ID, or Add by hand.
  const focusModelRow = useRef<number | undefined>(undefined);
  const addByHand = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const at = focusModelRow.current;
    if (at === undefined) return;
    focusModelRow.current = undefined;
    const row = Math.min(at, models.length - 1);
    const target =
      (row >= 0 ? document.getElementById(`${id}-model-${row}`) : null) ?? addByHand.current;
    if (target) focusWithRing(target);
  }, [models.length, id]);
  const [listed, setListed] = useState<CustomListedModel[]>();
  const [noList, setNoList] = useState(false);
  const addedIds = new Set(models.map((model) => model.id.trim()));
  const [line, setLine] = useState<CustomApiAddress>(
    original ? { destination: original.baseUrl, network: original.mode } : {},
  );
  const [approvals, setApprovals] = useState<Approvals>({
    ...(original?.baseUrl.startsWith("http:") ? { http: original.baseUrl } : {}),
    ...(original?.allowStorageDefault ? { storage: original.baseUrl } : {}),
    ...(original?.certificates.length ? { certificates: original.baseUrl } : {}),
    ...(original?.addressException ? { exception: original.baseUrl } : {}),
  });
  const [certs, setCerts] = useState<CertificateChoice>(() =>
    noCertificates(Boolean(original?.certificates.length), original?.certificates),
  );
  const [certificateAsked, setCertificateAsked] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [fix, setFix] = useState<string>();
  const [rowErrors, setRowErrors] = useState<Record<string, RowError>>({});
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState<"" | "fetch" | "save">("");
  const [progress, setProgress] = useState("");
  const [pausedDraft, setPausedDraft] = useState<string>();
  const [savedView, setSavedView] = useState<CustomApiView>();
  const draftId = useRef<string | undefined>(undefined);
  // Cancelled or gone: a draft that answers after that is let go, never saved.
  const closed = useRef(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const savePlan = useSavePlan(label, models, busy);

  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      if (draftId.current) void apiRef.current.cancel(draftId.current);
    };
  }, []);
  // The live line under the address: where Save sends, and the network its name points to.
  useEffect(() => {
    const typed = baseUrl.trim();
    if (!typed) {
      setLine({});
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      void apiRef.current
        .address(typed)
        .then((next) => {
          if (alive) setLine(next);
        })
        .catch(() => {});
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [baseUrl]);

  const typedKey = addressKey(baseUrl);
  const sameAddress = Boolean(original && typedKey === original.baseUrl);
  // A saved connection keeps the network it was saved with.
  const network: CustomNetworkMode | undefined =
    sameAddress && original ? original.mode : line.network;
  const http = /^http:\/\//i.test(baseUrl.trim());
  const approved = (what: keyof Approvals) => approvals[what] === typedKey;
  const httpRemembered = http && sameAddress;
  const keySaved = Boolean(original?.keyPresent) && sameAddress && !keyRemoved;
  const keyed = auth === "command" || Boolean(key) || keySaved;
  const namedHeaders = headers.filter((header) => header.name.trim());
  const sameAddressEdit = Boolean(original) && sameAddress;
  const showCertificates =
    network === "private" && !http && (certificateAsked || Boolean(certs.pem) || certs.keep);

  // Any change to the form makes the last attempt's draft stale.
  const edited = (...fields: Field[]) => {
    setPausedDraft(undefined);
    setSummary("");
    // The name and the allowance reader are no part of a check. A line's own edit
    // drops that line's tag and Checked status (changeModel); any other field was
    // sent with every check, so every line's go.
    if (
      !fields.length ||
      fields.some(
        (field) =>
          field !== "name" && field !== "models" && field !== "reader" && field !== "budget",
      )
    )
      setModels((rows) =>
        rows.some((row) => row.reasonsOnItsOwn || row.state === "ok")
          ? rows.map((row) =>
              row.state === "ok" || row.reasonsOnItsOwn
                ? { ...row, state: undefined, reasonsOnItsOwn: undefined }
                : row,
            )
          : rows,
      );
    if (fields.length)
      setErrors((current) => {
        const next = { ...current };
        for (const field of fields) delete next[field];
        delete next.save;
        return next;
      });
  };
  const approve = (what: keyof Approvals, on: boolean) => {
    edited(
      what === "http"
        ? "http"
        : what === "certificates"
          ? "certificates"
          : what === "exception"
            ? "address"
            : "save",
    );
    setApprovals((current) => ({ ...current, [what]: on ? typedKey : undefined }));
  };
  const changeHeader = (uiId: string, change: Partial<FormHeader>) => {
    edited("headers");
    setHeaders((current) =>
      current.map((header) => (header.uiId === uiId ? { ...header, ...change } : header)),
    );
  };
  const changeModel = (uiId: string, change: Partial<FormModel>) => {
    edited("models");
    setRowErrors(({ [uiId]: _, ...rest }) => rest);
    setModels((current) =>
      current.map((model) =>
        model.uiId === uiId
          ? withExactProfile(
              {
                ...model,
                ...(change.id !== undefined && change.id.trim() !== model.id.trim()
                  ? { statedReasoning: undefined }
                  : {}),
                ...change,
                state: undefined,
                reasonsOnItsOwn: undefined,
              },
              protocol,
              profiles,
            )
          : model,
      ),
    );
  };
  /** A name or price is no part of the model's check, so the line keeps its state. */
  const describeModel = (uiId: string, change: Pick<FormModel, "name" | "prices">) => {
    edited("models");
    setRowErrors(({ [uiId]: _, ...rest }) => rest);
    setModels((current) =>
      current.map((model) => (model.uiId === uiId ? { ...model, ...change } : model)),
    );
  };
  /** Each listed model as a new line, with the sizes the server states. */
  const addListed = (entries: CustomListedModel[]) => {
    edited("models");
    setModels((current) => [
      ...current,
      ...entries.map((entry) =>
        withExactProfile(
          {
            ...emptyModel(),
            id: entry.id,
            context: entry.context ?? 0,
            output: entry.output ?? 0,
          },
          protocol,
          profiles,
        ),
      ),
    ]);
  };
  const removeListed = (modelId: string) => {
    edited("models");
    const gone = models.filter((model) => model.id.trim() === modelId).map((row) => row.uiId);
    setRowErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([uiId]) => !gone.includes(uiId))),
    );
    setModels((current) => current.filter((model) => !gone.includes(model.uiId)));
  };
  const cancel = () => {
    closed.current = true;
    setKey("");
    if (draftId.current) void api.cancel(draftId.current);
    draftId.current = undefined;
    onClose();
  };

  const connectInput = (rows: FormModel[], destination: string): CustomApiConnectInput => {
    const certificatesKept = certs.keep && sameAddress;
    return {
      // The connection's name when none was typed, kept in the language it was saved in.
      label: label.trim() || m.accountsConnectCustomApi(),
      baseUrl: baseUrl.trim(),
      protocol,
      key: auth === "command" ? "" : key,
      noKey: auth !== "command" && !key && !keySaved,
      ...(auth === "command" ? { tokenCommand: { command, refreshSeconds } } : {}),
      ...(auth === "command" && reader.trim() ? { allowanceReader: reader.trim() } : {}),
      headers: headers
        .filter((header) => header.name.trim() || header.value)
        .map(({ name, value, secret }) => ({ name: name.trim(), value, secret })),
      // Save, with this address shown above it, is the approval to send to it.
      approvedDestination: destination,
      unencryptedLocalApproved: approved("http") || httpRemembered,
      // The person's exception for this address's DNS answers, bound to the address shown.
      ...(approved("exception") ? { addressException: destination } : {}),
      ...(certs.pem || certificatesKept
        ? {
            certificates: {
              pem: certs.pem,
              fingerprints: approved("certificates")
                ? certs.certificates.map((certificate) => certificate.fingerprint)
                : [],
            },
          }
        : {}),
      useExistingCertificates: certificatesKept,
      allowStorageDefault: protocol === "openai-responses" && approved("storage"),
      storageApproved: protocol === "openai-responses" && approved("storage"),
      models: rows
        .filter((model) => model.id.trim())
        .map(
          ({
            id,
            context,
            output,
            reasoningProfile,
            reasoningChoice,
            statedReasoning,
            cacheRetention,
            name,
            prices,
          }) => {
            const cost = typedCost(prices);
            return {
              id: id.trim(),
              context,
              output,
              reasoningProfile,
              reasoningChoice:
                !defined && !reasoningProfile
                  ? (reasoningChoice ??
                    (canFindCustomReasoning({ id, statedReasoning }, profiles, protocol)
                      ? "find"
                      : undefined))
                  : undefined,
              ...(statedReasoning ? { statedReasoning } : {}),
              cacheRetention,
              ...(name?.trim() ? { name: name.trim() } : {}),
              ...(cost && cost !== "invalid" ? { cost } : {}),
              ...fileModelFacts(defined, id.trim()),
            };
          },
        ),
      ...(defined?.compaction ? { compaction: defined.compaction } : {}),
      ...(fromFile ? { file: fromFile.name } : {}),
      ...(fromHome
        ? {
            home: fromHome.name,
            // Use, or Approve again of one the home's change holds; an Edit there checks every model.
            ...(!original || (original.home && original.home.state !== "current")
              ? { homeChecks: homeChecks(fromHome.definition) }
              : {}),
          }
        : {}),
      ...(draftId.current ? { sourceDraftId: draftId.current } : {}),
      ...(original?.accountId ? { replaceAccountId: original.accountId } : {}),
    };
  };
  /** The line as of now, so the address Save approves is the one it shows. */
  const readLine = async (): Promise<CustomApiAddress> => {
    const next = await api.address(baseUrl.trim());
    setLine(next);
    return next;
  };
  const show = (placed: PlacedFailure, into: Errors) => {
    if (placed.at === "row" || !placed.text) return;
    into[placed.at] = placed.text;
    if (placed.fix) setFix(placed.fix);
    if (placed.askCertificate) setCertificateAsked(true);
  };
  /** What DNS answered for a refused name, for the sentence that says so. */
  const answered = (read: CustomApiAddress): Partial<FailureContext> => ({
    who,
    ...(read.answers ? { answers: read.answers } : {}),
    ...(read.exceptionOffered ? { exceptionOffered: true } : {}),
  });
  const addressFailure = (read: CustomApiAddress, into: Errors) =>
    show(
      placeCustomApiFailure(read.failure ?? "address", {
        address: baseUrl,
        stage: "address",
        ...answered(read),
        ...(read.suggestion ? { suggestion: read.suggestion } : {}),
      }),
      into,
    );
  /** Blank sizes take the server's, as the draft now holds them; a typed number stands. */
  const filled = (rows: FormModel[], view: CustomApiView) =>
    rows.map((row) => {
      const found = view.models.find((model) => model.id === row.id.trim());
      return found && (!row.context || !row.output)
        ? { ...row, context: row.context || found.context, output: row.output || found.output }
        : row;
    });
  const startAttempt = () => {
    setErrors({});
    setRowErrors({});
    setSummary("");
    setFix(undefined);
    setPausedDraft(undefined);
  };
  /** Holds the draft the server's reach prepared; false, and lets it go, once the form was cancelled. */
  const keep = (view?: CustomApiView): boolean => {
    if (closed.current) {
      if (view?.draftId) void apiRef.current.cancel(view.draftId);
      return false;
    }
    if (view?.draftId) draftId.current = view.draftId;
    return true;
  };

  const validCommand = () => {
    if (
      auth !== "command" ||
      (command.trim() && Number.isSafeInteger(refreshSeconds) && refreshSeconds > 0)
    )
      return true;
    setErrors({ key: m.accountsCustomApiCommandNeeded() });
    return false;
  };

  const fetchModels = () =>
    void (async () => {
      startAttempt();
      if (!validCommand()) return;
      setNoList(false);
      const found: Errors = {};
      if (!baseUrl.trim()) {
        setErrors({ address: m.accountsCustomApiAddressNeeded() });
        return;
      }
      setBusy("fetch");
      try {
        const read = await readLine();
        if (!read.destination) {
          addressFailure(read, found);
          return;
        }
        if (http && !approved("http") && !httpRemembered) {
          found.http = m.accountsCustomApiHttpFirst();
          return;
        }
        const result = await api.connect(connectInput(models, read.destination));
        if (!keep(result.view)) return;
        if (result.view) savePlan.prepared();
        if (result.failure) {
          const placed = placeCustomApiFailure(result.failure.category, {
            address: read.destination,
            stage: result.failure.stage,
            keyed,
            tokenCommand: auth === "command",
            ...answered(read),
            ...(result.view?.mode || network ? { network: result.view?.mode ?? network } : {}),
            ...(result.failure.suggestion ? { suggestion: result.failure.suggestion } : {}),
          });
          // Without a list, Fetch says so, or offers the address's /v1 when it lacks one.
          if (placed.noList && !placed.fix) setNoList(true);
          else show(placed, found);
          return;
        }
        setListed(result.listed ?? []);
        if (result.view) {
          const view = result.view;
          setModels((current) => filled(current, view));
        }
      } catch (caught) {
        found.save = caught instanceof Error ? caught.message : m.accountsCustomApiFetchFailed();
      } finally {
        setErrors(found);
        setBusy("");
      }
    })();

  const finish = (view: CustomApiView) => {
    draftId.current = undefined;
    setKey("");
    void useShellStore.getState().loadFirstRun();
    onSaved?.();
    if (firstSetup && view.enabled && view.models.some((model) => model.checked))
      setSavedView(view);
    else onClose();
  };

  const save = () =>
    void (async () => {
      startAttempt();
      if (!validCommand()) return;
      const found: Errors = {};
      const rows: Record<string, RowError> = {};
      let failedDraft: string | undefined;
      const stop = () => {
        setErrors(found);
        setRowErrors(rows);
        // The words beside Save mark no field, so they alone never ask for one to be fixed.
        const fields = Object.keys(found).filter((field) => field !== "save");
        setSummary(
          fields.length
            ? m.accountsCustomApiNotSavedField()
            : Object.keys(rows).length
              ? m.accountsCustomApiNotSavedRow()
              : m.accountsCustomApiNotSaved(),
        );
        setPausedDraft(failedDraft);
      };
      if (!label.trim()) found.name = m.accountsCustomApiNameNeeded();
      if (!baseUrl.trim()) found.address = m.accountsCustomApiAddressNeeded();
      if (!models.length) found.models = m.accountsCustomApiModelsNeeded();
      const seen = new Set<string>();
      for (const model of models) {
        const modelId = model.id.trim();
        if (!modelId) rows[model.uiId] = { text: m.accountsCustomApiModelIdNeeded(), at: "id" };
        else if (seen.has(modelId))
          rows[model.uiId] = { text: m.accountsCustomApiModelTwice(), at: "id" };
        else if (model.context && model.output && model.output >= model.context)
          rows[model.uiId] = {
            text: m.accountsCustomApiOutputTooLarge(),
            at: "sizes",
          };
        else if (typedCost(model.prices) === "invalid")
          rows[model.uiId] = { text: m.accountsCustomApiPriceInvalid(), at: "price" };
        seen.add(modelId);
      }
      // A reader, when set, wins over a budget, so a budget is asked for only without one.
      const budgetAsked = budget && !(auth === "command" && reader.trim());
      const wantedUsd = budgetAmount.trim() ? typedBudgetUsd(budgetAmount) : null;
      if (budgetAsked && wantedUsd === undefined) found.budget = m.settingsBudgetAmountWrong();
      if (Object.keys(found).length || Object.keys(rows).length) return stop();
      const wantedBudget: AccountBudget | null =
        budgetAsked && wantedUsd ? { usd: wantedUsd, period: budgetEvery } : null;
      const budgetChanged =
        budgetAsked &&
        (wantedBudget?.usd !== budget.current?.usd ||
          wantedBudget?.period !== budget.current?.period);
      setBusy("save");
      setProgress(m.accountsCustomApiReaching());
      try {
        const read = await readLine();
        if (!read.destination) {
          addressFailure(read, found);
          return stop();
        }
        if (http && !approved("http") && !httpRemembered) {
          found.http = m.accountsCustomApiHttpToSave();
          return stop();
        }
        const result = await api.connect(connectInput(models, read.destination));
        if (!keep(result.view)) return;
        if (result.view) savePlan.prepared();
        failedDraft = result.view?.draftId;
        if (result.listed) setListed(result.listed);
        const context: Omit<FailureContext, "stage"> = {
          address: read.destination,
          keyed,
          tokenCommand: auth === "command",
          ...answered(read),
          listed: Boolean(result.listed),
          ...(result.view?.mode || network ? { network: result.view?.mode ?? network } : {}),
          profiles,
        };
        // A server with no model list still saves: its models' checks tell.
        let noListHint: PlacedFailure | undefined;
        if (result.failure) {
          const placed = placeCustomApiFailure(result.failure.category, {
            ...context,
            stage: result.failure.stage,
            ...(result.failure.suggestion ? { suggestion: result.failure.suggestion } : {}),
          });
          if (placed.noList && result.view) noListHint = placed;
          else {
            show(placed, found);
            if (!Object.keys(found).length)
              found.save = placed.text || m.accountsCustomApiNotReached();
            return stop();
          }
        }
        const view = result.view;
        if (!view?.draftId) {
          found.save = m.accountsCustomApiPrepareFailed();
          return stop();
        }
        // A budget counts only priced replies, so it asks for a price or Free on every model before anything saves.
        if (wantedBudget && budgetChanged) {
          const counts = budgetCounts(view.models);
          if (counts === "unpriced")
            found.budget = m.settingsBudgetNeedsPrices({
              models: view.models
                .filter((model) => model.unpriced)
                .map((model) => model.name ?? model.id)
                .join(", "),
            });
          else if (counts === "free") found.budget = m.settingsBudgetAllFree();
          if (found.budget) return stop();
        }
        let current = asPrepared(filled(models, view), view);
        const mark = (uiId: string, state: RowState, checked?: CustomApiView["models"][number]) => {
          current = current.map((row) =>
            row.uiId === uiId
              ? {
                  ...row,
                  state,
                  reasonsOnItsOwn: checked?.reasonsOnItsOwn,
                  checkedOnHome: checked?.checkedOnHome,
                  ...(checked
                    ? {
                        statedReasoning: checked.statedReasoning,
                        reasoningChoice: checked.reasoningChoice,
                      }
                    : {}),
                }
              : row,
          );
          setModels(current);
        };
        setModels(current);
        const testable = homeCheckedFirst(current, fromHome?.definition);
        let tested = false;
        const toCheck: typeof testable = [];
        for (const row of testable) {
          if (!row.context || !row.output) {
            rows[row.uiId] = { text: sizesUnknown(), at: "sizes" };
            mark(row.uiId, "bad");
            continue;
          }
          tested = true;
          // A check that still counts, such as one on a line this edit left alone, is not sent again.
          const saved = view.models.find((model) => model.id === row.id.trim());
          if (saved?.checked) mark(row.uiId, "ok", saved);
          else toCheck.push(row);
        }
        const counted = (done: number) =>
          setProgress(
            m.accountsCustomApiCheckingCount({
              done: formatNumber(done),
              total: formatNumber(toCheck.length),
            }),
          );
        if (toCheck.length) counted(0);
        let stopped = false;
        await checkForSave(
          toCheck,
          view,
          api.check,
          context,
          {
            running: (row) => mark(row.uiId, "run"),
            passed: (row, after) => mark(row.uiId, "ok", after),
            failed: (row, category, placed) => {
              mark(row.uiId, "bad");
              if (placed.at === "row")
                rows[row.uiId] = {
                  text: placed.text,
                  at: placed.reasoning ? "reasoning" : category === "limits" ? "sizes" : "model",
                };
              // Checks still in flight when one stops may fail the same way; the first says why.
              else if (!stopped) {
                stopped = true;
                show(placed, found);
              }
            },
            counted,
          },
          toCheck[0] !== undefined && toCheck[0].id.trim() === homeAnchorId(fromHome?.definition),
        );
        // A check stopped before its last try leaves its line as it was before Save.
        current = current.map(({ state, ...row }) => (state === "run" ? row : { ...row, state }));
        setModels(current);
        // Nothing could be tested, and the list did not answer at this path either.
        if (!tested && noListHint) show(noListHint, found);
        if (Object.keys(found).length || Object.keys(rows).length) return stop();
        if (closed.current) return;
        setProgress(m.accountsCustomApiSaving());
        const saved = await api.save(view.draftId, false);
        if (budget && budgetChanged) {
          try {
            await budget.save(wantedBudget);
          } catch (caught) {
            found.budget = caught instanceof Error ? caught.message : m.settingsSaveFailed();
            return stop();
          }
        }
        finish(saved);
      } catch (caught) {
        found.save = caught instanceof Error ? caught.message : m.accountsCustomApiSaveFailed();
        stop();
      } finally {
        setBusy("");
        setProgress("");
      }
    })();

  const savePaused = () =>
    void (async () => {
      if (!pausedDraft) return;
      setBusy("save");
      try {
        finish(await api.save(pausedDraft, true));
      } catch (caught) {
        setErrors({
          save: caught instanceof Error ? caught.message : m.accountsCustomApiSaveFailed(),
        });
      } finally {
        setBusy("");
      }
    })();

  if (savedView) return <FirstmateChoice view={savedView} onDone={onClose} />;

  const fieldError = (field: Field, extra?: ReactNode) =>
    errors[field] ? (
      <p role="alert" className="fm-custom-field-error" data-custom-error={field}>
        {errors[field]}
        {extra}
      </p>
    ) : null;
  const sent = [
    ...(keyed
      ? [auth === "command" ? m.accountsCustomApiSentToken() : m.accountsCustomApiSentKey()]
      : []),
    ...(namedHeaders.length
      ? [
          m.accountsCustomApiSentHeaders({
            names: namedHeaders.map((header) => header.name.trim()).join(", "),
          }),
        ]
      : []),
    m.accountsCustomApiSentTest(),
  ];
  const failing = models.filter((model) => model.state === "bad");
  // Offered whenever no field is marked: a failure a field owns, such as the key, is not fixed
  // by removing a line.
  const lineFailure = Object.keys(errors).every((field) => field === "save");
  const removeFailing = () => {
    const kept = (uiId: string) => !failing.some((model) => model.uiId === uiId);
    edited("models");
    setRowErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([at]) => kept(at))),
    );
    setModels((current) => current.filter((model) => kept(model.uiId)));
    if (saveButton.current) focusWithRing(saveButton.current);
  };
  const footHint = progress || m.accountsCustomApiFootHint({ sent: formatList(sent) });
  const [sendsBefore, sendsAfter] = aroundPart(
    m.accountsCustomApiSendsTo({ destination: PART_MARK }),
  );

  return (
    <section className="fm-custom-api fm-custom-form" data-custom-api-form>
      <h3>
        {fromHome
          ? m.accountsCustomApiUseTitle({ name: label, on: place?.on ?? "" })
          : fromFile
            ? m.accountsCustomApiApproveTitle({ name: label })
            : original
              ? m.accountsCustomApiEditTitle({ name: original.label })
              : place
                ? m.accountsCustomApiAddTitleOn({ on: place.on })
                : m.accountsCustomApiAddTitle()}
      </h3>
      <p className="fm-custom-hint">{m.accountsCustomApiTrustHint({ who })}</p>
      {locked && (
        <p className="fm-custom-hint" data-custom-from-file>
          {fromHome
            ? m.accountsCustomApiHomeSets({ home: home.this, who })
            : m.accountsCustomApiFileSets({ who })}
        </p>
      )}
      {/* Held still while Save runs, so what is checked is what is saved. */}
      <fieldset className="fm-custom-body" disabled={busy === "save"}>
        <div className="fm-custom-field">
          <label htmlFor={`${id}-label`}>{m.accountsCustomApiNameLabel()}</label>
          <FormInput
            id={`${id}-label`}
            value={label}
            readOnly={locked}
            invalid={Boolean(errors.name)}
            onChange={(event) => {
              edited("name");
              setLabel(event.target.value);
            }}
          />
          {fieldError("name")}
        </div>
        <div className="fm-custom-field">
          <label htmlFor={`${id}-address`}>{m.accountsCustomApiAddressLabel()}</label>
          <FormInput
            id={`${id}-address`}
            mono
            spellCheck={false}
            autoComplete="off"
            value={baseUrl}
            readOnly={locked}
            invalid={Boolean(errors.address)}
            // i18n-exempt: a sample address
            placeholder="https://api.example.com/v1"
            onChange={(event) => {
              edited("address", "http");
              setFix(undefined);
              setBase(event.target.value);
            }}
          />
          {errors.address
            ? fieldError(
                "address",
                fix ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    style={{ marginInlineStart: "var(--space-2)" }}
                    onClick={() => {
                      edited("address");
                      // The app's own correction for the same server keeps what was approved for it.
                      const next = addressKey(fix);
                      setApprovals((current) =>
                        Object.fromEntries(
                          Object.entries(current).map(([what, at]) => [
                            what,
                            at === typedKey ? next : at,
                          ]),
                        ),
                      );
                      setBase(fix);
                      setFix(undefined);
                    }}
                  >
                    {m.accountsCustomApiUseFix({ address: fix })}
                  </Button>
                ) : null,
              )
            : baseUrl.trim() && (
                // The line's place is held blank while its answer is on its way:
                // drawn only once the answer came, the line would move the HTTP
                // approval between a press and its release, and the click
                // would miss it.
                <p
                  className="fm-custom-hint"
                  data-custom-sends-to={line.destination ? "" : undefined}
                >
                  {line.destination ? (
                    <>
                      {sendsBefore}
                      <b className="fm-custom-mono">{line.destination}</b>
                      {sendsAfter}

                      {approved("exception")
                        ? ` · ${CUSTOM_EXCEPTION_WORDS.line}`
                        : network
                          ? ` · ${customNetworkLabel(network, who)}`
                          : ""}
                    </>
                  ) : (
                    // A blank run in the address's mono face keeps the held
                    // line exactly as tall as the drawn one, which that face
                    // makes taller than one plain line; a bare minimum height
                    // would leave the approval a pixel to move.
                    <b className="fm-custom-mono" aria-hidden="true">
                      {"\u200b"}
                    </b>
                  )}
                </p>
              )}
          {!errors.address &&
            !approved("exception") &&
            line.failure === "destination" &&
            Boolean(line.answers?.length) && (
              <p className="fm-custom-hint" data-custom-answers>
                {destinationWords(answered(line))}
              </p>
            )}
        </div>
        {((line.failure === "destination" && line.exceptionOffered) || approved("exception")) && (
          <div className="fm-custom-http" data-custom-exception>
            <label className="fm-custom-choice">
              <input
                type="checkbox"
                checked={approved("exception")}
                onChange={(event) => approve("exception", event.target.checked)}
              />
              <span>
                {m.accountsCustomApiException({
                  host: hostOf(line.destination ?? typedKey),
                  who,
                })}
              </span>
            </label>
          </div>
        )}
        {http &&
          (httpRemembered ? (
            <p className="fm-custom-hint">{m.accountsCustomApiHttpApproved()}</p>
          ) : (
            <div className="fm-custom-http" data-invalid={Boolean(errors.http) || undefined}>
              <label className="fm-custom-choice">
                <input
                  type="checkbox"
                  checked={approved("http")}
                  onChange={(event) => approve("http", event.target.checked)}
                />
                <span>
                  {network === "public"
                    ? m.accountsCustomApiHttpPublic({ who })
                    : network === "private"
                      ? m.accountsCustomApiHttpPrivate({ who })
                      : m.accountsCustomApiHttp({ who })}
                </span>
              </label>
              {fieldError("http")}
            </div>
          ))}
        <div className="fm-custom-two">
          <div className="fm-custom-field">
            <label htmlFor={`${id}-auth`}>{m.accountsCustomApiConnectWith()}</label>
            <select
              id={`${id}-auth`}
              value={auth}
              onChange={(event) => {
                edited("key");
                setAuth(event.target.value);
              }}
            >
              <option value="key">{m.accountsCustomApiAuthKey()}</option>
              <option value="command">{m.accountsCustomApiTokenCommand()}</option>
            </select>
            {auth === "command" ? (
              <>
                <label htmlFor={`${id}-command`}>{m.accountsCustomApiTokenCommand()}</label>
                <FormInput
                  id={`${id}-command`}
                  mono
                  value={command}
                  autoComplete="off"
                  invalid={Boolean(errors.key)}
                  onChange={(event) => {
                    edited("key");
                    setCommand(event.target.value);
                  }}
                />
                <label htmlFor={`${id}-refresh`}>{m.accountsCustomApiRefreshAfter()}</label>
                <FormInput
                  id={`${id}-refresh`}
                  type="number"
                  min={1}
                  value={String(refreshSeconds)}
                  onChange={(event) => {
                    edited("key");
                    setRefreshSeconds(Number(event.target.value));
                  }}
                />
                <span className="fm-custom-hint">{m.accountsCustomApiCommandHint({ who })}</span>
                <CustomReaderField
                  id={id}
                  value={reader}
                  onChange={(value) => {
                    edited("reader");
                    setReader(value);
                  }}
                />
              </>
            ) : (
              <>
                <div className="fm-custom-keyrow">
                  <label htmlFor={`${id}-key`}>
                    {m.accountsCustomApiKeyLabel()}{" "}
                    <span className="fm-custom-hint">{m.accountsCustomApiKeyOptional()}</span>
                  </label>
                  {keySaved && (
                    <button
                      type="button"
                      className="fm-custom-link"
                      onClick={() => {
                        edited("key");
                        setKeyRemoved(true);
                      }}
                    >
                      {m.accountsCustomApiRemoveSavedKey()}
                    </button>
                  )}
                </div>
                <FormInput
                  id={`${id}-key`}
                  type="password"
                  autoComplete="off"
                  value={key}
                  invalid={Boolean(errors.key)}
                  placeholder={
                    keySaved ? m.accountsCustomApiSavedKeyKept() : m.accountsCustomApiKeyEmpty()
                  }
                  onChange={(event) => {
                    edited("key");
                    setKey(event.target.value);
                  }}
                />
                {place && (
                  <span className="fm-custom-hint">
                    {m.accountsCustomApiKeyGoesTo({ who, here: HERE.This })}
                  </span>
                )}
              </>
            )}
            {fieldError("key")}
          </div>
          <div className="fm-custom-field">
            <label htmlFor={`${id}-protocol`}>{m.accountsCustomApiProtocol()}</label>
            <select
              id={`${id}-protocol`}
              value={protocol}
              disabled={locked}
              onChange={(event) => {
                edited();
                const next = event.target.value as CustomApiView["protocol"];
                setProtocol(next);
                setModels((rows) =>
                  rows.map((row) =>
                    withExactProfile(
                      {
                        ...row,
                        reasoningProfile: undefined,
                        reasoningChoice: row.reasoningChoice === "own" ? "own" : undefined,
                        statedReasoning: undefined,
                        profileChosen: row.reasoningChoice === "own",
                        cacheRetention: customDefaultCacheRetention(next),
                        state: undefined,
                      },
                      next,
                      profiles,
                    ),
                  ),
                );
              }}
            >
              {/* i18n-exempt: the API protocols' own names */}
              <option value="openai-completions">Chat Completions</option>
              {/* i18n-exempt: the API protocols' own names */}
              <option value="openai-responses">Responses</option>
              {/* i18n-exempt: the API protocols' own names */}
              <option value="anthropic-messages">Anthropic Messages</option>
            </select>
          </div>
        </div>
        <details
          className="fm-custom-headers"
          open={headersOpen}
          onToggle={(event) => setHeadersOpen(event.currentTarget.open)}
        >
          <summary ref={headersSummary}>{m.accountsCustomApiHeadersTitle()}</summary>
          <p className="fm-custom-hint">{m.accountsCustomApiHeadersHint()}</p>
          {headers.map((header, index) => (
            <div className="fm-custom-header" key={header.uiId} data-custom-header={index}>
              <div className="fm-custom-field">
                <label htmlFor={`${id}-header-name-${index}`}>
                  {m.accountsCustomApiHeaderName()}
                </label>
                <FormInput
                  id={`${id}-header-name-${index}`}
                  mono
                  autoComplete="off"
                  spellCheck={false}
                  value={header.name}
                  readOnly={locked}
                  // i18n-exempt: a sample header name
                  placeholder="X-Example-Header"
                  onChange={(event) =>
                    changeHeader(header.uiId, { name: event.target.value, saved: false })
                  }
                />
              </div>
              <div className="fm-custom-field">
                <label htmlFor={`${id}-header-value-${index}`}>
                  {m.accountsCustomApiHeaderValue()}
                </label>
                <FormInput
                  id={`${id}-header-value-${index}`}
                  mono
                  type={header.secret ? "password" : "text"}
                  autoComplete="off"
                  spellCheck={false}
                  value={header.value}
                  readOnly={locked && !header.secret}
                  placeholder={
                    header.saved && sameAddress
                      ? m.accountsCustomApiSavedValueKept()
                      : m.accountsCustomApiEnterValue()
                  }
                  onChange={(event) =>
                    changeHeader(header.uiId, { value: event.target.value, saved: false })
                  }
                />
              </div>
              <div className="fm-custom-header-actions">
                <label className="fm-custom-choice">
                  <input
                    type="checkbox"
                    checked={header.secret}
                    disabled={locked}
                    onChange={(event) =>
                      // A saved secret is never shown, so a visible value is typed afresh.
                      changeHeader(header.uiId, {
                        secret: event.target.checked,
                        ...(header.saved ? { value: "", saved: false } : {}),
                      })
                    }
                  />
                  {m.accountsCustomApiSecret()}
                </label>
                {!locked && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      edited("headers");
                      focusHeaderRow.current = index;
                      setHeaders(headers.filter((entry) => entry.uiId !== header.uiId));
                    }}
                  >
                    {m.accountsCustomApiRemoveHeader()}
                  </Button>
                )}
              </div>
            </div>
          ))}
          {!locked && headers.length < CUSTOM_API_MAX_HEADERS && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                edited("headers");
                focusHeaderRow.current = headers.length;
                setHeaders([...headers, emptyHeader()]);
              }}
            >
              {m.accountsCustomApiAddHeader()}
            </Button>
          )}
          {fieldError("headers")}
        </details>
        {showCertificates && (
          <CustomCertificatesField
            id={id}
            review={api.review}
            destination={line.destination ?? baseUrl.trim()}
            choice={certs}
            onChoice={setCerts}
            approved={approved("certificates")}
            onApprove={(on) => approve("certificates", on)}
            onError={(text) => setErrors((current) => ({ ...current, certificates: text }))}
            onEdited={() => edited("certificates")}
            error={fieldError("certificates")}
          />
        )}
        {protocol === "openai-responses" && (
          <label className="fm-custom-choice" data-custom-storage>
            <input
              type="checkbox"
              checked={approved("storage")}
              onChange={(event) => approve("storage", event.target.checked)}
            />
            <span>{m.accountsCustomApiStorage()}</span>
          </label>
        )}
        {/* Not one disabled fieldset: a size the file leaves out stays open to type here. */}
        <fieldset className="fm-custom-body">
          <div className="fm-custom-models">
            <div className="fm-custom-models-head">
              <span className="fm-custom-models-title">{m.accountsCustomApiModelsTitle()}</span>
              {!locked && (
                <Button
                  variant="secondary"
                  size="sm"
                  pending={busy === "fetch"}
                  pendingLabel={m.accountsCustomApiFetching()}
                  disabled={busy !== ""}
                  onClick={fetchModels}
                >
                  {listed ? m.accountsCustomApiFetchAgain() : m.accountsCustomApiFetch()}
                </Button>
              )}
            </div>
            {noList && (
              <p className="fm-custom-hint" data-custom-no-list>
                {m.accountsCustomApiNoList()}
              </p>
            )}
            {listed && (
              <CustomListedModels
                listed={listed}
                added={addedIds}
                disabled={busy !== "" || locked}
                onAdd={addListed}
                onRemove={removeListed}
              />
            )}
            {models.length ? (
              <div className="fm-custom-rows">
                <div className="fm-custom-cols" aria-hidden="true">
                  <span />
                  <span>{m.accountsCustomApiModelId()}</span>
                  <span>{m.accountsCustomApiContext()}</span>
                  <span>{m.accountsCustomApiOutput()}</span>
                  <span />
                </div>
                {models.map((model, index) => {
                  const dot = ROW_DOT[model.state ?? "none"];
                  const name = model.id.trim() || m.accountsCustomApiThisModelLower();
                  const rowError = rowErrors[model.uiId];
                  const stated = defined?.models.find((entry) => entry.id === model.id.trim());
                  const sizesFailed = rowError?.at === "sizes";
                  return (
                    <div
                      className="fm-custom-row"
                      key={model.uiId}
                      data-custom-model-row={model.id.trim()}
                      data-state={model.state}
                    >
                      <span className="fm-custom-row-dot">
                        <StatusDot
                          tone={dot.tone}
                          label={m.accountsCustomApiRowState({ name, state: dot.label })}
                          focusable
                        />
                      </span>
                      <FormInput
                        id={`${id}-model-${index}`}
                        mono
                        spellCheck={false}
                        autoComplete="off"
                        aria-label={m.accountsCustomApiModelId()}
                        invalid={rowError?.at === "id"}
                        disabled={locked}
                        value={model.id}
                        onChange={(event) => changeModel(model.uiId, { id: event.target.value })}
                      />
                      <CustomSizeFields
                        contextId={`${id}-model-${index}-context`}
                        name={name}
                        sizes={model}
                        invalid={{
                          context: sizesFailed && !model.context,
                          output: sizesFailed && (!model.output || model.output >= model.context),
                        }}
                        locked={{
                          context: locked && Boolean(stated?.context),
                          output: locked && Boolean(stated?.output),
                        }}
                        onChange={(sizes) => changeModel(model.uiId, sizes)}
                      />
                      {locked ? (
                        // Its cell stays, so the row keeps its columns.
                        <span />
                      ) : (
                        <IconButton
                          label={m.accountsCustomApiRemoveModel({ name })}
                          size={28}
                          onClick={() => {
                            edited("models");
                            focusModelRow.current = index;
                            setRowErrors(({ [model.uiId]: _, ...rest }) => rest);
                            setModels((current) =>
                              current.filter((entry) => entry.uiId !== model.uiId),
                            );
                          }}
                        >
                          <svg
                            width="12"
                            height="12"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            aria-hidden="true"
                          >
                            <path d="M6 6l12 12M18 6L6 18" />
                          </svg>
                        </IconButton>
                      )}
                      <CustomProfileSizes
                        contextId={`${id}-model-${index}-context`}
                        name={name}
                        line={model}
                        profiles={profiles}
                        listed={listed}
                        sizesUnknown={sizesFailed}
                        onUse={(sizes) => changeModel(model.uiId, sizes)}
                      />
                      <div className="fm-custom-capabilities">
                        <CustomReasoningPicker
                          name={name}
                          model={model}
                          profiles={profiles}
                          protocol={protocol}
                          locked={locked}
                          onPick={(change) => changeModel(model.uiId, change)}
                        />
                        <CustomCacheField
                          name={name}
                          value={model.cacheRetention}
                          reasoningProfile={model.reasoningProfile}
                          profiles={profiles}
                          protocol={protocol}
                          locked={locked}
                          onChange={(cacheRetention) => changeModel(model.uiId, { cacheRetention })}
                        />
                        <CustomReasoningRefused
                          text={rowError?.at === "reasoning" ? rowError.text : undefined}
                          locked={locked}
                          onFind={(change) => changeModel(model.uiId, change)}
                        />
                        <CustomReasoningHint {...{ model, profiles, protocol }} defined={locked} />
                        {!defined && (
                          <CustomListedLevels
                            model={model}
                            listed={listed}
                            profiles={profiles}
                            protocol={protocol}
                          />
                        )}
                        {model.state === "ok" && (
                          <CustomReasoningDetail way={model.statedReasoning?.discovered} />
                        )}
                        {model.state === "ok" && model.checkedOnHome && (
                          <CustomCheckedOnHome home={home.this} />
                        )}
                        {profileFailure && (
                          <p role="alert" className="fm-custom-hint">
                            {m.accountsCustomApiProfilesFailed()}
                          </p>
                        )}
                      </div>
                      <fieldset className="fm-custom-body" disabled={locked}>
                        <CustomModelPrice
                          idPrefix={`${id}-model-${index}`}
                          opening={openPrice !== undefined && model.id === openPrice}
                          name={model.name ?? ""}
                          prices={model.prices}
                          invalid={rowError?.at === "price"}
                          onChange={(change) => describeModel(model.uiId, change)}
                        />
                      </fieldset>
                      {rowError && rowError.at !== "reasoning" && (
                        <p role="alert" className="fm-custom-field-error fm-custom-row-error">
                          {rowError.text}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="fm-custom-hint">{m.accountsCustomApiNoModels()}</p>
            )}
            {fieldError("models")}
            <div hidden={locked}>
              <button
                ref={addByHand}
                type="button"
                className="fm-custom-link"
                onClick={() => {
                  edited("models");
                  focusModelRow.current = models.length;
                  setModels([...models, emptyModel()]);
                }}
              >
                {m.accountsCustomApiAddByHand()}
              </button>
            </div>
          </div>
        </fieldset>
      </fieldset>
      {budget && !(auth === "command" && reader.trim()) && (
        <div className="fm-custom-field fm-custom-budget" data-custom-budget="">
          <span className="fm-custom-budget-title">{m.settingsBudgetMenu()}</span>
          <div className="fm-custom-budget-row">
            <label htmlFor={`${id}-budget`}>{m.settingsBudgetAmount()}</label>
            <FormInput
              id={`${id}-budget`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="$"
              value={budgetAmount}
              invalid={Boolean(errors.budget)}
              disabled={busy === "save"}
              onChange={(event) => {
                edited("budget");
                setBudgetAmount(event.target.value);
              }}
            />
            <label htmlFor={`${id}-budget-period`}>{m.settingsBudgetPeriod()}</label>
            <select
              id={`${id}-budget-period`}
              value={budgetEvery}
              disabled={busy === "save"}
              onChange={(event) => {
                edited("budget");
                setBudgetEvery(event.target.value as BudgetPeriod);
              }}
            >
              {SPEND_PERIODS.map((each) => (
                <option key={each} value={each}>
                  {BUDGET_PERIOD_WORDS[each]()}
                </option>
              ))}
            </select>
          </div>
          <span className="fm-custom-hint">{m.accountsCustomApiBudgetHint()}</span>
          {fieldError("budget")}
        </div>
      )}
      {original && !sameAddress && (
        <p className="fm-custom-hint">{m.accountsCustomApiSeparate()}</p>
      )}
      {(summary || errors.save) && (
        <div className="fm-custom-summary" role="status" data-custom-summary>
          {errors.save && (
            <p role="alert" className="fm-custom-field-error" data-custom-error="save">
              {errors.save}
            </p>
          )}
          {summary && <span>{summary}</span>}
          {summary && failing.length > 0 && lineFailure && !busy && !locked && (
            <RemoveFailing count={failing.length} onPress={removeFailing} />
          )}
          {pausedDraft && !sameAddressEdit && (
            <button
              type="button"
              className="fm-custom-link"
              disabled={busy !== ""}
              onClick={savePaused}
            >
              {m.accountsCustomApiSavePaused()}
            </button>
          )}
        </div>
      )}
      {auth === "command" && (
        <div className="fm-custom-command-approval" data-custom-command-approval>
          <p className="fm-custom-hint">{m.accountsCustomApiCommandApproval()}</p>
          <pre>{command}</pre>
        </div>
      )}
      {auth === "command" && reader.trim() && <CustomReaderApproval command={reader.trim()} />}
      <div className="fm-custom-foot">
        <span className="fm-custom-hint" aria-live="polite">
          {footHint}
        </span>
        <Button variant="ghost" size="sm" onClick={cancel}>
          {m.accountsCustomApiCancel()}
        </Button>
        <Button
          ref={saveButton}
          variant="primary"
          size="sm"
          pending={busy === "save"}
          pendingLabel={m.accountsCustomApiCheckingPending()}
          disabled={busy !== ""}
          onClick={save}
        >
          {m.accountsCustomApiSave()}
        </Button>
      </div>
      {savePlan.text && busy !== "save" && (
        <p className="fm-custom-hint fm-custom-save-plan" data-custom-save-plan>
          {savePlan.text}
        </p>
      )}
    </section>
  );
}

/** The same bounded, focus-contained aside at every entry point: first setup, Add and Edit. */
export function CustomApiDialog({
  children,
  label = m.accountsCustomApiDialogLabel(),
  onClose,
}: {
  children: ReactNode;
  label?: string;
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useModalKeys(root, onClose);
  return createPortal(
    <div className="fm-custom-overlay">
      <div
        ref={root}
        className="fm-custom-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={label}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
