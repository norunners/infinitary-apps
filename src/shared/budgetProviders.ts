import { isCustomApiProvider } from "./customApi";
import { BEDROCK_PROVIDER_ID } from "./providers";

/**
 * OpenRouter: the one provider whose models this Mac's quota catalog lists
 * only while one of its accounts has a spending budget.
 */
export const OPENROUTER_PROVIDER_ID = "openrouter";

/** The accounts that take a budget: billed by use, with no allowance Infinitary reads. */
export function takesBudget(providerId: string): boolean {
  return (
    isCustomApiProvider(providerId) ||
    providerId === OPENROUTER_PROVIDER_ID ||
    providerId === BEDROCK_PROVIDER_ID
  );
}
