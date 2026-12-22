// Fastest Phone Normalizer
//
// Reads the single file in /input (<id>.in), normalizes every line to
// E.164 form (or INVALID) following the seven steps of the brief, and
// writes the answers to /output/<id>.out.
//
// Speed notes:
//   - This code lives in impl.mjs, imported by a one-line main.ts, so
//     Node's TypeScript type-stripping only ever sees that one line.
//   - The whole input is read once into a Buffer and scanned byte by
//     byte; no per-line strings, arrays, or regexes are allocated.
//   - Digits of the current line collect in a reused 64-byte array.
//   - Calling-code lookup is two flat typed arrays indexed by the
//     two- or three-digit code value, built once from the table below.
//   - Answers are written straight into a preallocated output buffer
//     that only grows if a test is unusually INVALID-heavy.

import { readFileSync, writeFileSync, readdirSync } from "node:fs";

// ---------------------------------------------------------------------
// The table: 46 calling codes.
// Each row is [calling code, trunk prefix is 0 ? 1 : 0, ...lengths]
// where lengths are the allowed national-number lengths in digits.
// ---------------------------------------------------------------------

const TABLE = [
  [1, 0, 10], // North American plan
  [20, 1, 8, 9, 10], // Egypt
  [27, 1, 9], // South Africa
  [30, 0, 10], // Greece
  [31, 1, 9], // Netherlands
  [32, 1, 8, 9], // Belgium
  [33, 1, 9], // France
  [34, 0, 9], // Spain
  [39, 0, 6, 7, 8, 9, 10, 11], // Italy (national number may begin with 0)
  [40, 1, 9], // Romania
  [41, 1, 9], // Switzerland
  [44, 1, 9, 10], // United Kingdom
  [45, 0, 8], // Denmark
  [46, 1, 7, 8, 9], // Sweden
  [47, 0, 8], // Norway
  [48, 0, 9], // Poland
  [49, 1, 6, 7, 8, 9, 10, 11], // Germany
  [51, 1, 8, 9], // Peru
  [52, 0, 10], // Mexico
  [55, 1, 10, 11], // Brazil
  [56, 0, 9], // Chile
  [60, 1, 8, 9, 10], // Malaysia
  [61, 1, 9], // Australia
  [64, 1, 8, 9, 10], // New Zealand
  [65, 0, 8], // Singapore
  [66, 1, 8, 9], // Thailand
  [81, 1, 9, 10], // Japan
  [82, 1, 8, 9, 10], // South Korea
  [84, 1, 9, 10], // Vietnam
  [86, 1, 10, 11], // China
  [90, 1, 10], // Turkey
  [91, 1, 10], // India
  [92, 1, 9, 10], // Pakistan
  [94, 1, 9], // Sri Lanka
  [212, 1, 9], // Morocco
  [234, 1, 8, 10], // Nigeria
  [254, 1, 9], // Kenya
  [351, 0, 9], // Portugal
  [353, 1, 7, 8, 9], // Ireland
  [380, 1, 9], // Ukraine
  [420, 0, 9], // Czechia
  [852, 0, 8], // Hong Kong
  [886, 1, 8, 9], // Taiwan
  [966, 1, 9], // Saudi Arabia
  [971, 1, 8, 9], // United Arab Emirates
  [972, 1, 8, 9], // Israel
];

// Flat lookup tables. maskX[code] has bit L set when a national number
// of L digits is allowed, and bit 15 set when the country drops one
// leading trunk 0; zero means the code is not in the table.
const mask2 = new Uint16Array(100);
const mask3 = new Uint16Array(1000);

for (const row of TABLE) {
  const code = row[0];
  let mask = row[1] << 15;
  for (let i = 2; i < row.length; i++) mask |= 1 << row[i];
  if (code >= 100) {
    mask3[code] = mask;
  } else if (code >= 10) {
    mask2[code] = mask;
  }
  // Code 1 is handled as a special case in the scan below.
}

