import type { Card } from "@shared/cards";
import { type SecretEntryInput, type SecretsView, secretsNamed } from "@shared/secrets";
import type { HostSecretsRecovery } from "../../src/core/host";
import type { SecretClipboard } from "../../src/core/secrets/clipboard";
import { httpSecretBroker } from "../../src/core/secrets/httpBroker";
import { ProtectedSecrets } from "../../src/core/secrets/protected";
import type { EndedUseReceipt } from "../../src/core/secrets/requests";
import { SecretsSettings } from "../../src/core/secrets/settings";
import { disposableCustody } from "./disposableCustody";
import { scratchDir } from "./scratchDirs";

/** The disposable Secrets settings fixture the controller tests share (settings.test.ts, settings.phone.test.ts, settings.copyValue.test.ts). Tests only. */
export const TOKEN = "ya29.invented-calendar-settings-token";
export const INPUT = {
  ref: "calendar",
  label: "Planning calendar",
  value: TOKEN,
  expectedVersion: 0,
  expectedRevision: null,
  environment: "Personal",
} satisfies SecretEntryInput;
export type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;
/** The tasks the fixture's home knows by title; any other task id is one it no longer knows. */
export const TASK_TITLES: Record<string, string> = {
  "task-a": "Check the planning calendar",
  "task-b": "Plan the week",
  "planning-task": "Plan next week's meetings",
  "deploy-task": "Deploy the site",
};
export const CALENDAR = secretsNamed([INPUT.label]);

export function fixture() {
  const custody = disposableCustody();
  const dir = scratchDir("secrets-settings-");
  const cards: Raised[] = [];
  const openCards = new Map<string, Raised>();
  const withdrawn: string[] = [];
  const ended: { task: string; receipt: EndedUseReceipt }[] = [];
  let confirmation: () => boolean | Promise<boolean> = () => true;
  let confirms = 0;
  let canConfirm = true;
  let now = 1000;
  const sent: string[] = [];
  const broker = httpSecretBroker({
    id: "calendar",
    label: "Google Calendar",
    resolve: () => ({
      url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
      method: "GET",
      credentials: {
        token: {
          ref: "calendar",
          delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
        },
      },
      operation: "Read planning calendar",
      read: true,
      result: "Calendar events to the integration owner",
    }),
    send: async (_url, init) => {
      sent.push(new Headers(init.headers).get("authorization") ?? "");
      return new Response(JSON.stringify({ items: [{ summary: "Planning" }] }), {
        headers: { "content-type": "application/json" },
      });
    },
  });
  let protectedOwner: ProtectedSecrets | undefined;
  const open = async (initialize: boolean) => {
    protectedOwner = await ProtectedSecrets.open({
      dir,
      custody,
      initialize,
      environment: () => ({}),
      now: () => now,
      authentication: {
        available: async () => canConfirm,
        confirm: async () => {
          confirms += 1;
          return confirmation();
        },
      },
    });
    return protectedOwner;
  };
  const make = (register = true, recovery?: HostSecretsRecovery, clipboard?: SecretClipboard) => {
    const controller = new SecretsSettings({
      open,
      ...(recovery ? { recovery } : {}),
      ...(clipboard ? { clipboard } : {}),
      raise: (card) => {
        cards.push(card);
        openCards.set(card.id, card);
      },
      openCard: (id) => openCards.get(id),
      withdraw: (id) => {
        openCards.delete(id);
        withdrawn.push(id);
      },
      settled: (task, receipt) => {
        ended.push({ task, receipt });
      },
      changed: () => {},
      taskTitle: (task) => TASK_TITLES[task],
      now: () => now,
    });
    if (register) controller.registerBroker(broker);
    return controller;
  };
  const settings = make();
  const request = (id: string, task?: string) =>
    settings.broker(
      {
        id,
        reason: "Read my next planning meeting",
        broker: "calendar",
        input: { calendar: "primary" },
      },
      task,
    );
  const click = async (label: string, card = cards.at(-1), controller = settings) => {
    const effect = card?.actions.find((action) => action.label === label)?.effect;
    if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
      throw new Error("No trusted action with that label.");
    await controller.decide(effect.arg);
  };
  /**
   * The Settings page answering the question on its row: the pass the view
   * carried, sent through the window's own action, as SecretsTab sends it.
   */
  const answer = async (
    label: string,
    question?: SecretsView["question"],
    controller = settings,
  ): Promise<SecretsView> => {
    const asked = question === undefined ? (await controller.view()).question : question;
    const pass =
      asked?.confirm.label === label
        ? asked.confirm.pass
        : asked?.keep.label === label
          ? asked.keep.pass
          : undefined;
    if (!pass) throw new Error("No question on a Settings row answers with that label.");
    return controller.action({ kind: "answer", pass });
  };
  return {
    settings,
    make,
    broker,
    cards,
    withdrawn,
    ended,
    click,
    answer,
    request,
    sent,
    custody,
    dir,
    owner: async () => {
      await settings.view();
      if (!protectedOwner) throw new Error("No protected owner.");
      return protectedOwner;
    },
    confirms: () => confirms,
    /** Whether the system can confirm the person at all, as `FreshAuthentication.available` answers. */
    canConfirm: (value: boolean) => {
      canConfirm = value;
    },
    confirmation: (value: boolean | (() => Promise<boolean>)) => {
      confirmation = typeof value === "boolean" ? () => value : value;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}
