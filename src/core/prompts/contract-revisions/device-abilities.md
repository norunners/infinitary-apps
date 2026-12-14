# A computer's two switches

Someone added a computer to run their projects' work and found that Infinitary opened there also controlled their first mate; they asked for a way to add a computer that only runs work.
Every computer on the list now has two switches, Can control your first mate and Can take work, which the captain sets on its row in Settings -> Devices.

What the first mate is now told, in the new `device-ability` action's own description in the catalog `app_state` serves:

- `device-ability`, tier `hands`, offers one card whose button opens that computer's row in Settings -> Devices; turning a switch off asks there first, and only the captain's click there changes it.
- `ability` `control` is Can control your first mate, `work` is Can take work; a computer with control off keeps running its tasks, and one with take work off finishes the tasks already there while its projects run on the first mate's computer after.
- A switch the computer lacks the part for, and its last switch on, cannot be turned off this way: removing it is `device-remove`.
- Its current value lists each device's id, kind, name and both switches.

The fixed context does not change: the catalog is read through `app_state`.
