// A fast drop-in for makefun-diff 1.0.0: run(input) answers exactly as
// the reference does, for every { old, new }.
//
// The reference walks Myers's search with a heap object per diagonal
// and per step, and compares lines as strings at every snake step.
// This version does the same search, with the same candidate rules
// and the same tie-break, but on integers: each distinct line of the
// case is interned once into a small id, so every comparison inside
// the search is one integer compare, and the search state is a plain
// array of Int32Array V rows (one per edit distance) instead of
// objects. The backtrack inverts the forward choice with the same
// can-delete / can-insert tests, so the edit script it rebuilds is
// the first path the forward search reaches the ends with — the
// reference's script, not merely a shortest one. The patch is then
// rebuilt from that script with the reference's hunk rules.
//
// Nothing here reads the clock, randomness, the locale or the
// environment, and nothing is kept from one case to the next: the
// interning map is fresh per run() call, so the answer is a pure
// function of the input.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Split a text into its lines (each keeping its "\n", except a bare
 *  last line), interning each line into `map` and appending its id
 *  to `ids` and the line itself to `strs`. */
function splitLines(text, map, ids, strs) {
  let start = 0;
  const len = text.length;
  while (start < len) {
    const idx = text.indexOf('\n', start);
    let line;
    if (idx === -1) {
      line = text.slice(start);
      start = len;
    } else {
      line = text.slice(start, idx + 1);
      start = idx + 1;
    }
    strs.push(line);
    let id = map.get(line);
    if (id === undefined) {
      id = map.size;
      map.set(line, id);
    }
    ids.push(id);
  }
}

/** The ops of the middle segment (ids a[0..n), b[0..m)) as a
 *  Uint8Array of KEEP/DELETE/INSERT, in order, by the reference's
 *  Myers search. n and m are both > 0 here.
 *
 *  Each V row is a padded Int32Array: row d has length 2d+5 and the
 *  point on diagonal k sits at index k+d+2, so the (d-1)-points on
 *  k-1 and k+1 are always in range (the two pad cells on each side
 *  read as undefined). A stored value is x+1, so 0 — the array's
 *  fresh value — means undefined and no row ever needs filling. */
