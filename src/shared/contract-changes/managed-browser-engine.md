Adds the optional managed policy key `disableBuiltInBrowserEngine` to `ManagedPolicyValues` and `EffectivePolicy` (`docs/managed-policy.md`), carried by `inf:policy:get`, `inf:policy` and `inf:work:policy`.
An older side drops the key it does not know, so its view lists no row for it and its task browsers keep the built-in engine.
A newer side reads a report without the key as the key off.
Adds the read `inf:work:browser-policy`, which a computer that runs work asks before each of its task browsers opens: the home answers its own `disableBuiltInBrowserEngine`, which that computer combines with its own, true winning, and saves as the answer that stands while the home is out of reach.
A computer asks it only of a home that lists this change; an older computer never asks, so its task browsers keep the built-in engine until it updates.
