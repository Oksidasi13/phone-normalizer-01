// Phone normalizer, byte-at-a-time edition.
// One pass over the input buffer; digits of the current
// line live in a tiny scratch array, answers go straight
// into a growable output buffer. No per-line strings.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";

// Country data packed as words: code, then t when a trunk
// zero may be dropped or n when it may not, then the
// allowed national lengths joined by dots.
const PACKED =
  "1n10 20t8.9.10 27t9 30n10 31t9 32t8.9 33t9 34n9 " +
  "39n6.7.8.9.10.11 40t9 41t9 44t9.10 45n8 46t7.8.9 " +
  "47n8 48n9 49t6.7.8.9.10.11 51t8.9 52n10 55t10.11 " +
  "56n9 60t8.9.10 61t9 64t8.9.10 65n8 66t8.9 81t9.10 " +
  "82t8.9.10 84t9.10 86t10.11 90t10 91t10 92t9.10 " +
  "94t9 212t9 234t8.10 254t9 351n9 353t7.8.9 380t9 " +
  "420n9 852n8 886t8.9 966t9 971t8.9 972t8.9";

// Lookup by numeric calling code (codes run 1..972).
// trunkOf[c] is -1 when c is not a known code, else
// 1 when a leading trunk zero drops and 0 when not.
// lenBits[c] has bit L set when length L is allowed.
const trunkOf = new Int8Array(1000).fill(-1);
const lenBits = new Int32Array(1000);

// Unpack the table once at startup. Words are split on
// spaces; inside a word, digits before the t/n letter
// form the code and dotted numbers after it are lengths.
for (const word of PACKED.split(" ")) {
  let cut = 0;
  while (word.charCodeAt(cut) >= 48 && word.charCodeAt(cut) <= 57) {
    cut++;
  }
  const code = Number(word.slice(0, cut));
  trunkOf[code] = word[cut] === "t" ? 1 : 0;
  let bits = 0;
  for (const part of word.slice(cut + 1).split(".")) {
    bits |= 1 << Number(part);
  }
  lenBits[code] = bits;
}

// Where the grader (or a local run) put the files.
const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";

// The input directory holds exactly one .in file.
let inName = "";
for (const name of readdirSync(inDir)) {
  if (name.endsWith(".in")) {
    inName = name;
    break;
  }
}
const slash = (dir) => (dir.endsWith("/") ? dir : dir + "/");
const raw = readFileSync(slash(inDir) + inName);
const outName = inName.slice(0, -3) + ".out";

// Answer buffer. Twice the input is plenty for ordinary
// lines; the guard in the main loop grows it for inputs
// made of many near-empty lines.
let answer = Buffer.allocUnsafe(raw.length * 2 + 256);
let used = 0;

// Scratch for the digits of one line (a line holds at
// most 64 characters, so 64 slots always suffice).
const dig = new Uint8Array(64);

// Append the INVALID verdict plus its line feed.
function verdictBad() {
  answer[used++] = 73; // I
  answer[used++] = 78; // N
  answer[used++] = 86; // V
  answer[used++] = 65; // A
  answer[used++] = 76; // L
  answer[used++] = 73; // I
  answer[used++] = 68; // D
  answer[used++] = 10; // LF
}

// Append dig[from..to) as ASCII digit characters.
function emitDigits(from, to) {
  for (let k = from; k < to; k++) {
    answer[used++] = dig[k] + 48;
  }
}

// Lowercase one ASCII letter byte (others pass through
// changed, but callers only feed letters here).
function lower(byte) {
  return byte | 32;
}

// Check a tail that starts at raw[at] (a letter or #)
// and runs to raw[end - 1]. A good tail is a marker,
// optional blanks, 1..6 digits, optional blanks, end.
// Returns true only for that exact shape.
function tailIsExtension(at, end) {
  const first = raw[at];
  let p;
  if (first === 35) {
    p = at + 1; // the # marker
  } else if (lower(first) === 120) {
    p = at + 1; // the x marker
  } else if (lower(first) === 101) {
    // Starts with e: only ext, ext. or extension qualify.
    if (at + 2 >= end) return false;
    if (lower(raw[at + 1]) !== 120) return false;
    if (lower(raw[at + 2]) !== 116) return false;
    p = afterExt(at, end);
    if (p < 0) return false;
  } else {
    return false;
  }
  return extensionDigits(p, end);
}

