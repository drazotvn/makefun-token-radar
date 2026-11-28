# The sealed snapshot

This entry's program reads one input: the token-radar snapshot, a frozen
DefiLlama protocol record the house fetched once and sealed. The file itself
is not carried in this repository — it is the competition's input, not this
entry's work. When make.fun grades the entry, those same bytes are mounted
at `/input/snapshot.json`; the kit ships them as `input/snapshot.json`, and a
local run points `--input` at any copy whose digest matches the one below.

    sha256  42a71213519479f3a180cc5010cbbf6bd18a2447fa0ad29e4c5122b6c9184393
    bytes   247940
    source  DefiLlama https://api.llama.fi/protocols, fetched 2026-11-14T01:18:33.201Z
    as_of   2026-11-14
    floor   50000000 USD of TVL
    holds   758 protocols, 40 of them on the watchlist

Verify a copy before trusting a run against it:

    sha256sum snapshot.json

The digest it prints must be the one above; the program's outputs are
deterministic, so the same snapshot in gives the same board out, byte for
byte.
