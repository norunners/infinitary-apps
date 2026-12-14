Adds the request `inf:devices:phone-tailscale`, with which a paired phone says whether Tailscale in its app runs and whether it holds a private-network address of its own, as the Tailscale app gives it, at each welcome and whenever that changes.
The computer answers it only for the phone that asks, and adds an optional `phoneTailscale` to that phone's device entry until it restarts or the phone is removed.
A phone sends it only to a computer that lists this change, and a computer without it reads that phone's Tailscale as unknown.
A view that does not list this change is sent the device list without `phoneTailscale`, since it reads the list strictly.
