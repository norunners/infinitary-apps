import { createPrivateKey, randomUUID, sign } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import type { CoreInvokeChannel } from "@shared/ipc";
import type { SecretBringAnswer, SecretBringInput } from "@shared/secretBring";
import {
  pairedCopyAnswerSchema,
  SECRET_COPY_WORDS,
  SECRET_DEVICE_WORDS,
  SECRET_MAC_WORDS,
  SECRET_PC_WORDS,
  SECRET_ROWS_WORDS,
  SECRET_USE_CARD,
  type SecretAction,
  type SecretApprovals,
  type SecretDecision,
  type SecretEnrollConfirm,
  type SecretsView,
  secretRowReading,
  secretUseAnswerOf,
} from "@shared/secrets";
import { escapeCardText } from "../../core/orchestrator/cardText";
import { secretAllowLinesHidden } from "../../core/secrets/approvalCard";
import {
  approvalCode,
  type DecisionFields,
  decisionMessage,
  type FreshAuthentication,
  ROWS_DECISION_FORMAT,
  ROWS_DECISION_TASK,
  type RowsDecisionKind,
  rowsDecisionMessage,
} from "../../core/secrets/approvals";
import {
  type ApproverKey,
  type ApproverSigner,
  type HeldApproverKey,
  type MacApproverHost,
  makeApproverKey,
  readApproverKey,
} from "../../core/secrets/approverKey";
import type { SecretCustody } from "../../core/secrets/custody";

/**
 * A Mac's signer: its P-256 key read once from its custody, made and kept
 * there when asked, and a signature only after `authentication` confirmed
 * the person for that one signature.
 */
export function softwareSigner(
  custody: SecretCustody,
  authentication: FreshAuthentication,
): ApproverSigner {
  let held: ApproverKey | null | undefined;
  const read = async () => {
    if (held === undefined) {
      const read = await readApproverKey(custody);
      if (read === undefined) return undefined;
      held = read;
    }
    return held;
  };
  const shown = (key: ApproverKey | null | undefined) =>
    key ? { device: key.device, publicKey: key.publicKey } : key;
  return {
    kind: "mac",
    read: async () => shown(await read()),
    make: async () => {
      const made = await makeApproverKey(custody);
      if (made) held = made;
      return shown(made) ?? undefined;
    },
    available: () => authentication.available(),
    sign: async (message, reason) => {
      const key = await read();
      if (!key) return undefined;
      let confirmed = false;
      try {
        confirmed = (await authentication.confirm(reason)) === true;
      } catch {
        // A failed or cancelled confirmation signs nothing.
      }
      if (!confirmed) return undefined;
      return sign("sha256", Buffer.from(message), {
        key: createPrivateKey({
          key: Buffer.from(key.privateKey, "base64"),
          format: "der",
          type: "pkcs8",
        }),
        dsaEncoding: "der",
      }).toString("base64");
    },
  };
}

export type MacApproverOptions = {
  /** Made on first use; undefined where this Mac cannot approve. */
  host: () => MacApproverHost | undefined;
  /** This Mac's own name, as it joined the home and as the home's enrollment card shows it. */
  label: () => string | Promise<string>;
  /** The other Mac's name, for the words this Mac says. */
  home: () => string;
  invoke: (channel: CoreInvokeChannel, args: unknown[]) => Promise<unknown>;
  /** Whether this Mac approves, or which waiting brings hand kept keys, changed, so the window's cards are shown again. */
  changed?: () => void;
  /**
   * This computer's own system confirmation - Touch ID or a Mac's password,
   * Windows Hello or a Windows password, polkit - that confirms setting up
   * an approving device on a home that cannot confirm the person
   * (docs/secrets.md, "Setting up from a computer that controls it").
   */
  authentication?: () => FreshAuthentication | undefined;
};

type ShownCard = { id?: unknown; body?: unknown; actions?: unknown };
type ShownAction = { id?: unknown; default?: unknown; variant?: unknown };

