// In-memory vector index. All embeddings live in one contiguous Float32Array
// so a query is a single tight dot-product loop (vectors are L2-normalized,
// so dot product == cosine similarity). Brute force is exact and, at 384 dims,
// scans ~100k chunks in tens of milliseconds — no ANN structure needed at
// personal-history scale.

export interface IndexedChunk {
  id: string;
  pageId: string;
  text: string;
}

export class VectorIndex {
  readonly dim: number;
  private data: Float32Array;
  private meta: IndexedChunk[] = [];
  private rowOf = new Map<string, number>();

  constructor(dim: number, initialCapacity = 1024) {
    this.dim = dim;
    this.data = new Float32Array(dim * initialCapacity);
  }

  get size(): number {
    return this.meta.length;
  }

  private ensureCapacity(rows: number) {
    if (rows * this.dim <= this.data.length) return;
    let cap = this.data.length / this.dim;
    while (cap < rows) cap *= 2;
    const next = new Float32Array(cap * this.dim);
    next.set(this.data.subarray(0, this.meta.length * this.dim));
    this.data = next;
  }

  add(chunk: IndexedChunk, vector: Float32Array) {
    if (vector.length !== this.dim) throw new Error(`expected ${this.dim}-dim vector, got ${vector.length}`);
    const existing = this.rowOf.get(chunk.id);
    const row = existing ?? this.meta.length;
    if (existing === undefined) {
      this.ensureCapacity(row + 1);
      this.meta.push(chunk);
      this.rowOf.set(chunk.id, row);
    } else {
      this.meta[row] = chunk;
    }
    this.data.set(vector, row * this.dim);
  }

  /** Removes every chunk belonging to the given pages (swap-with-last, O(k)). */
  removePages(pageIds: Set<string>) {
    for (let row = this.meta.length - 1; row >= 0; row--) {
      if (!pageIds.has(this.meta[row].pageId)) continue;
      const last = this.meta.length - 1;
      this.rowOf.delete(this.meta[row].id);
      if (row !== last) {
        this.meta[row] = this.meta[last];
        this.rowOf.set(this.meta[row].id, row);
        this.data.copyWithin(row * this.dim, last * this.dim, (last + 1) * this.dim);
      }
      this.meta.pop();
    }
  }

  clear() {
    this.meta = [];
    this.rowOf.clear();
  }

  /** Returns the top-k chunks by cosine similarity, best first. */
  search(query: Float32Array, k: number): { chunk: IndexedChunk; score: number }[] {
    const n = this.meta.length;
    const dim = this.dim;
    const data = this.data;
    // min-heap of size k, stored as parallel arrays
    const heapScores = new Float32Array(k).fill(-Infinity);
    const heapRows = new Int32Array(k).fill(-1);

    for (let row = 0; row < n; row++) {
      const base = row * dim;
      let dot = 0;
      for (let i = 0; i < dim; i++) dot += data[base + i] * query[i];
      if (dot <= heapScores[0]) continue;
      // replace root and sift down
      heapScores[0] = dot;
      heapRows[0] = row;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < k && heapScores[l] < heapScores[m]) m = l;
        if (r < k && heapScores[r] < heapScores[m]) m = r;
        if (m === i) break;
        [heapScores[i], heapScores[m]] = [heapScores[m], heapScores[i]];
        [heapRows[i], heapRows[m]] = [heapRows[m], heapRows[i]];
        i = m;
      }
    }

    const out: { chunk: IndexedChunk; score: number }[] = [];
    for (let i = 0; i < k; i++) {
      if (heapRows[i] >= 0) out.push({ chunk: this.meta[heapRows[i]], score: heapScores[i] });
    }
    return out.sort((a, b) => b.score - a.score);
  }
}