// ---------------------------------------------------------------------
// Input / output paths
// ---------------------------------------------------------------------

// The grader mounts /input and /output and also names them in these
// variables; grade-local's process driver hands over local directories
// through the variables alone, so they take precedence.
const inputDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const name = readdirSync(inputDir)[0];
const inputPath = inputDir + "/" + name;
const id = name.endsWith(".in") ? name.slice(0, -3) : name;
const outputPath = outputDir + "/" + id + ".out";

const buf = readFileSync(inputPath);
const bufLen = buf.length;

// Output buffer. An answer is at most 16 bytes ("+" + 3-digit code +
// 11-digit national number + LF, or "INVALID\n"), and answers are
// normally no longer than their input lines, so start near the input
// size and grow only when a line would not fit.
let out = new Uint8Array(bufLen + 65536);
let op = 0;

function ensureRoom() {
  if (op + 16 > out.length) {
    const bigger = new Uint8Array(out.length * 2);
    bigger.set(out);
    out = bigger;
  }
}

function writeInvalid() {
  ensureRoom();
  out[op++] = 73; // I
  out[op++] = 78; // N
  out[op++] = 86; // V
  out[op++] = 65; // A
  out[op++] = 76; // L
  out[op++] = 73; // I
  out[op++] = 68; // D
  out[op++] = 10; // LF
}

// ---------------------------------------------------------------------
// Step 1 helper: is the tail starting at buf[i] (a letter or '#', the
// first such character of the line) a well-formed extension?
// Form: marker, blanks, 1-6 digits, blanks, end of line.
// Markers: x, ext, ext., extension, #  (letters in any case).
// ---------------------------------------------------------------------

function isExtension(i, end) {
  const c = buf[i];
  let j;
  if (c === 35) {
    // '#'
    j = i + 1;
  } else {
    const lower = c | 32;
    if (lower === 120) {
      // 'x'
      j = i + 1;
    } else if (lower === 101) {
      // 'e': must continue "xt", then optionally "." or "ension"
      if (i + 2 >= end) return false;
      if ((buf[i + 1] | 32) !== 120) return false; // x
      if ((buf[i + 2] | 32) !== 116) return false; // t
      j = i + 3;
      if (j < end && buf[j] === 46) {
        j++; // "ext."
      } else if (
        j + 5 < end &&
        (buf[j] | 32) === 101 && // e
        (buf[j + 1] | 32) === 110 && // n
        (buf[j + 2] | 32) === 115 && // s
        (buf[j + 3] | 32) === 105 && // i
        (buf[j + 4] | 32) === 111 && // o
        (buf[j + 5] | 32) === 110 // n
      ) {
        j += 6; // "extension"
      }
    } else {
      return false;
    }
  }
  // Blanks, then 1 to 6 digits, then blanks, then the end.
  while (j < end && (buf[j] === 32 || buf[j] === 9)) j++;
  let digits = 0;
  while (j < end && buf[j] >= 48 && buf[j] <= 57) {
    j++;
    if (++digits > 6) return false; // a seventh digit settles it
  }
  if (digits === 0) return false;
  while (j < end && (buf[j] === 32 || buf[j] === 9)) j++;
  return j === end;
}

// ---------------------------------------------------------------------
// Main scan: one line at a time, steps 1-7 in a single pass.
// ---------------------------------------------------------------------

const digs = new Uint8Array(64); // digits of the current line

