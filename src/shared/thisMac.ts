import { z } from "zod";
import { commandNoticeSchema } from "./commandNotice";
import { deviceWorkSetupSchema } from "./workSetup";

/**
 * Why this Mac stopped controlling another (docs/view.md): its person chose
 * Leave here, or that Mac removed this one from its devices.
 */
export const leftReasonSchema = z.enum(["left", "removed"]);
export type LeftReason = z.infer<typeof leftReasonSchema>;

/**
 * Whether this Mac hears the Mac it controls right now (docs/view.md):
 * `reaching` before it has heard anything since it started, `in-reach`
 * while it does, `lost` once contact is gone, and `closed` when Firstmate
 * quit there.
 */
export const viewContactSchema = z.enum(["reaching", "in-reach", "lost", "closed"]);
export type ViewContact = z.infer<typeof viewContactSchema>;

/**
 * What this app is on the Mac it runs on (docs/view.md). `home` holds
 * Firstmate and its record itself; `left` is the Mac it last stopped
 * controlling, said once on its first launch. `view` controls Firstmate on
 * another Mac and keeps no record: `name` is that Mac's own name (its
 * address until it has said it), `heardAt` the last moment this Mac heard
 * from it, `readOnly` set when the two Firstmates are too far apart to make
 * changes, `caughtUp` counts the times this Mac had to read everything
 * again after a gap, which the window follows, and `runsWork` says this Mac
 * also runs that Mac's work, so leaving it stops that too.
 */
/**
 * What Take over is based on (docs/devices.md, "Taking over"): when this
 * Mac's copy is from, whether the first mate's computer said goodbye before
 * it slept or quit, every other copy as that computer last said it with
 * whether it may be newer, and the work's answer once asked. `ready` is
 * false when that computer never told this Mac what taking over needs.
 */
export const takeOverOfferSchema = z.strictObject({
  copyAt: z.number().int().nonnegative(),
  goodbye: z.enum(["sleep", "quit"]).nullable(),
  copies: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(64),
        copyAt: z.number().int().nonnegative().nullable(),
        newer: z.boolean(),
      }),
    )
    .max(64),
  ready: z.boolean(),
  asked: z
    .strictObject({
      state: z.enum(["running", "started", "refused"]),
      text: z.string().min(1).max(600),
    })
    .nullable(),
});
export type TakeOverOffer = z.infer<typeof takeOverOfferSchema>;

/** The most lines a stepped-down home lists of what never reached the copy that took over. */
export const STEPPED_DOWN_LINES = 20;

/**
 * An old home that stepped down because a computer that kept a copy took
 * over (docs/devices.md, "An old home that returns"): the new home's name,
 * when this Mac stepped down, when that copy was from, and the newest task
 * feed lines saved here after it, which never reached it.
 */
export const steppedDownSchema = z.strictObject({
  from: z.string().min(1).max(160),
  at: z.number().int().nonnegative(),
  since: z.number().int().nonnegative().nullable(),
  lines: z
    .array(
      z.strictObject({
        task: z.string().max(160),
        at: z.number().int().nonnegative(),
        text: z.string().max(300),
      }),
    )
    .max(STEPPED_DOWN_LINES),
});
export type SteppedDown = z.infer<typeof steppedDownSchema>;

