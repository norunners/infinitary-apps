# A phone hands its crew scene's settled level

The phone diagnostics hand-over (`inf:settings:sharing:phone`) takes a new event, `ios_scene_level`, whose data carries the device kind and `level`, one of `full`, `light` or `lean`.
Only that event carries `level`, and it always does; every other phone event's data stays the device kind alone.
A home from before refuses the event's name as malformed, so the Android phone app sends it only to a home that lists `phone-scene-level`, and `android-system` for its device kind.
The iPhone app sends no such event.