const ENROLL_CARD = "card-secrets-enroll-";
/** The Confirm this window adds to a setup card the home hands to it; never an action of the home's own. */
const CONFIRM_HERE = "secret-enroll-confirm-here";

/**
 * A Mac or Windows PC that approves Secrets uses for the first mate's
 * computer, as a phone does (docs/secrets.md, "Remote decisions"). A Mac's
 * P-256 key is made and kept here, in this Mac's own custody; a Windows PC's
 * RSA-2048 key is held by Windows Hello. The home learns only its public
 * half, once the captain compares the code on both screens and confirms it
 * on the home, or, while the home cannot confirm the person, in this window
 * with this computer's own confirmation (`confirmSetUp`). Each Allow on a use card in this window asks for this Mac's
 * Touch ID or password, or for Windows Hello on a PC, then signs that one
 * use's challenge. A Deny needs no key; a saved decision is the home's to make.
 */
export class MacApprover {
  private held: HeldApproverKey | null | undefined;
  private reading: Promise<void> | null = null;
  private native: MacApproverHost | null | undefined;
  private signing: ApproverSigner | undefined;
  private touchIdSigning: ApproverSigner | undefined;
  /** What this computer said it lacks before it can keep a key, as its last read found. */
  private lacks: "windows-hello" | undefined;
  /**
   * The person declined making a key, or it failed: no push asks again until
   * the home asks anew, or the window leaves the front (`left`) and comes back.
   * Windows Hello's own dialog takes the focus and gives it back on Cancel,
   * so a return to the front without a leave after the decline asks nothing.
   */
  private declined: false | "declined" | "left" = false;
  /** Whether the home holds this Mac's key now, as its last read answered. */
  private approves = false;
  /** Whether the home reads Allow for this task signed here (`ROWS_DECISION_TASK`), as its last read answered. */
  private signsTask = false;
  /** The use cards this window last drew with Allow for this task, so a lasting press there names it as this window's other answer. */
  private taskCards = new Set<string>();
  /** The cards of the home's waiting brings that hand kept keys to their program, as its last read answered. */
  private keyCards = new Set<string>();
  /**
   * While the home cannot confirm the person, the phones, Macs and Windows PCs enrolled to
   * allow there, as its last read answered; undefined while it can.
   */
  private approvers: readonly string[] | undefined;
  /** The home's setup cards this computer confirms, with their passes, as its last read answered. */
  private confirmCards = new Map<string, { pass: string; label: string }>();

  constructor(private readonly options: MacApproverOptions) {}

  private approver(): MacApproverHost | undefined {
    if (this.native === undefined) this.native = this.options.host() ?? null;
    return this.native ?? undefined;
  }

  private signer(): ApproverSigner | undefined {
    const host = this.approver();
    if (!host) return undefined;
    this.signing ??=
      "signer" in host ? host.signer : softwareSigner(host.custody, host.authentication);
    return this.signing;
  }

  /** Copy value's signer: a Mac's own key behind Touch ID alone; none on a Windows PC. */
  private touchIdSigner(): ApproverSigner | undefined {
    const host = this.approver();
    if (!host || "signer" in host || !host.touchId) return undefined;
    this.touchIdSigning ??= softwareSigner(host.custody, host.touchId);
    return this.touchIdSigning;
  }

  /** This computer's own words: a Windows PC's name Windows Hello, a Mac's say this Mac. */
  private words(): typeof SECRET_MAC_WORDS {
    return this.signer()?.kind === "windows-hello" ? SECRET_PC_WORDS : SECRET_MAC_WORDS;
  }

