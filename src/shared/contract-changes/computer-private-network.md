Adds an optional second argument to `inf:work:tailscale` and `inf:view:tailscale`, `{ privateNetwork }`, saying whether the computer holds a private-network address of its own, as the Tailscale app gives it, and an optional `privateNetwork: true` on each `inf:devices:tailscale:devices` entry.
A computer sends the second argument only to a home that lists this change, since an older home reads the argument list strictly.
An older view ignores `privateNetwork` on the entries, and Settings -> Devices there does not count that computer on Tailscale through the Tailscale app.
