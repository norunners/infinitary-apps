import type { Provider } from "@earendil-works/pi-ai";

export const GOOGLE_AI_PLAN_PROVIDER_ID = "google-ai-plan";
export const GOOGLE_AI_ULTRA_PROVIDER_ID = "google-ai-ultra";

export const GOOGLE_AI_PLAN_PROVIDER_IDS = [
  GOOGLE_AI_PLAN_PROVIDER_ID,
  GOOGLE_AI_ULTRA_PROVIDER_ID,
] as const;

/**
 * Infinitary's own guards for Pi's Google AI plan providers (`google-ai-plan`
 * and `google-ai-ultra`): no sign-in and no models.
 *
 * Pi's coding agent adds built-in Google AI plan providers to every
 * ModelRuntime it creates, signed in through Pi's own Google OAuth client.
 * Infinitary must never offer a Google sign-in under another app's client,
 * so every runtime registers these in their place right after it is created.
 *
 * Removing Pi's provider does not work: unregisterProvider deletes only
 * registered overrides, and the runtime then composes the provider from its
 * built-ins again, Pi's client included. Only registerNativeProvider shadows
 * a built-in, so each guard is a registered provider, not a removal.
 *
 * Its key auth resolves nothing and has no login, so the provider never
 * reads signed in, and a login asks for a method it does not have.
 */
export function googleAiPlanGuard(providerId: string = GOOGLE_AI_PLAN_PROVIDER_ID): Provider {
  const unavailable = (): never => {
    // i18n-exempt: unreachable, the provider lists no model to stream
    throw new Error(`${providerId} serves no models.`);
  };
  return {
    id: providerId,
    name: providerId,
    auth: {
      apiKey: {
        name: providerId,
        resolve: () => Promise.resolve(undefined),
      },
    },
    getModels: () => [],
    stream: unavailable,
    streamSimple: unavailable,
  };
}

export function googleAiPlanGuards(): Provider[] {
  return GOOGLE_AI_PLAN_PROVIDER_IDS.map((providerId) => googleAiPlanGuard(providerId));
}