function myersOps(a, b, n, m) {
  // d = 0: the snake from (0, 0).
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) {
    x++;
    y++;
  }
  const trace = [];
  const v0 = new Int32Array(5);
  v0[2] = x + 1;
  trace.push(v0);
  if (x >= n && y >= m) {
    const ops = new Uint8Array(n);
    ops.fill(KEEP);
    return ops;
  }

  let D = -1;
  let finalK = 0;
  let prev = v0;
  outer: for (let d = 1; d <= n + m; d++) {
    const cur = new Int32Array(2 * d + 5);
    // Diagonal k sits at index k+d+2 in cur; its sources in prev
    // (row d-1, offset d+1) sit at k+d (k-1) and k+d+2 (k+1).
    for (let idx = 0; idx <= 2 * d; idx += 2) {
      const k = idx - d;
      const prevDel = prev[idx];
      const prevIns = prev[idx + 2];
      // A deletion needs an old line left on k-1; an insertion
      // needs a new line left on k+1 (its y is prevInsX-(k+1)).
      const canDel = prevDel !== 0 && prevDel - 1 < n;
      const canIns = prevIns !== 0 && prevIns - 1 - (k + 1) < m;
      if (!canDel && !canIns) continue;
      // Furthest into the old text wins; a tie goes to the deletion.
      const prevDelX = prevDel - 1;
      const prevInsX = prevIns - 1;
      let xx;
      if (canDel && (!canIns || prevDelX + 1 >= prevInsX)) xx = prevDelX + 1;
      else xx = prevInsX;
      let yy = xx - k;
      while (xx < n && yy < m && a[xx] === b[yy]) {
        xx++;
        yy++;
      }
      cur[idx + 2] = xx + 1;
      if (xx >= n && yy >= m) {
        D = d;
        finalK = k;
        trace.push(cur);
        break outer;
      }
    }
    trace.push(cur);
    prev = cur;
  }
  if (D === -1) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack: invert each forward choice with the same tests, and
  // collect the ops in reverse (keeps of a snake, then its edit).
  const rev = new Uint8Array(n + m);
  let r = 0;
  let cx = n;
  let ck = finalK;
  for (let d = D; d >= 1; d--) {
    const curX = trace[d][ck + d + 2] - 1;
    const prevRow = trace[d - 1];
    const prevDel = prevRow[ck + d];
    const prevIns = prevRow[ck + d + 2];
    const prevDelX = prevDel - 1;
    const prevInsX = prevIns - 1;
    const canDel = prevDel !== 0 && prevDelX < n;
    const canIns = prevIns !== 0 && prevInsX - (ck + 1) < m;
    let isDel;
    let prevK;
    let prevX;
    let x0;
    if (canDel && (!canIns || prevDelX + 1 >= prevInsX)) {
      isDel = true;
      prevK = ck - 1;
      prevX = prevDelX;
      x0 = prevDelX + 1;
    } else {
      isDel = false;
      prevK = ck + 1;
      prevX = prevInsX;
      x0 = prevInsX;
    }
    const keeps = curX - x0;
    for (let i = 0; i < keeps; i++) rev[r++] = KEEP;
    rev[r++] = isDel ? DELETE : INSERT;
    cx = prevX;
    ck = prevK;
  }
  // d = 0: the opening snake, from (0, 0) to (cx, cx).
  for (let i = 0; i < cx; i++) rev[r++] = KEEP;
  // Reverse the collected ops into forward order.
  for (let i = 0, j = r - 1; i < j; i++, j--) {
    const t = rev[i];
    rev[i] = rev[j];
    rev[j] = t;
  }
  return rev.subarray(0, r);
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const map = new Map();
  const aIds = [];
  const bIds = [];
  const aStr = [];
  const bStr = [];
  splitLines(input.old, map, aIds, aStr);
  splitLines(input.new, map, bIds, bStr);
  const A = Int32Array.from(aIds);
  const B = Int32Array.from(bIds);
  const N = A.length;
  const M = B.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < N && prefix < M && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < N - prefix && suffix < M - prefix && A[N - 1 - suffix] === B[M - 1 - suffix]) suffix++;

  const n = N - prefix - suffix;
  const m = M - prefix - suffix;
  let mid;
  if (n === 0) {
    mid = new Uint8Array(m);
    mid.fill(INSERT);
  } else if (m === 0) {
    mid = new Uint8Array(n);
    mid.fill(DELETE);
  } else {
    mid = myersOps(A.subarray(prefix, prefix + n), B.subarray(prefix, prefix + m), n, m);
  }

  // The full op sequence: prefix keeps, the middle ops, suffix keeps.
  const ops = new Uint8Array(prefix + mid.length + suffix);
  ops.fill(KEEP, 0, prefix);
  ops.set(mid, prefix);
  ops.fill(KEEP, prefix + mid.length);

  // The change runs: stretches of deletions and insertions between
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op === KEEP) {
      o++;
      p++;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (op === DELETE) {
      c.dels++;
      o++;
      deleted++;
    } else {
      c.ins++;
      p++;
      inserted++;
    }
  }

  // The hunks: change runs at most 6 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${N} new=${M} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, N - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) {
        const line = aStr[at];
        out.push('=', line);
        if (line.length === 0 || line.charCodeAt(line.length - 1) !== 10) out.push('\n%\n');
      }
      for (let i = 0; i < c.dels; i++) {
        const line = aStr[c.o + i];
        out.push('-', line);
        if (line.length === 0 || line.charCodeAt(line.length - 1) !== 10) out.push('\n%\n');
      }
      for (let i = 0; i < c.ins; i++) {
        const line = bStr[c.p + i];
        out.push('+', line);
        if (line.length === 0 || line.charCodeAt(line.length - 1) !== 10) out.push('\n%\n');
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      const line = aStr[at];
      out.push('=', line);
      if (line.length === 0 || line.charCodeAt(line.length - 1) !== 10) out.push('\n%\n');
    }
  }
  return out.join('');
}
