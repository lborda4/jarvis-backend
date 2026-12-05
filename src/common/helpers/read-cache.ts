type Entry = { expiresAt: number; value?: unknown; pending?: Promise<unknown> };

/** Caché pasiva y acotada: no usa temporizadores ni consultas de mantenimiento. */
export class ReadCache {
  private readonly entries = new Map<string, Entry>();
  constructor(private readonly capacity = 32) {}

  async get<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const existing = this.entries.get(key);
    if (existing && existing.expiresAt > Date.now()) return structuredClone(existing.value) as T;
    if (existing?.pending) return structuredClone(await existing.pending) as T;
    const entry: Entry = { expiresAt: 0 };
    this.entries.delete(key);
    this.entries.set(key, entry);
    while (this.entries.size > this.capacity) this.entries.delete(this.entries.keys().next().value!);
    entry.pending = Promise.resolve().then(load).then(value => {
      if (this.entries.get(key) === entry) {
        entry.value = structuredClone(value);
        entry.expiresAt = Date.now() + ttlMs;
        entry.pending = undefined;
      }
      return value;
    }).catch(error => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
      throw error;
    });
    return structuredClone(await entry.pending) as T;
  }

  invalidate(key: string): void { this.entries.delete(key); }
}
