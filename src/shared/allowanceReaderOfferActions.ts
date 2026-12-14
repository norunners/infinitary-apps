import { z } from "zod";
import type { ActionLine } from "./actions";
import { type AllowanceReaderOffers, allowanceReaderOfferStateSchema } from "./allowanceReader";

/**
 * The first mate's offer to have a crewmate write an allowance reader
 * (docs/quota.md, "Offering a reader"): its own record, by account id, of
 * what it offered and how the captain answered. When to offer is the first
 * mate's judgment, told on its allowance line (`READER_OFFER_WHEN`) and
 * timed by the captain's approved answer (INF-8894: on the first refusal for
 * the limit, and when asked about limits); the host keeps only the typed
 * state. Saving a reader stays the
 * person's Save in the sheet.
 */
export const allowanceReaderOfferLines = {
  "allowance-reader-offer": {
    area: "intelligence",
    tier: "judgment",
    change: "inf:accounts:allowance-reader-offer",
    current: "inf:accounts:allowance-reader-offers",
    value: z.strictObject({
      accountId: z.string().min(1).max(256),
      state: allowanceReaderOfferStateSchema,
    }),
    // i18n-exempt: served to the first mate, a model, never shown
    line: 'Keep your offer to have a crewmate write an allowance reader for an account your allowance line lists as not measured with no allowance reader (Claude Code access or a custom connection with a token command), by its account id: offered when your card goes up, started when the captain chooses Start, declined when they choose Not now. When to offer is on your allowance line. The card names the account as Settings does — for Claude Code access, Claude and the label after claude/ on your allowance line; for a custom connection, its label after / — never by its account id or fm-custom- id alone, says a reader lets Infinitary measure what is left so routing can rank it, and has Start beside Not now. On Start, start an answer crewmate on the computer that holds the account, the one your allowance line names after its subject (runs_on_ask; none named is this computer), to find how that hub reports allowance left; write a command that prints {"windows":[{"id":"seven_day","left_percent":62,"resets_at":"<ISO time>","window_seconds":604800}]}, ids five_hour, seven_day, seven_day_opus, seven_day_sonnet or monthly where they fit; keep a script longer than one command line in the kept folder infinitary-stops-axi keep answers, with the command as its check; keep a key where the account\'s token command keeps its own, never in the command, since a reader runs with no task and reaches no Secrets; run it from that computer\'s home folder within 60 seconds; and show the reading and the whole command in its card body, with an open subscriptions button whose reader_account and reader_command fill the account\'s reader field in Settings (the reader sheet for Claude Code access, or Edit for a custom connection), which only the captain\'s Save sets; the body keeps the command once the card closes. When the hub reports no allowance it says so and sets nothing. show-settings with item reader:<account id> opens it.',
    toRequest: (v) => [v.accountId, v.state],
    readValue: (current) => ({ offers: current as AllowanceReaderOffers }),
    // Each kept offer is the first mate's act, stamped with its own time.
    trailOf: ([accountId, state]) => ({ accountId, state }),
    // i18n-exempt: the first mate's feed line words, as other lines' done
    done: (v) => `kept the allowance reader offer for ${String(v.accountId)} as ${String(v.state)}`,
  },
} as const satisfies Record<string, ActionLine>;
