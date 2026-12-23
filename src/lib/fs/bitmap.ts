/**
 * SimFS — Bit haritası (bitmap) yardımcıları.
 *
 * Gerçek dosya sistemlerinde boş blok/inode takibi bit haritalarıyla yapılır:
 * her bit tek bir bloğu (veya inode'u) temsil eder, 1 = dolu, 0 = boş.
 */

export function createBitmap(bitCount: number): Uint8Array {
  return new Uint8Array(Math.ceil(bitCount / 8));
}

export function getBit(bm: Uint8Array, i: number): boolean {
  return (bm[i >> 3] & (1 << (i & 7))) !== 0;
}

export function setBit(bm: Uint8Array, i: number): void {
  bm[i >> 3] |= 1 << (i & 7);
}

export function clearBit(bm: Uint8Array, i: number): void {
  bm[i >> 3] &= ~(1 << (i & 7));
}

/** İlk boş biti bul (first-fit). Bulunamazsa -1. */
export function findFirstFree(bm: Uint8Array, from: number, to: number): number {
  for (let i = from; i < to; i++) {
    if (!getBit(bm, i)) return i;
  }
  return -1;
}

/** `len` uzunluğunda bitişik boş blok dizisi bul (contiguous tahsis için). */
export function findFreeRun(
  bm: Uint8Array,
  from: number,
  to: number,
  len: number,
): number {
  let start = -1;
  let run = 0;
  for (let i = from; i < to; i++) {
    if (!getBit(bm, i)) {
      if (run === 0) start = i;
      run++;
      if (run >= len) return start;
    } else {
      run = 0;
      start = -1;
    }
  }
  return -1;
}

/** En uzun bitişik boş blok dizisinin uzunluğu — dış parçalanma göstergesi. */
export function largestFreeRun(bm: Uint8Array, from: number, to: number): number {
  let best = 0;
  let run = 0;
  for (let i = from; i < to; i++) {
    if (!getBit(bm, i)) {
      run++;
      if (run > best) best = run;
    } else {
      run = 0;
    }
  }
  return best;
}

export function countFree(bm: Uint8Array, from: number, to: number): number {
  let c = 0;
  for (let i = from; i < to; i++) if (!getBit(bm, i)) c++;
  return c;
}