  /**
   * Read this Mac's standing on the home and offer its key once the captain
   * asked for it, and read which waiting brings hand kept keys to their
   * program, in a window with no approver too.
   */
  refresh(): Promise<void> {
    this.reading ??= this.read().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  /**
   * The window came to the front or left it: back after leaving since a
   * decline, a key is asked for again, and a PC that lacked Windows Hello
   * reads again whether it is set up now.
   */
  front(inFront: boolean): void {
    if (!inFront) {
      if (this.declined) this.declined = "left";
      return;
    }
    if (this.declined === "declined" || (!this.declined && !this.lacks)) return;
    this.declined = false;
    void this.refresh();
  }

  private async read(): Promise<void> {
    try {
      if (!this.approver()) {
        // No approver here, but a key bring's card still says where to approve it.
        this.bringing(
          (await this.options.invoke("inf:secrets:approvals", [
            { device: "unenrolled" },
          ])) as SecretApprovals,
        );
        return;
      }
      const existing = await this.key(false);
      const device = existing?.device ?? randomUUID();
      const approvals = (await this.options.invoke("inf:secrets:approvals", [
        { device },
      ])) as SecretApprovals;
      this.bringing(approvals);
      this.standing(
        !!existing && approvals.device?.key === existing.publicKey,
        approvals.formats?.includes(ROWS_DECISION_TASK) === true,
      );
      const lacks = existing ? undefined : await this.signer()?.needs?.();
      if (lacks !== this.lacks) {
        this.lacks = lacks;
        this.options.changed?.();
      }
      if (!approvals.asked) this.declined = false;
      if (!approvals.asked || approvals.offered) return;
      if (approvals.device && approvals.device.key === existing?.publicKey) return;
      const label = (await this.options.label()).slice(0, 64);
      // A PC without Windows Hello keeps no key and never falls back to a password; its row says so.
      if (lacks) {
        await this.options.invoke("inf:secrets:enroll", [{ device, label, cannot: lacks }]);
        return;
      }
      if (this.declined) return;
      const held = existing ?? (await this.key(true));
      if (!held) {
        this.declined = this.held === null ? "declined" : false;
        return;
      }
      await this.options.invoke("inf:secrets:enroll", [
        { device: held.device, label, key: held.publicKey },
      ]);
    } catch {
      // Out of reach or no custody: the next push asks again.
    }
  }

  private bringing(approvals: SecretApprovals): void {
    this.confirming(approvals);
    const cards = new Set((approvals.brings ?? []).map((bring) => bring.card));
    const approvers = approvals.approvers;
    if (
      cards.size === this.keyCards.size &&
      [...cards].every((card) => this.keyCards.has(card)) &&
      approvers?.join("\n") === this.approvers?.join("\n")
    )
      return;
    this.keyCards = cards;
    this.approvers = approvers;
    this.options.changed?.();
  }

  private confirming(approvals: SecretApprovals): void {
    const next = new Map(
      (approvals.confirmHere ?? []).map(({ card, pass, label }) => [card, { pass, label }]),
    );
    if (
      next.size === this.confirmCards.size &&
      [...next].every(([card, { pass }]) => this.confirmCards.get(card)?.pass === pass)
    )
      return;
    this.confirmCards = next;
    this.options.changed?.();
  }

  private standing(approves: boolean, signsTask: boolean): void {
    if (approves === this.approves && signsTask === this.signsTask) return;
    this.approves = approves;
    this.signsTask = signsTask;
    this.options.changed?.();
  }

  /**
   * The home's own cards as this Mac's window shows them, as a phone shows
   * them: a use card offers Only this time, Allow for this task where the
   * card and the home offer it, and Not now while this Mac approves, and
   * only Not now with where to set it up while it does not, or where to
   * answer where no approver can exist here; Always allow and Allow for 10
   * minutes stay the home's. A bring that hands kept keys to its
   * program says, while this Mac does not approve, where to set it up or
   * where to answer. Its enrollment card for this Mac carries the code this
   * Mac computes from its own key.
   */
  shown(cards: unknown): unknown {
    if (!Array.isArray(cards)) return cards;
    const held = this.held;
    return cards.map((card: unknown) => {
      if (!card || typeof card !== "object") return card;
      const shown = card as ShownCard;
      if (typeof shown.id !== "string" || typeof shown.body !== "string") return card;
      if (shown.id.startsWith(ENROLL_CARD)) {
        const own = held && shown.id === `${ENROLL_CARD}${held.device}`;
        const confirm = this.confirmCards.has(shown.id) && Array.isArray(shown.actions);
        if (!own && !confirm) return card;
        return {
          ...shown,
          ...(own
            ? { body: `${shown.body}<p>${this.words().code(approvalCode(held.publicKey))}</p>` }
            : {}),
          // While the home cannot confirm the person, this computer confirms its setup.
          ...(confirm
            ? {
                actions: [
                  {
                    id: CONFIRM_HERE,
                    label: SECRET_DEVICE_WORDS.confirm,
                    default: true,
                    variant: "primary",
                  },
                  ...(shown.actions as ShownAction[]).map((action) => ({
                    ...action,
                    default: false,
                    variant: "ghost",
                  })),
                ],
              }
            : {}),
        };
      }
      // A key bring's Bring signs here as Only this time does, so while this Mac does not approve its card says where to.
      if (this.keyCards.has(shown.id))
        return this.approves
          ? card
          : {
              ...shown,
              body: this.noApprover()
                ? shown.body
                : `${shown.body}<p>${escapeCardText(this.notApproving(this.options.home()))}</p>`,
            };
      if (!shown.id.startsWith(SECRET_USE_CARD) || !Array.isArray(shown.actions)) return card;
      const offered = (shown.actions as ShownAction[]).filter((action) => {
        const answer = typeof action.id === "string" ? secretUseAnswerOf(action.id) : undefined;
        return (
          answer === "deny" ||
          (answer === "allow-once" && this.approves) ||
          (answer === "allow-task" && this.approves && this.signsTask)
        );
      });
      const task = offered.some(
        (action) => typeof action.id === "string" && secretUseAnswerOf(action.id) === "allow-task",
      );
      if (task) this.taskCards.add(shown.id);
      else this.taskCards.delete(shown.id);
      return {
        ...shown,
        body: `${shown.body}${this.noteUnderUse(task)}`,
        actions: offered.map((action, i) =>
          i === 0
            ? { ...action, default: true, variant: "primary" }
            : { ...action, default: false, variant: "ghost" },
        ),
      };
    });
  }

  /**
   * What this window adds under a use card: the card's lines for allows it
   * does not offer are left out (`task`: it offers Allow for this task), and
   * one line in the card's own fine print says where the rest is answered -
   * Always allow and Allow for 10 minutes on the home while this Mac
   * approves, and otherwise where to set it up or where to answer.
   */
  private noteUnderUse(task: boolean): string {
    const home = this.options.home();
    const hidden = secretAllowLinesHidden(this.approves ? (task ? "task" : "once") : "none");
    // A home that cannot confirm saves no decision, so an approving Mac has nothing to add.
    const words = this.approves
      ? this.approvers
        ? ""
        : task
          ? this.words().saveOnHomeTask(home)
          : this.words().saveOnHome(home)
      : this.noApprover()
        ? ""
        : this.notApproving(home);
    const note = words
      ? `<p class="inf-muted secret-request-window">${escapeCardText(words)}</p>`
      : "";
    return `<style>${hidden} .secret-request-window { max-width:44rem; }</style>${note}`;
  }

  /**
   * Why this window offers no Allow: where to set it up, or, with no approver
   * here at all, where to answer. A home that cannot confirm the person can
   * neither allow nor set up an approver, so only its enrolled devices are
   * named.
   */
  private notApproving(home: string): string {
    if (this.approvers?.length) return SECRET_MAC_WORDS.homeCannotConfirm(home, this.approvers);
    if (!this.approver()) return SECRET_MAC_WORDS.cannotApprove(home);
    return this.lacks === "windows-hello"
      ? SECRET_PC_WORDS.noHello(home)
      : this.words().notSetUp(home);
  }

  /**
   * The home cannot confirm the person and no device can allow there. A use
   * card says so itself and this window adds nothing; a key bring card does
   * not say so, and this window still adds nothing, while a Bring press is
   * refused with `notApproving`'s words.
   */
  private noApprover(): boolean {
    return this.approvers?.length === 0;
  }

  /**
   * A press on a use card's Allow, answered here with this Mac's signature;
   * undefined for every other press, which goes to the home as it is.
   */
  async act(
    card: string,
    action: string,
    value?: unknown,
  ): Promise<{ refusal?: string } | undefined> {
    if (action === CONFIRM_HERE) return this.confirmSetUp(card);
    if (!card.startsWith(SECRET_USE_CARD)) return undefined;
    const answer = secretUseAnswerOf(action);
    if (!answer || answer === "deny") return undefined;
    const home = this.options.home();
    if (answer !== "allow-once" && answer !== "allow-task")
      return {
        refusal: this.taskCards.has(card)
          ? this.words().saveOnHomeTask(home)
          : this.words().saveOnHome(home),
      };
    if (!this.approver()) return { refusal: this.notApproving(home) };
    const held = await this.key(false).catch(() => undefined);
    if (!held) return { refusal: this.notApproving(home) };
    const approvals = (await this.options.invoke("inf:secrets:approvals", [
      { device: held.device },
    ])) as SecretApprovals;
    if (!approvals.device || approvals.device.key !== held.publicKey || !approvals.home)
      return { refusal: this.notApproving(home) };
    const answers = rowAnswers(value);
    const rows = approvals.waiting.filter((use) => use.card === card);
    // Allow for this task is signed here only for a home that reads it, over
    // every ticked row of the card, one or several (INF-10968's plan, part 3).
    if (answer === "allow-task") {
      if (!approvals.formats?.includes(ROWS_DECISION_TASK))
        return { refusal: this.words().saveOnHome(home) };
      return this.allowRows(
        held,
        { home: approvals.home, generation: approvals.device.generation },
        { card, pass: action },
        rows,
        answers,
        "task",
      );
    }
    // A home that checks one signature over several uses gets one for every
    // ticked row of a shared card (docs/secrets.md, "Uses that wait together").
    if (rows.length > 1 && approvals.formats?.includes(ROWS_DECISION_FORMAT))
      return this.allowRows(
        held,
        { home: approvals.home, generation: approvals.device.generation },
        { card, pass: action },
        rows,
        answers,
        "once",
      );
    // A card a later ask revised in place names that ask's use, never the card's
    // first. An older home's card listing several uses signs its oldest row
    // still ticked, one per press.
    const waiting =
      approvals.waiting.find(
        (use) =>
          use.card === card &&
          !["unticked", "unreadable"].includes(secretRowReading(answers, use.request)),
      ) ??
      approvals.waiting.find(
        (use) =>
          use.request === card.slice(SECRET_USE_CARD.length) &&
          secretRowReading(answers, use.request) !== "unticked",
      );
    if (!waiting?.nonce) return { refusal: SECRET_MAC_WORDS.gone };
    const request = waiting.request;
    const signature = await this.sign(
      held,
      {
        home: approvals.home,
        generation: approvals.device.generation,
        request,
        digest: waiting.digest,
        nonce: waiting.nonce,
        expires: waiting.expires,
      },
      SECRET_MAC_WORDS.confirm(home),
    );
    if (!signature) return { refusal: this.words().notConfirmed };
    const decision = (await this.options.invoke("inf:secrets:decide", [
      {
        kind: "allow",
        request,
        device: held.device,
        generation: approvals.device.generation,
        nonce: waiting.nonce,
        signature,
      },
    ])) as SecretDecision;
    return decision.state === "waiting" || decision.state === "unavailable"
      ? { refusal: SECRET_MAC_WORDS.refused(home) }
      : {};
  }

  /**
   * One press on a shared card's Only this time: every row the press did not
   * read unticked, signed together under one confirmation here
   * (`infinitary-secrets-decision/2`), with the rows read unticked named
   * beside them so the home refuses those. The card's rows and tally, on
   * screen before the press, are what is signed; the confirmation names
   * the count. A box read as no answer it offers signs nothing. The pressed
   * pass goes with it, so a row that joined after the drawing pressed, which
   * no box of the press read, makes the home allow nothing. `task` signs it
   * as Allow for this task, which the home grants each row's task.
   */
  private async allowRows(
    held: HeldApproverKey,
    signed: { home: string; generation: number },
    { card, pass }: { card: string; pass: string },
    rows: SecretApprovals["waiting"],
    answers: ReturnType<typeof rowAnswers>,
    kind: RowsDecisionKind,
  ): Promise<{ refusal?: string }> {
    const home = this.options.home();
    const read = rows.map((use) => ({ use, reading: secretRowReading(answers, use.request) }));
    if (read.some(({ reading }) => reading === "unreadable"))
      return { refusal: SECRET_MAC_WORDS.gone };
    const ticked = read.filter(({ reading }) => reading !== "unticked").map(({ use }) => use);
    const refused = read
      .filter(({ reading }) => reading === "unticked")
      .map(({ use }) => use.request);
    if (ticked.length === 0)
      return { refusal: rows.length ? SECRET_ROWS_WORDS.noneTicked : SECRET_MAC_WORDS.gone };
    const uses: { request: string; digest: string; nonce: string; expires: number }[] = [];
    for (const use of ticked) {
      if (!use.nonce) return { refusal: SECRET_MAC_WORDS.gone };
      uses.push({
        request: use.request,
        digest: use.digest,
        nonce: use.nonce,
        expires: use.expires,
      });
    }
    const { generation } = signed;
    const signature = await this.signMessage(
      rowsDecisionMessage({
        home: signed.home,
        device: held.device,
        generation,
        uses,
        ...(kind === "task" ? { kind } : {}),
      }),
      kind === "task"
        ? SECRET_MAC_WORDS.confirmTask(home, uses.length)
        : SECRET_MAC_WORDS.confirmRows(home, uses.length),
    );
    if (!signature) return { refusal: this.words().notConfirmed };
    const decision = (await this.options.invoke("inf:secrets:decide", [
      {
        kind: "allow-rows",
        card,
        pass,
        device: held.device,
        generation,
        uses: uses.map(({ request, nonce }) => ({ request, nonce })),
        refused,
        signature,
        ...(kind === "task" ? { allows: "task" as const } : {}),
      },
    ])) as SecretDecision;
    return decision.state === "executing" || decision.state === "completed"
      ? {}
      : { refusal: SECRET_MAC_WORDS.refused(home) };
  }

  /**
   * The Confirm on a setup card the home handed to this computer: this
   * computer's own system confirmation, in this process, then the card's
   * one-time pass to the home, which checks that this computer's window
   * asked and that it still cannot confirm the person itself.
   */
  private async confirmSetUp(card: string): Promise<{ refusal?: string }> {
    const offered = this.confirmCards.get(card);
    const authentication = this.options.authentication?.();
    if (!offered || !authentication) return { refusal: SECRET_DEVICE_WORDS.unchanged };
    let confirmed = false;
    try {
      confirmed =
        (await authentication.available()) &&
        (await authentication.confirm(
          m.secretsEnrollConfirmReason({ device: offered.label, home: this.options.home() }),
        )) === true;
    } catch {
      // A failed or cancelled confirmation sends nothing.
    }
    if (!confirmed) return { refusal: SECRET_DEVICE_WORDS.unchanged };
    const answer = (await this.options.invoke("inf:secrets:enroll-confirm", [
      { pass: offered.pass },
    ])) as SecretEnrollConfirm;
    return answer.saved ? {} : { refusal: SECRET_DEVICE_WORDS.unchanged };
  }

  /** Whether this computer can confirm a setup the home hands to it (`setUpHere`). */
  async canSetUp(): Promise<boolean> {
    const authentication = this.options.authentication?.();
    return !!authentication && (await authentication.available().catch(() => false));
  }

  /**
   * Bring into Secrets in this Mac's window. A bring that hands kept keys to
   * its program (the home's `brings`) goes with this Mac's signed Allow,
   * after this Mac's own Touch ID or password, so the home asks nothing of
   * its own; `answer` is what the window hears instead when this Mac cannot
   * sign. Every other bring goes to the home as it is.
   */
  async bring(
    input: SecretBringInput,
  ): Promise<{ input: SecretBringInput } | { answer: SecretBringAnswer }> {
    const home = this.options.home();
    const refused = (words: string) => ({ answer: { brought: false, words } });
    const held = this.approver() ? await this.key(false).catch(() => undefined) : undefined;
    const approvals = (await this.options.invoke("inf:secrets:approvals", [
      { device: held?.device ?? "unenrolled" },
    ])) as SecretApprovals;
    const waiting = approvals.brings?.find((bring) => bring.pass === input.pass);
    if (!waiting) return { input };
    if (!this.approver()) return refused(this.notApproving(home));
    if (
      !held ||
      !approvals.device ||
      approvals.device.key !== held.publicKey ||
      !approvals.home ||
      !waiting.nonce
    )
      return refused(this.notApproving(home));
    const signature = await this.sign(
      held,
      {
        home: approvals.home,
        generation: approvals.device.generation,
        request: waiting.request,
        digest: waiting.digest,
        nonce: waiting.nonce,
        expires: waiting.expires,
      },
      SECRET_MAC_WORDS.confirmBring(home),
    );
    if (!signature) return refused(this.words().notConfirmed);
    return {
      input: {
        pass: input.pass,
        picked: input.picked,
        decision: {
          device: held.device,
          generation: approvals.device.generation,
          nonce: waiting.nonce,
          signature,
        },
      },
    };
  }

  async canSignRemoval(view: SecretsView, paired: string): Promise<boolean> {
    const signer = this.signer();
    if (!signer || view.availability !== "available") return false;
    const held = await this.key(false).catch(() => undefined);
    if (
      !held ||
      !view.devices.some(({ device, paired: from }) => device === held.device && from === paired)
    )
      return false;
    return this.approves && (await signer.available().catch(() => false));
  }

  async answerRemoval(
    input: Extract<SecretAction, { kind: "answer" }>,
  ): Promise<SecretsView | undefined> {
    const view = (await this.options.invoke("inf:secrets:view", [])) as SecretsView;
    const question = view.question;
    if (!question?.removal || question.confirm.pass !== input.pass) return undefined;
    const held = this.signer() ? await this.key(false).catch(() => undefined) : undefined;
    const device = view.devices.find(({ device }) => device === held?.device);
    const { home, digest, nonce, expires, request } = question.removal;
    if (!held || !device || view.home !== home)
      return { ...view, message: this.notApproving(this.options.home()) };
    const reason =
      question.about.kind === "rule"
        ? [question.title, question.lines[0]].filter(Boolean).join("\n")
        : question.title;
    const fields = { home, digest, nonce, expires, request, generation: device.generation };
    const signature = await this.sign(held, fields, reason).catch(() => undefined);
    // An unsigned answer closes this removal question without saving. The home
    // owns the resulting status so a simultaneous refresh cannot erase it.
    if (!signature) return undefined;
    return (await this.options.invoke("inf:secrets:action", [
      {
        kind: "answer",
        pass: input.pass,
        proof: {
          kind: "remote",
          device: held.device,
          generation: device.generation,
          nonce,
          signature,
        },
      },
    ])) as SecretsView;
  }

  async canCopy(view: SecretsView, paired: string): Promise<boolean> {
    const touchId = this.touchIdSigner();
    if (!touchId || view.availability !== "available" || !this.approves) return false;
    const held = await this.key(false).catch(() => undefined);
    return (
      !!held &&
      view.devices.some(({ device, paired: from }) => device === held.device && from === paired) &&
      (await touchId.available().catch(() => false))
    );
  }

  async copy(
    input: Extract<SecretAction, { kind: "copy" }>,
    view: SecretsView,
    paired: string,
    write: (value: Buffer) => Promise<string | null>,
  ): Promise<string | null> {
    const touchId = this.touchIdSigner();
    const held = await this.key(false).catch(() => undefined);
    const device = view.devices.find(
      ({ device, paired: from }) => device === held?.device && from === paired,
    );
    if (!held || !device || !touchId) return SECRET_COPY_WORDS.unavailable;
    const { ref, version, revision } = input;
    const row = { ref, version, revision };
    const ask = async (proof?: {
      kind: "remote";
      device: string;
      generation: number;
      nonce: string;
      signature: string;
    }) =>
      pairedCopyAnswerSchema.parse(
        await this.options.invoke("inf:secrets:paired-copy", [{ ...row, ...(proof && { proof }) }]),
      );
    const challenge = await ask();
    if (challenge.state !== "confirm")
      return challenge.state === "copied"
        ? SECRET_COPY_WORDS.unavailable
        : SECRET_COPY_WORDS[challenge.state];
    if (challenge.home !== view.home || challenge.expires <= Date.now())
      return SECRET_COPY_WORDS.changed;
    const { home, request, digest, nonce, expires } = challenge;
    const { generation } = device;
    const signature = await touchId
      .sign(
        decisionMessage({ home, request, digest, nonce, expires, generation, device: held.device }),
        SECRET_COPY_WORDS.reason(challenge.label),
      )
      .catch(() => undefined);
    if (!signature) return SECRET_COPY_WORDS.refused;
    if (challenge.expires <= Date.now()) return SECRET_COPY_WORDS.changed;
    const answer = await ask({ kind: "remote", device: held.device, generation, nonce, signature });
    if (answer.state !== "copied")
      return answer.state === "confirm"
        ? SECRET_COPY_WORDS.unavailable
        : SECRET_COPY_WORDS[answer.state];
    const value = Buffer.from(answer.value, "base64");
    try {
      return await write(value);
    } finally {
      value.fill(0);
    }
  }

  /** This computer's signature over one decision, once the person confirmed it for `reason`. */
  private sign(
    held: HeldApproverKey,
    fields: Omit<DecisionFields, "device">,
    reason: string,
  ): Promise<string | undefined> {
    return this.signMessage(decisionMessage({ ...fields, device: held.device }), reason);
  }

  /** This computer's signature over `message`, once the person confirmed it for `reason`. */
  private async signMessage(message: string, reason: string): Promise<string | undefined> {
    const signer = this.signer();
    if (!signer) return undefined;
    const signature = await signer
      .sign(message, reason)
      // A failed or cancelled confirmation signs nothing.
      .catch(() => undefined);
    // The key may be gone, as after Windows Hello was reset: the next use reads it again.
    if (!signature) this.held = undefined;
    return signature;
  }

  /**
   * This computer's key, read from its signer and kept until a signature with
   * it fails (`sign`), then read again; made there when `create` asks.
   */
  private async key(create: boolean): Promise<HeldApproverKey | undefined> {
    const signer = this.signer();
    if (!signer) return undefined;
    if (this.held === undefined) {
      const read = await signer.read();
      if (read === undefined) return undefined;
      this.held = read;
    }
    if (this.held || !create) return this.held ?? undefined;
    const made = await signer.make();
    if (made) this.held = made;
    return made;
  }
}

/** A footer press's row answers, as the card's chrome sends them with its value. */
function rowAnswers(value: unknown): { name: string; values: string[] }[] | undefined {
  if (typeof value !== "object" || value === null || !("answers" in value)) return undefined;
  const { answers } = value as { answers: unknown };
  if (!Array.isArray(answers)) return undefined;
  return answers.filter(
    (one): one is { name: string; values: string[] } =>
      typeof one?.name === "string" &&
      Array.isArray(one.values) &&
      one.values.every((v: unknown) => typeof v === "string"),
  );
}