// raw[at..at+2] already reads ext in some letter case.
// Decide how much of the marker follows: a dot makes
// ext., the letters ension make extension, anything
// else leaves plain ext and lets the digit check judge
// what follows. Returns the index past the marker.
function afterExt(at, end) {
  const rest = "ension";
  let matched = 0;
  while (matched < 6 && at + 3 + matched < end) {
    if (lower(raw[at + 3 + matched]) !== rest.charCodeAt(matched)) {
      break;
    }
    matched++;
  }
  if (matched === 6) {
    return at + 9; // extension
  }
  if (at + 3 < end && raw[at + 3] === 46) {
    return at + 4; // ext. with its dot
  }
  return at + 3; // plain ext
}

// After a marker: blanks, then 1..6 digits, then
// blanks, then the line must be over.
function extensionDigits(p, end) {
  while (p < end && (raw[p] === 32 || raw[p] === 9)) p++;
  let count = 0;
  while (p < end && raw[p] >= 48 && raw[p] <= 57) {
    p++;
    count++;
  }
  if (count === 0 || count > 6) return false;
  while (p < end && (raw[p] === 32 || raw[p] === 9)) p++;
  return p === end;
}

// Main sweep: walk line by line through the buffer.
// A trailing LF ends the last line without starting a
// new one; a final line without LF still counts.
let pos = 0;
const total = raw.length;
while (pos < total) {
  let lineEnd = pos;
  while (lineEnd < total && raw[lineEnd] !== 10) lineEnd++;
  // lineEnd sits on the LF, or at total for a last line
  // with no LF. A CR just before an LF is line ending,
  // not content, so the content stops one byte sooner.
  let contentEnd = lineEnd;
  if (lineEnd < total && contentEnd > pos && raw[contentEnd - 1] === 13) {
    contentEnd--;
  }
  // Keep room for the longest possible answer line.
  if (used + 32 > answer.length) {
    const bigger = Buffer.allocUnsafe(answer.length * 2 + 256);
    answer.copy(bigger, 0, 0, used);
    answer = bigger;
  }
  judgeLine(pos, contentEnd);
  pos = lineEnd + 1;
}

// Hand the finished answers to the output directory.
writeFileSync(slash(outDir) + outName, answer.subarray(0, used));

// Read one line, raw[start..end), and append its answer.
// First the characters are sorted: digits are kept, one
// leading-ish plus is noted, noise is skipped, and the
// first letter or # hands the rest to the tail check.
function judgeLine(start, end) {
  let ndig = 0;
  let plus = false;
  let ok = true;
  let i = start;
  while (i < end) {
    const b = raw[i];
    if (b >= 48 && b <= 57) {
      dig[ndig++] = b - 48;
      i++;
    } else if (b === 43) {
      // A plus is welcome only once, before any digit.
      if (plus || ndig > 0) ok = false;
      plus = true;
      i++;
    } else if (
      b === 32 || b === 9 || b === 45 || b === 46 ||
      b === 47 || b === 40 || b === 41
    ) {
      i++; // space, tab, hyphen, dot, slash, brackets
    } else if (b === 35 || (b >= 65 && b <= 90) || (b >= 97 && b <= 122)) {
      // Letter or #: the tail must be an extension.
      if (!tailIsExtension(i, end)) ok = false;
      i = end;
    } else {
      ok = false; // any other character sinks the line
      i = end;
    }
  }
  if (!ok || ndig === 0) {
    verdictBad();
    return;
  }
  settle(ndig, plus);
}

