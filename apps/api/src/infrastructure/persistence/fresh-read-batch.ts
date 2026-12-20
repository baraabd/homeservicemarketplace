/**
 * Collect reads through this turn's I/O callbacks. Redis deliveries and
 * database completions each run their own microtasks, so flushing within
 * one callback would fragment a burst into individual queries.
 * Detach BEFORE starting the query. A later caller, even for the same key,
 * must get a fresh snapshot of revocations. No retained results or TTL.
 */
export class FreshReadBatch<Key, Value> {
  private pending: Array<{
    key: Key;
    resolve: (value: Value) => void;
    reject: (error: unknown) => void;
  }> = [];

  constructor(private readonly read: (keys: Key[]) => Promise<Value[]>) {}

  get(key: Key): Promise<Value> {
    return new Promise((resolve, reject) => {
      const group = this.pending;
      group.push({ key, resolve, reject });
      if (group.length === 1) {
        setImmediate(async () => {
          if (this.pending === group) this.pending = [];
          try {
            const values = await this.read(group.map((entry) => entry.key));
            if (values.length !== group.length) throw new Error('Incomplete read batch');
            group.forEach((entry, index) => entry.resolve(values[index]!));
          } catch (error) {
            for (const entry of group) entry.reject(error);
          }
        });
      }
      if (group.length === 64) this.pending = [];
    });
  }
}
