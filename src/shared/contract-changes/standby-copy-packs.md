A home taking a full copy sends the files the copy lacks with `inf:standby:pack` instead of one `inf:standby:piece` per piece of each file.
One order carries many small files, up to `PLACED_COPY_CHUNK_BYTES` of bytes or `STANDBY_FILES_PER_ORDER` files, each with its size and SHA-256, or one piece of a larger blob at its offset.
Its bytes may be compressed with zlib's deflate, which `deflated` says.
The copy keeps each file as a blob by its hash, as a piece order's blob, and refuses the whole order when one file did not arrive whole.
A home asks it only of a computer whose hello lists this change; a computer from before still takes its full copy with `inf:standby:piece`.
