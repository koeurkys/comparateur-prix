import { AppError } from "./errors.js";

/**
 * Compte les actions d'un compte ou d'une adresse e-mail, quelle que soit l'adresse IP utilisée.
 * En mémoire, comme le cache : à déplacer dans Redis le jour où plusieurs serveurs se partagent l'application.
 */
export class Quota {
  #entries = new Map<string, { used: number; expires: number }>();
  constructor(private max: number, private windowMs: number, private message: string, private maxEntries = 20_000) {}

  /** Compte une action, ou la refuse si la limite est atteinte. */
  take(key: string) {
    const now = Date.now();
    const entry = this.#entries.get(key);
    if (entry && entry.expires > now) {
      if (entry.used >= this.max) throw new AppError(429, this.message);
      entry.used++;
      return;
    }
    this.#entries.delete(key);
    this.#entries.set(key, { used: 1, expires: now + this.windowMs });
    // Toutes les entrées durent autant : la première de la liste est la plus ancienne.
    if (this.#entries.size > this.maxEntries) this.#entries.delete(this.#entries.keys().next().value!);
  }
  reset(key: string) {
    this.#entries.delete(key);
  }
}