let pos = 0;
while (pos < bufLen) {
  let lineEnd = buf.indexOf(10, pos);
  if (lineEnd === -1) lineEnd = bufLen;
  let end = lineEnd;
  if (end > pos && buf[end - 1] === 13) end--; // CR of a CR LF ending

  // Steps 1 and 2: scan the number part, collecting digits. The first
  // letter or '#' starts the extension tail, which is validated and
  // dropped. Noise (space, tab, - . / ( )) is skipped. A second '+',
  // a '+' after a digit, or any other character invalidates the line.
  let n = 0; // digit count
  let plus = false;
  let bad = false;
  for (let i = pos; i < end; i++) {
    const c = buf[i];
    if (c >= 48 && c <= 57) {
      digs[n++] = c - 48;
    } else if (
      c === 32 || // space
      c === 9 || // tab
      c === 45 || // -
      c === 46 || // .
      c === 47 || // /
      c === 40 || // (
      c === 41 // )
    ) {
      // noise: removed wherever it stands
    } else if (c === 43) {
      // '+': a second one, or one after a digit, settles the line.
      if (plus || n > 0) {
        bad = true;
        break;
      }
      plus = true;
    } else if (c === 35 || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      // First letter or '#': the rest of the line must be an extension.
      if (!isExtension(i, end)) bad = true;
      break;
    } else {
      // Any other character settles the line as INVALID.
      bad = true;
      break;
    }
  }

  if (bad || n === 0) {
    writeInvalid();
    pos = lineEnd + 1;
    continue;
  }

  // Step 3: the international prefix. `start` ends up at the first
  // digit of the calling code, unless the line is settled here.
  let start = 0;
  if (!plus) {
    if (digs[0] === 0) {
      if (n >= 2 && digs[1] === 0) {
        start = 2; // 00 prefix
      } else if (n >= 3 && digs[1] === 1 && digs[2] === 1) {
        start = 3; // 011 prefix
      } else {
        writeInvalid(); // trunk 0 naming no country
        pos = lineEnd + 1;
        continue;
      }
    } else if (n === 10 && digs[0] >= 2) {
      // Ten digits, first 2-9: a North American national number.
      ensureRoom();
      out[op++] = 43; // +
      out[op++] = 49; // 1
      for (let i = 0; i < 10; i++) out[op++] = digs[i] + 48;
      out[op++] = 10;
      pos = lineEnd + 1;
      continue;
    }
    // Anything else: read as calling code + national part, as if a
    // '+' stood in front (start stays 0).
  }

  // Step 4: the calling code. No code in the table begins with
  // another, so at most one of the 1/2/3-digit readings can fit.
  const avail = n - start;
  let codeLen = 0;
  let mask = 0;
  let trunk = 0;
  let italy = false;
  if (avail >= 1 && digs[start] === 1) {
    codeLen = 1;
    mask = 1 << 10;
  } else if (avail >= 2) {
    const code2 = digs[start] * 10 + digs[start + 1];
    mask = mask2[code2];
    if (mask !== 0) {
      codeLen = 2;
      trunk = mask >> 15;
      italy = code2 === 39;
    } else if (avail >= 3) {
      const code3 = code2 * 10 + digs[start + 2];
      mask = mask3[code3];
      if (mask !== 0) {
        codeLen = 3;
        trunk = mask >> 15;
      }
    }
  }
  if (codeLen === 0) {
    writeInvalid();
    pos = lineEnd + 1;
    continue;
  }

  // Step 5: drop one trunk 0 where the table gives one.
  let natStart = start + codeLen;
  if (trunk === 1 && natStart < n && digs[natStart] === 0) natStart++;

  // Step 6: the national number's length and first digit.
  const natLen = n - natStart;
  if (
    natLen === 0 ||
    natLen > 11 || // longest allowed; also keeps 1 << natLen honest
    (mask & (1 << natLen)) === 0 ||
    (digs[natStart] === 0 && !italy) ||
    (codeLen === 1 && digs[natStart] < 2)
  ) {
    writeInvalid();
    pos = lineEnd + 1;
    continue;
  }

  // Step 7: '+' + calling code + national number. The code digits and
  // the national digits are contiguous unless a trunk 0 was dropped
  // between them.
  ensureRoom();
  out[op++] = 43; // +
  for (let i = start; i < start + codeLen; i++) out[op++] = digs[i] + 48;
  for (let i = natStart; i < n; i++) out[op++] = digs[i] + 48;
  out[op++] = 10;

  pos = lineEnd + 1;
}

writeFileSync(outputPath, out.subarray(0, op));
