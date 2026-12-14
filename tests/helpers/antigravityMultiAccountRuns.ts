import { runAntigravityMultiAccount } from "../../src/shared/providers";

// Antigravity's several-account path is off in every build and keeps its
// code and its tests: every test file starts with it on, and a test of the
// one-account state turns it off itself (src/shared/providers.ts,
// `antigravityMultiAccount`).
runAntigravityMultiAccount(true);
