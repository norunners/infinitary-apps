import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { Answers } from "./bridge";

/**
 * The fresh home's answers as a core with Antigravity's several-account path
 * on gives them. The fresh home boots outside any test file, so its core keeps
 * every build's answer, Antigravity kept to one account on agy's own sign-in
 * (`ProviderView.oneAccount`, src/shared/providers.ts `antigravityMultiAccount`);
 * a test of the kept several-account rows reads the provider list without it,
 * as the window reads only that field.
 */
export function severalAntigravityAccounts(home: Answers): Answers {
  const listed = home["inf:auth:providers"];
  if (!Array.isArray(listed)) throw new Error("The fresh home gave no provider list.");
  return {
    ...home,
    "inf:auth:providers": listed.map((provider) => {
      if (provider.id !== ANTIGRAVITY_PROVIDER_ID) return provider;
      const { oneAccount: _kept, ...several } = provider;
      return several;
    }),
  };
}
