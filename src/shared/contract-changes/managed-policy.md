Adds an administrator's policy for each computer (`docs/managed-policy.md`): the read `inf:policy:get`, the push `inf:policy`, both carrying the first mate's computer's `ManagedPolicy`, and the work request `inf:work:policy`, by which a computer that runs work says its own.
An older view never asks the read and ignores the push, so it shows no rows Set by your organization.
A computer that runs work says its policy only to a home that lists this change; an older computer says nothing, and a task there reads its home's policy alone.
