# A computer joins as one that only controls

The pair request takes an optional `controls: true`: the computer already hosts its own first mate, or runs work for another, and joins as one that only controls, whatever the link was made for (docs/devices.md, "A computer that only controls").
A home with the change lists it as a computer that controls, kind `view`, with no work set up for it.
A home from before refuses the request as `malformed` before spending the link, since its pair request is strict; the computer then asks again without the field, joins as the link's kind as before, and sets no work up for that first mate.
