# The line-wait wake names the line's own room

INF-11501's checked fix 2, picked by the captain from the past day's bottleneck review: at one jam the line-wait wake showed 16.8 GB free on the waiting computer while its line had 2.5 GB for the first waiting run's 12.6 GB ask, and the first mate started an investigation from the sampled number.
The wake's facts drop `sourceRoom`, the sampled room, and carry `lineRoom` instead: the first waiting run's hold, task key and ask beside the room the line last compared that ask against, after what running runs reserve. It is present only when the line compared room for that run.
The wake gains one sentence, served only when `lineRoom` is present: lineRoom is the room this computer's line compares its first waiting run's ask against, after what running runs reserve; name that room beside that ask, never a sampled reading of free memory.
Its home is the `line-wait` wake. The fixed context is unchanged, since a wake is not part of it.
