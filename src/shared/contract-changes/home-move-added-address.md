A destination advertising `home-move-added-address` accepts a checked address in the move manifest.
The Ready and Move now requests accept an optional third argument, the address, after the leave choice. Ready reports whether it answered with the destination’s joined key, answered with another key, or did not answer.
The old home checks the address again before stopping, then names it and the old home’s new device ID in the manifest.
The destination keeps it as an added address before starting and answers with it first; the move grant and `inf:home:moved` carry that order.
An older destination does not advertise the change, so the Ready list omits the address action and the move sends no checked address.