export const thisMacSchema = z.discriminatedUnion("role", [
  z.strictObject({
    role: z.literal("home"),
    left: z
      .strictObject({
        name: z.string().min(1).max(128),
        reason: leftReasonSchema,
        at: z.number().int().nonnegative(),
      })
      .nullable(),
    /**
     * The times the window here read everything again after a gap in what
     * its first mate told it over the local door; absent until the first.
     */
    caughtUp: z.number().int().positive().optional(),
    /**
     * The times the window's link to its first mate over the local door came
     * back after a drop, replayed or not; absent until the first. The window
     * asks its one-time reads again on each.
     */
    linkBack: z.number().int().positive().optional(),
    /**
     * The window was opened beside Infinitary started by a command, which no
     * longer runs (`./commandNotice.ts`): absent while it runs, and in a
     * window whose own program runs the first mate.
     */
    command: commandNoticeSchema.optional(),
    /**
     * This computer's work takes work for the first mate on `name`, which
     * turned off its Can control your first mate (docs/view.md, "A computer
     * that cannot control"): with `control` false the window says so; once
     * it is turned back on while this window runs, `control` is true and the
     * window offers Control it from here, with no new link.
     */
    workFor: z.strictObject({ name: z.string().min(1).max(256), control: z.boolean() }).optional(),
    /**
     * The window stands beside Infinitary started by a command, which runs
     * the first mate in a program of its own (docs/run.md, "Quit and Stop"):
     * quitting closes only the window, and Settings → General offers Stop.
     */
    byCommand: z.literal(true).optional(),
  }),
  z.strictObject({
    role: z.literal("view"),
    deviceId: z.string().min(1).max(128).optional(),
    name: z.string().min(1).max(128),
    address: z.string().min(1).max(256),
    joinedAt: z.number().int().nonnegative(),
    contact: viewContactSchema,
    readOnly: z.enum(["newer-there", "older-there"]).nullable(),
    /**
     * The first mate there refused this computer's window because its Can
     * control your first mate is off (docs/devices.md, "What a computer can
     * do"): the window says so, and is let in again once it is on.
     */
    controlOff: z.literal(true).optional(),
    /**
     * While `readOnly`, the first mate there still hears this Mac's
     * plain-text messages (the `messages-while-reading` contract change), so
     * the message box stays on (docs/view.md, "Two versions apart").
     */
    messagesWhileReading: z.literal(true).optional(),
    /**
     * The first mate there answers its own update's requests
     * (`inf:home-update:*`, the `home-update` contract change), so Settings
     * → General offers its Update row (docs/view.md, "Updating the first
     * mate's computer").
     */
    homeUpdates: z.literal(true).optional(),
    /**
     * The first mate's computer resets itself when this Mac's Reset
     * Infinitary row asks (`inf:home-reset:start`, the `home-reset` contract
     * change), so Settings → General offers that row (docs/reset.md).
     */
    homeResets: z.literal(true).optional(),
    /**
     * The first mate takes a whole set of pictures in one message (the
     * `message-picture-sets` contract change), so a message from this Mac may
     * carry more than four (docs/composer.md, "Paste and limits").
     */
    pictureSets: z.literal(true).optional(),
    /**
     * The first mate takes any attached file up to 25 MB together in one
     * message (the `message-any-files` contract change), so a view turns
     * non-text or >5 MB files into chips instead of refusing them
     * (docs/composer.md, "Files").
     */
    anyFiles: z.literal(true).optional(),
    /**
     * The first mate's computer takes a panel's setting change from this
     * window (the `panel-settings-from-a-view` contract change), so its
     * panels get the settings they were granted (docs/ui-plugins.md,
     * "Changing settings").
     */
    panelSettings: z.literal(true).optional(),
    /**
     * The first mate takes >25 MB file references in one message (the
     * `message-file-references` contract change), so a computer that runs work
     * may attach files up to 1 GB by reference without copying them at send
     * (docs/composer.md, "Files").
     */
    fileReferences: z.literal(true).optional(),
    /**
     * The first mate's computer names each browser sign-in's attempt (the
     * `integration-sign-in-attempts` contract change), so Settings →
     * Integrations may cancel or reopen one attempt alone (docs/integrations.md).
     */
    signInAttempts: z.literal(true).optional(),
    /**
     * The first mate's computer takes the person's own app for an MCP
     * server's sign-in (the `mcp-own-app` contract change), so Settings →
     * Integrations offers its fields (docs/integrations.md, "An app of your own").
     */
    mcpOwnApps: z.literal(true).optional(),
    homeUsageTaskSort: z.literal(true).optional(),
    /**
     * What this Mac's cards ask of the first mate there, read from its latest
     * welcome so showing, seeing or answering a card asks nothing more
     * (docs/view.md, "What the cards there read"): notes on a card
     * (`card-annotations`), a note's place (`card-note-places`), a button
     * that carries the field (`choice-attachments`), the Crewmate tab's
     * files (`crewmate-tab-files`), the exact update seen
     * (`card-current-update-seen`) and shared card drafts (`card-drafts`).
     */
    cardAnnotations: z.literal(true).optional(),
    notePlaces: z.literal(true).optional(),
    choiceAttachments: z.literal(true).optional(),
    crewmateFiles: z.literal(true).optional(),
    seenUpdates: z.literal(true).optional(),
    cardDrafts: z.literal(true).optional(),
    heardAt: z.number().int().nonnegative().nullable(),
    caughtUp: z.number().int().nonnegative(),
    /**
     * The times this Mac's link to the first mate there came back after a
     * drop, replayed or not; absent until the first. The window asks its
     * one-time reads again on each.
     */
    linkBack: z.number().int().positive().optional(),
    /**
     * The pushes this Mac missed are still arriving from a welcome that
     * replays them, so the window says it is catching up until they are in
     * (docs/view.md, "Live, catching up or out of reach").
     */
    replaying: z.literal(true).optional(),
    runsWork: z.boolean().optional(),
    /**
     * The first mate there is too old to answer what every view now asks
     * (the `every-view-asks` contract change), so its settings and sign-ins
     * wait for an update there (docs/view.md, "A first mate on an older version").
     */
    needsUpdateThere: z.literal(true).optional(),
    /**
     * The first mate there is too old to show a task's browser here (the
     * `browser-from-any-view` contract change), so its view says to update
     * Infinitary there (docs/view.md, "A task's browser on a view").
     */
    browserNeedsUpdateThere: z.literal(true).optional(),
    /**
     * The first mate there cannot take a sign-in's return from this computer
     * (the `sign-in-return` contract change), so a sign-in whose page comes
     * back to that computer waits for an update there (docs/view.md, "A
     * sign-in that returns to the first mate's computer").
     */
    returnsNeedUpdateThere: z.literal(true).optional(),
    /**
     * A sign-in there waits for its page's return from this computer, by the
     * return's id: `caught` while this computer listens for the browser, and
     * false when it could not, so Settings asks for the address instead.
     */
    signInReturn: z.strictObject({ id: z.string().min(1).max(64), caught: z.boolean() }).optional(),
    /**
     * The first mate there does not answer a view its computers, phones
     * and Knowledge (the `devices-from-a-view` contract change), so Devices
     * waits for an update there (docs/view.md, "A first mate on an older version").
     */
    devicesNeedUpdateThere: z.literal(true).optional(),
    /**
     * This computer dials the first mate at addresses it keeps, rather than
     * only through that computer's own SSH, so while it is out of reach
     * Settings -> Devices offers Reach it at another address (docs/view.md,
     * "Out of reach: another address"). Absent when Can control your first
     * mate is off: the home refuses this window's hello at every address.
     */
    reachesAnother: z.literal(true).optional(),
    /**
     * The first mate there does not answer Settings -> Secrets from a view
     * (the `secrets-from-a-view` contract change), so Secrets says to update
     * Infinitary there (docs/view.md, "Settings on a view").
     */
    secretsNeedUpdateThere: z.literal(true).optional(),
    /**
     * This Mac keeps a copy of the first mate's record and the first mate
     * is out of reach: Take over, with what it is based on (docs/devices.md,
     * "Taking over"). Absent while that Mac is in reach, or this Mac keeps
     * no whole copy.
     */
    takeOver: takeOverOfferSchema.optional(),
    /**
     * This Mac's own work half is not running, or has not reached the first
     * mate's computer, and why (docs/view.md, "A Mac that runs work"): the
     * window's notice says so with Try again. Absent while it runs and is
     * in reach, or is still being set up.
     */
    workSetup: deviceWorkSetupSchema.optional(),
    /**
     * A second first mate answered with the same home number but another
     * takeover (docs/devices.md, "Two homes with one number"): this Mac
     * refused it and stays with the one it knew; its name when it said one.
     */
    twoHomes: z.strictObject({ name: z.string().max(200).nullable() }).optional(),
    /**
     * This Mac was the first mate's home until a computer that kept a copy
     * took over (docs/devices.md, "An old home that returns"): what it saved
     * after that copy, which never reached it. Absent otherwise.
     */
    steppedDown: steppedDownSchema.optional(),
    /**
     * The first mate's computer removed the entry this window held while this
     * Mac's work still runs for it as another, so the window carries on as
     * that one (docs/view.md, "A Mac that runs work"): when it did. Absent
     * otherwise.
     */
    carriedOn: z.strictObject({ at: z.number().int().nonnegative() }).optional(),
  }),
]);
export type ThisMac = z.infer<typeof thisMacSchema>;

/**
 * How joining another Mac with a pasted link went (docs/view.md). A refusal
 * names what happened, never the link: `not-a-link` text that is not one,
 * `kind` a link made for another user on that Mac, `used`, `expired` and
 * `unknown` (no open link has that code) as the other Mac answered,
 * `unreachable` nothing answered at its address, `not-that-mac` something
 * answered there that is not the Mac that made the link, and `other` any
 * other failure.
 */
export const joinOutcomeSchema = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({
    ok: z.literal(false),
    refused: z.enum([
      "not-a-link",
      "kind",
      "used",
      "expired",
      "unknown",
      "unreachable",
      "not-that-mac",
      "other",
    ]),
  }),
]);
export type JoinOutcome = z.infer<typeof joinOutcomeSchema>;
