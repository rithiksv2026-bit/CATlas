/** Run an async task over items with a fixed number of workers. The first failure stops new work and is rethrown. */
export async function eachLimit<T>(items: readonly T[], limit: number, task: (item: T, index: number) => Promise<void>) {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try { await task(items[index]!, index); }
      catch (error) { failed = true; throw error; }
    }
  };
  await Promise.all(Array.from({length: Math.min(limit, items.length)}, worker));
}

/**
 * Read results in order while keeping up to `window` requests in flight.
 * A caller that stops reading (rate limit, disconnect) leaves at most `window - 1` requests unused.
 */
export function lookahead<T, R>(items: readonly T[], window: number, start: (item: T) => Promise<R> | undefined) {
  const started = new Map<number, Promise<R> | undefined>();
  return (index: number) => {
    for (let i = index; i < Math.min(items.length, index + window); i++) {
      if (started.has(i)) continue;
      const pending = start(items[i]!);
      pending?.catch(() => {}); // Observed when the caller reaches this index.
      started.set(i, pending);
    }
    const result = started.get(index);
    started.delete(index);
    return result;
  };
}
