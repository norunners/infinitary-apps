A home moving its first mate sends the record with `inf:home:pack` instead of one `inf:home:receive` per piece of each file.
One order carries many small files, up to `PLACED_COPY_CHUNK_BYTES` of bytes or `STANDBY_FILES_PER_ORDER` files, each with its size and SHA-256, or one piece of a larger file, its SHA-256 on the piece that ends it.
Its bytes may be compressed with zlib's deflate, which `deflated` says.
The manifest crosses as JSON lines, `home-move-manifest.jsonl`: a first line without the files, then one line per file.
A home moves only to a computer whose hello lists this change; an older computer is out of reach to a move, as one without `home-move` is.
