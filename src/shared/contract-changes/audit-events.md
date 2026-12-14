# Audit events

`inf:work:browser-event` takes a new event kind, `audit`, with one audit event a task's browser heard on a computer that runs work (a page it opened or was refused, or a download's start or end), the name and account of that computer, and the managed collector address it already sent the event to, if any (docs/audit-stream.md).
The home sends it to its own administrator's managed collector, unless that is the same address.
A computer that runs work sends `audit` only to a home that lists this change, so an older home hears nothing, and the event reaches only that computer's own managed collector.
