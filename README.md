# Fastest Phone Normalizer

[![make.fun](https://make.fun/badge/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984/Oksidasi13/phone-normalizer-01/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984/Oksidasi13/phone-normalizer-01/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984)

Entry for the make.fun bounty [Fastest Phone Normalizer](https://make.fun/bounty/u-hazel-marten-61-8892-fastest-phone-normalizer-bf083984).

Reads the single file in `/input` (`<id>.in`; directories may be
overridden with `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`) and writes
one answer per input line to `/output/<id>.out`: the number in E.164
form, or `INVALID`.

## How it works

`main.ts` is a one-line import of `impl.mjs`, so Node's TypeScript
type-stripping only sees that line; all the work is plain JavaScript
using only the Node standard library (`node:fs`).

The whole input is read once into a Buffer and scanned byte by byte —
no per-line strings, arrays, or regular expressions. For each line, in
one pass:

1. The first letter or `#` must start a well-formed extension
   (`x`, `ext`, `ext.`, `extension`, or `#`, then blanks, 1–6 digits,
   blanks); it is validated and dropped, anything else is `INVALID`.
2. Digits collect into a reused 64-byte array; spaces, tabs, `-`, `.`,
   `/`, and brackets are noise; a second `+`, a `+` after a digit, or
   any other character is `INVALID`.
3. The international prefix is resolved in the brief's order: `+`,
   `00`, `011`, a lone trunk `0` (`INVALID`), ten digits starting
   2–9 (North American national number), otherwise calling code plus
   national part.
4. The calling code is looked up in flat typed arrays indexed by the
   two- or three-digit code value (code `1` is a special case),
   encoding each of the 46 codes' trunk flag and allowed national
   lengths as a bitmask.
5. One trunk `0` is dropped where the table gives one (never for
   Italy, which keeps its `0`); the national number's length and
   first digit are checked against the mask.
6. The answer (`+`, calling code, national number, LF) is written
   straight into a preallocated output buffer.

## Run

```sh
node main.ts
```

with the input file in `/input` (or `MAKEFUN_INPUT_DIR`) and the
output directory at `/output` (or `MAKEFUN_OUTPUT_DIR`).

## License

MIT — see [LICENSE](LICENSE).
