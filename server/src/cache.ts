/** Cache mémoire à durée courte. Même interface qu'un futur cache Redis partagé entre serveurs. */
export class Cache {
  #entries = new Map<string, { value: unknown; expires: number }>();
  constructor(private ttlMs = 30_000, private maxEntries = 2_000) {}

  async wrap<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.#entries.get(key);
    if (hit && hit.expires > Date.now()) return hit.value as T;
    const value = await load();
    this.#entries.delete(key);
    this.#entries.set(key, { value, expires: Date.now() + this.ttlMs });
    if (this.#entries.size > this.maxEntries) this.#entries.delete(this.#entries.keys().next().value!);
    return value;
  }
  /** Après une écriture : les prix affichés doivent refléter le changement tout de suite. */
  clear() {
    this.#entries.clear();
  }
}
