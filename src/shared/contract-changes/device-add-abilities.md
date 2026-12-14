# What a computer can do, chosen as it is added

The request `inf:devices:invite` takes an optional `abilities`, `{ "control", "work" }` with at least one on, for a link of kind `mac` that is not a phone's; the home keeps it with the link, and a device that uses the link joins with no switch on that it turned off (docs/devices.md, "Choosing what it can do").
The request `inf:devices:add` takes the same optional `abilities` in its options, kept with the link it makes on that computer.
A link that grants one switch alone names it in the part `can`, `control` or `work`; a link that grants both has no such part and reads as before.
A computer that joins a link with a kind none of whose parts the link grants, such as one that only controls with a link that grants work only, is refused as `kind`.
The event `device_joined` may carry `can`, the one switch a computer that has both parts joined with alone.
A view whose home does not list this change refuses an add that carries `abilities` itself, saying to update Infinitary there; an older home's strict request would refuse it.
An older Infinitary that reads a link with `can` refuses it as damaged, and joins nothing.
A card's open effect on Devices may carry `addFormCan`, `control` or `work`, which opens + A computer with only that switch on; a view without the change opens Devices only.
The shell effect `inf:cards:act` answers carries `addFormCan` and `addressForm` through to the view, which before dropped them, so such a card opened Devices without the form.
The first mate's catalog action `device-invite` takes an optional `can`, `control` or `work`, with how link, command or address, whose card carries that open effect.
