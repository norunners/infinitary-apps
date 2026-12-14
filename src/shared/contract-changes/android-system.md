# An Android phone joins as a view

The device system words gain `android`, beside `ios` (`deviceSystemSchema`).
A device that says `system: "android"` in its pair request or its hello is a phone: the home lists it as a device that only controls and gives it every rule it gives an `ios` phone.
A home from before refuses a pair request that says `android` as malformed, which a phone reads as a computer that needs updating.
An Android phone app says `android` in a hello only to a home whose welcome lists `android-system` in `changes` or `laterChanges`, and says `ios` to one that does not.
A view whose hello does not list `android-system` reads `ios` for an Android phone in the device answers and pushes, since an older view reads the system word strictly.
The phone diagnostics hand-over (`inf:settings:sharing:phone`) takes the device kinds `android_phone` and `android_tablet` beside `iphone` and `ipad`; an Android phone sends them only to a home that lists `android-system`.
