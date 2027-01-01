/**
 * A song as its difference from an earlier state of it, so that a version takes only the room of what changed.
 * Unlike src/share/changes.ts, which merges what several people do, this gives back exactly what went in, down to
 * the order of the fields. Whoever stores one checks that with `isSame` first.
 */
type Fields = Record<string, unknown>;
/** In place of a list: a run of the old one, one old thing with a change in it, or new things. */
type Part = { from: number; count: number } | { at: number; change: Delta } | { add: unknown[] };
export type Delta = { to: unknown } | { in: Record<string, Delta>; keys?: string[] } | { list: Part[] };

const isFields = (x: unknown): x is Fields => typeof x === 'object' && x !== null && [Object.prototype, null].includes(Object.getPrototypeOf(x));

export function isSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => isSame(x, b[i]));
  if (!isFields(a) || !isFields(b)) return false;
  const [x, y] = [Object.keys(a), Object.keys(b)];
  return x.length === y.length && x.every((k, i) => k === y[i] && isSame(a[k], b[k]));
}

export function deltaOf(a: unknown, b: unknown): Delta {
  if (Array.isArray(a) && Array.isArray(b)) return { list: partsOf(a, b) };
  if (!isFields(a) || !isFields(b)) return { to: b };
  const [old, keys] = [Object.keys(a), Object.keys(b)];
  const changed = keys.filter((k) => !Object.hasOwn(a, k) || !isSame(a[k], b[k]));
  return {
    in: Object.fromEntries(changed.map((k) => [k, Object.hasOwn(a, k) ? deltaOf(a[k], b[k]) : { to: b[k] }])),
    ...((old.length !== keys.length || old.some((k, i) => k !== keys[i])) && { keys }),
  };
}

const idOf = (x: unknown): unknown => (isFields(x) ? x.id : undefined);

function partsOf(a: unknown[], b: unknown[]): Part[] {
  const text = a.map((x) => JSON.stringify(x));
  const places = new Map(text.map((t, i) => [t, i]));
  const ids = new Map(a.map((x, i) => [idOf(x), i]));
  const parts: Part[] = [];
  let next = 0;
  for (const x of b) {
    const mine = JSON.stringify(x);
    // What follows the last one first, so that equal things in a row stay one run.
    const at = next < a.length && text[next] === mine ? next : places.get(mine);
    const last = parts.at(-1);
    if (at !== undefined) {
      if (last && 'from' in last && last.from + last.count === at) last.count++; else parts.push({ from: at, count: 1 });
      next = at + 1;
      continue;
    }
    const old = idOf(x) === undefined ? undefined : ids.get(idOf(x));
    if (old !== undefined) {
      parts.push({ at: old, change: deltaOf(a[old], x) });
      next = old + 1;
    } else if (last && 'add' in last) last.add.push(x);
    else parts.push({ add: [x] });
  }
  return parts;
}

export function withDelta(a: unknown, delta: Delta): unknown {
  if ('to' in delta) return delta.to;
  if ('list' in delta) {
    const old = a as unknown[];
    return delta.list.flatMap((p) => ('add' in p ? p.add : 'from' in p ? old.slice(p.from, p.from + p.count) : [withDelta(old[p.at], p.change)]));
  }
  const old = a as Fields;
  return Object.fromEntries((delta.keys ?? Object.keys(old)).map((k) => [k, Object.hasOwn(delta.in, k) ? withDelta(old[k], delta.in[k]!) : old[k]]));
}
