/** As much of an R2 bucket as server/worker.js uses, in memory: for the tests and for trying the site on this computer. */
import { createHash } from 'node:crypto';

export class FakeBucket {
  files = new Map();
  /** A page of `list`, to see that whoever asks goes through all of them. */
  page = 1000;
  /** So that a test can make things old. */
  now = () => Date.now();
  async put(key, body, { sha256, customMetadata = {}, onlyIf } = {}) {
    const data = Buffer.from(await new Response(body).arrayBuffer());
    if (onlyIf?.etagMatches && this.files.get(key)?.etag !== onlyIf.etagMatches) return null;
    if (sha256 && createHash('sha256').update(data).digest('hex') !== sha256) throw new Error('The checksum differs.');
    const object = { key, data, size: data.length, etag: createHash('md5').update(data).digest('hex'), uploaded: new Date(this.now()), customMetadata };
    this.files.set(key, object);
    return object;
  }
  async head(key) { return this.files.get(key) ?? null; }
  async get(key) { const o = this.files.get(key); return o ? { ...o, body: new Blob([o.data]).stream() } : null; }
  async delete(keys) { for (const k of [keys].flat()) this.files.delete(k); }
  async list({ prefix, cursor = '', limit = this.page }) {
    const found = [...this.files.keys()].filter((k) => k.startsWith(prefix) && k > cursor).sort();
    const objects = found.slice(0, limit).map((k) => this.files.get(k));
    return { objects, truncated: found.length > limit, cursor: objects.at(-1)?.key };
  }
}
