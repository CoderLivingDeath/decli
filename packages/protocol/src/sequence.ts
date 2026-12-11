import type { StreamEvent } from "./envelope";

/** Ожидаемый номер следующего события; первое событие потока — 1. */
export function expectedSequence(lastSeq: number | undefined): number {
  return (lastSeq ?? 0) + 1;
}

export type SequenceVerdict = "ok" | "gap" | "duplicate";

/** Проверяет строгое +1 внутри потока. */
export function checkSequence(seq: number, lastSeq: number | undefined): SequenceVerdict {
  const expected = expectedSequence(lastSeq);

  if (seq === expected) {
    return "ok";
  }

  return seq < expected ? "duplicate" : "gap";
}

export type ReplayVerdict = "new" | "replay" | "conflict";

/** Каноническая строка события: порядок ключей не влияет на сравнение. */
function fingerprint(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => fingerprint(item)).join(",")}]`;
  }

  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const field = (key: string): string =>
      `${JSON.stringify(key)}:${fingerprint(record[key])}`;

    return `{${Object.keys(record).sort().map(field).join(",")}}`;
  }

  return JSON.stringify(value) ?? "null";
}

/**
 * Защита от повторного применения по ключу streamId + seq + id.
 * Идентичный повтор — `"replay"`, тот же id с другим содержимым — `"conflict"`.
 */
export class ReplayGuard {
  readonly #seen = new Map<string, string>();

  check(streamId: string, event: StreamEvent): ReplayVerdict {
    const seen = this.#seen.get(`${streamId}\u0000${event.id}`);

    if (seen === undefined) {
      return "new";
    }

    return seen === fingerprint(event) ? "replay" : "conflict";
  }

  record(streamId: string, event: StreamEvent): void {
    this.#seen.set(`${streamId}\u0000${event.id}`, fingerprint(event));
  }
}