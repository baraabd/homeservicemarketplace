/**
 * Group concurrent reads up to the next microtask. Detach the group BEFORE
 * its query starts: even another read of the same key during that query must
 * observe any newly committed revocation. No retained results or TTL.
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
        void Promise.resolve().then(async () => {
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
