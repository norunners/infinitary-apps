import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { ReasoningCapabilities } from "@shared/modelSlots";
import type { CatalogReader, ServedModel } from "../models/servedModels";
import { isOfferedAntigravityModel, type OfferedModel } from "./acpReading";

/**
 * Infinitary's shipped Antigravity catalog (docs/model-lists.md): what an
 * Antigravity account serves until a session, the sign-in or the offer check
 * has named the models the program offers this sign-in, and again whenever
 * that list is not in hand. Gemini models only (INF-3776, kept by INF-7957): Google's
 * ACP page offers its other models only to the editors it lists. The program names a model by its family in its model
 * choice and sets the thinking level apart, so ids carry no level.
 *
 * The program asks Google which models a sign-in may use, whatever its own
 * version, so this names the model choice of its recorded answer
 * (`tests/fixtures/antigravity/session-new.json`). A model Google stops
 * offering is refused at the account's first session, which then hands
 * over the program's own list; replace the fixture with the program's new
 * answer and this list with its model.
 */
export const ANTIGRAVITY_MODELS: ReadonlyArray<{ id: string; name: string }> = [
  // i18n-exempt: a model's own name
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
];

/** Availability contributed by a connected Antigravity account, each model by its name. */
export function antigravityAvailableModels(): { provider: string; id: string; name: string }[] {
  return ANTIGRAVITY_MODELS.map((model) => ({
    provider: ANTIGRAVITY_PROVIDER_ID,
    id: model.id,
    name: model.name,
  }));
}

/**
 * The thinking levels an Antigravity crewmate opens at: the program offers
 * Low, Medium and High as its own choice beside the model, and the session
 * picks among what it offers when it opens (`openingThinking`).
 */
export function antigravityReasoningCapabilities(): ReasoningCapabilities {
  return { levels: ["low", "medium", "high"] };
}

/**
 * The models the program last offered each account, Gemini only. A session
 * hands them over when its conversation opens, as do the sign-in and the
 * background offer check, which open a session with no prompt
 * (`AntigravityAuthBackend.login`, `AntigravityHome.checkOffers`), so the
 * list is the program's own answer on that sign-in
 * (docs/antigravity-client.md, "The model list").
 */
export class AntigravityOffers {
  private readonly offered = new Map<string, ServedModel[]>();
  private readonly heard = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Keeps what a session saw; true when it changed what the account offers. */
  note(accountId: string, models: readonly OfferedModel[]): boolean {
    const gemini = models
      .filter(isOfferedAntigravityModel)
      .map((model) => ({ id: model.id, name: model.name }));
    if (gemini.length === 0) return false;
    this.heard.set(accountId, this.now());
    const before = this.offered.get(accountId);
    if (before && sameModels(before, gemini)) return false;
    this.offered.set(accountId, gemini);
    return true;
  }

  /** When the program last named this account's offers, changed or not. */
  heardAt(accountId: string): number | undefined {
    return this.heard.get(accountId);
  }

  /** The runtime read: the last list a session named, else nothing to read yet. */
  reader(): CatalogReader {
    return async ({ accountId }) => {
      const models = this.offered.get(accountId);
      return models ? { status: "ok", models: [...models] } : { status: "skipped" };
    };
  }
}

function sameModels(a: readonly ServedModel[], b: readonly ServedModel[]): boolean {
  return a.length === b.length && a.every((model, index) => model.id === b[index]?.id);
}
