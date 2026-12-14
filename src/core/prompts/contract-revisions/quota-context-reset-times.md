# Local allowance reset times

The first mate’s dynamic quota line names the limiting future reset of each measured, exhausted account.
When several spent windows bound the allowance, it uses the latest known future reset among those windows.
The timestamp is an absolute local date and time with a short zone name, not a countdown or a relative day.
The `spent-start` and `provider-cut-off` wakes use the same format for their known allowance resets.
If the runtime cannot read the zone, the timestamp keeps the exact instant in UTC ISO format.
The fixed prompt, tool surface and typed wake facts do not change.