// The digits are clean; now decide what they mean.
// Exactly one prefix reading applies, in this order:
// plus, then 00, then 011, then a bare trunk zero
// (hopeless), then ten digits as a North American
// national number, else code-plus-national as-is.
function settle(ndig, plus) {
  let at = 0; // index where the calling code begins
  if (plus) {
    at = 0;
  } else if (ndig >= 2 && dig[0] === 0 && dig[1] === 0) {
    at = 2; // 00 stands in for the plus
  } else if (ndig >= 3 && dig[0] === 0 && dig[1] === 1 && dig[2] === 1) {
    at = 3; // 011 does the same
  } else if (dig[0] === 0) {
    verdictBad(); // trunk zero, country unnamed
    return;
  } else if (ndig === 10 && dig[0] >= 2) {
    // North American national number: answer is +1
    // followed by the ten digits themselves.
    answer[used++] = 43;
    answer[used++] = 49;
    emitDigits(0, 10);
    answer[used++] = 10;
    return;
  }
  byCallingCode(at, ndig);
}

// Match the calling code at dig[at]. No known code is
// a prefix of another, so trying one, two, then three
// digits and taking the first hit is unambiguous.
function byCallingCode(at, ndig) {
  let code = -1;
  let width = 0;
  // No calling code opens with zero; without this guard
  // the numeric lookup would read 044 as code 44 and let
  // a doubled prefix slip through as a valid number.
  if (at < ndig && dig[at] === 0) {
    verdictBad();
    return;
  }
  if (at < ndig && trunkOf[dig[at]] >= 0) {
    code = dig[at];
    width = 1;
  } else if (at + 1 < ndig) {
    const two = dig[at] * 10 + dig[at + 1];
    if (trunkOf[two] >= 0) {
      code = two;
      width = 2;
    } else if (at + 2 < ndig) {
      const three = two * 10 + dig[at + 2];
      if (trunkOf[three] >= 0) {
        code = three;
        width = 3;
      }
    }
  }
  if (code < 0) {
    verdictBad(); // calling code outside the table
    return;
  }
  nationalPart(at, width, code, ndig);
}

// What follows the code is the national part. Drop one
// trunk zero where the country has one, then hold the
// remainder to the country's allowed lengths and to
// the rule for its first digit.
function nationalPart(at, width, code, ndig) {
  let nat = at + width;
  if (trunkOf[code] === 1 && nat < ndig && dig[nat] === 0) {
    nat++; // the single trunk zero goes away
  }
  const natLen = ndig - nat;
  if (natLen <= 0 || natLen > 11) {
    verdictBad();
    return;
  }
  if ((lenBits[code] & (1 << natLen)) === 0) {
    verdictBad(); // length the country never uses
    return;
  }
  if (code === 1) {
    // North American numbers open with 2..9.
    if (dig[nat] < 2) {
      verdictBad();
      return;
    }
  } else if (code !== 39 && dig[nat] === 0) {
    // Italy alone keeps a leading zero; elsewhere a
    // zero here means the number is malformed.
    verdictBad();
    return;
  }
  writeAnswer(at, width, nat, ndig);
}

// Emit plus, the calling-code digits, then the national
// digits. The two runs are separate because a dropped
// trunk zero may sit between them in the scratch array.
function writeAnswer(at, width, nat, ndig) {
  answer[used++] = 43; // the plus of E.164
  emitDigits(at, at + width);
  emitDigits(nat, ndig);
  answer[used++] = 10; // LF
}

// Notes on choices, for whoever reads this next:
// - The extension is judged where it stands, at the
//   first letter or #, so a word anywhere in the line
//   turns the whole tail into a failed extension.
// - Noise is dropped wherever it appears; brackets
//   never need to pair up, and a bracketed zero after
//   the code is just the trunk zero with decoration.
// - Only one international prefix is consumed. After
//   a plus, 00 or 011, the next digits must name a
//   country in the table, so doubled prefixes fail
//   at the calling-code lookup or the length check.
// - Ten bare digits starting 2..9 are North American
//   even when their opening digits spell some other
//   country's code; that reading is tried before the
//   calling-code reading, never as a fallback.
// - Lengths are a set, not a range: Nigeria allows
//   eight or ten digits, and nine is refused.

// Performance shape: the file is read once, scanned
// once, and written once. The hot loop touches bytes
// and small typed arrays only; the sole string work
// is unpacking the country table and naming files,
// both done before the sweep begins. Output growth
// is the one branch that can allocate mid-run, and
// it triggers only on inputs of near-empty lines,
// where each answer is far longer than its line.
// Determinism is plain: same bytes in, same bytes
// out, with no clock, randomness, or environment
// input beyond the two directory variables.
