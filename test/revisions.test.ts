/** Versions that take only the room of what changed, and give back exactly what went in. */
import { beforeEach, expect, it, vi } from 'vitest';
import { FakeDb, openFake } from './fake-db.ts';
import { addRegion, addTrack, newAudioRegion, newProject, newTrack } from '../src/model/ops.ts';
import type { Note, Project } from '../src/model/types.ts';
import { whatChanged } from '../src/storage/changed.ts';
import { ProjectDb } from '../src/storage/db.ts';
import { deltaOf, isSame, withDelta } from '../src/storage/delta.ts';

let db: ProjectDb;
let store: FakeDb;
beforeEach(() => { store = new FakeDb(); vi.stubGlobal('indexedDB', openFake(store)); db = new ProjectDb(); });

/** Chance that is the same in every run. */
const dice = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
const sound = (id: string) => ({ id, name: id, kind: 'audio' as const, ext: 'wav', duration: 9 });
function song(clips = 40): Project {
  const t = newTrack('audio', 'Voice');
  let p = addTrack({ ...newProject('Song'), assets: { a: sound('a') } }, t);
  for (let i = 0; i < clips; i++) p = addRegion(p, t.id, { ...newAudioRegion('a', i * 10, 9, `clip ${i}`), id: `c${i}` });
  return p;
}
const clip = (p: Project, i: number, change: object): Project => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, regions: t.regions.map((r, n) => (n === i ? { ...r, ...change } as typeof r : r)) })) });

it('gives back exactly what went in, whatever changed', () => {
  const random = dice(7);
  const pick = (n: number) => Math.floor(random() * n);
  const value = (depth: number): unknown => {
    const kind = pick(depth > 3 ? 5 : 7);
    if (kind === 5) return Array.from({ length: pick(6) }, () => value(depth + 1));
    if (kind === 6) return Object.fromEntries(Array.from({ length: pick(6) }, () => [`k${pick(8)}`, value(depth + 1)]));
    return [pick(4), 'text', null, random(), { id: `i${pick(4)}`, n: pick(3) }][kind];
  };
  const turned = (x: unknown): unknown => {
    if (pick(6) === 0) return value(1);
    if (Array.isArray(x)) return x.flatMap((y) => [[y], [turned(y)], [], [value(2), y]][pick(4)]!);
    if (typeof x === 'object' && x) { const all = Object.entries(x).flatMap(([k, y]) => (pick(5) ? [[k, turned(y)]] : [])); return Object.fromEntries(pick(4) ? all : all.reverse()); }
    return x;
  };
  for (let n = 0; n < 3000; n++) {
    const a = value(0), b = turned(a);
    // As the storage has it: without anything that the two share.
    const [old, delta] = [structuredClone(a), structuredClone(deltaOf(a, b))];
    expect(isSame(withDelta(old, delta), b)).toBe(true);
    expect(JSON.stringify(withDelta(old, delta))).toBe(JSON.stringify(b));
  }
  expect([isSame({ a: 1, b: 2 }, { b: 2, a: 1 }), isSame([1], { 0: 1 }), isSame(NaN, NaN), isSame({ a: undefined }, {})]).toEqual([false, false, true, false]);
});

it('a version takes the room of its change, and each one comes back', async () => {
  const states: Project[] = [];
  const ids: string[] = [];
  let p = song();
  const whole = JSON.stringify(p).length;
  // Past the point where one is stored whole again.
  for (let i = 0; i < 25; i++) {
    p = clip(p, i, { gain: 0.5 + i / 100 });
    await db.save(p, i ? new Map() : new Map([['a', new Blob(['x'.repeat(5000)])]]));
    states.push(p);
    ids.push((await db.snapshot(p.id, `v${i}`)).id);
  }
  for (const [i, id] of ids.entries()) expect(await db.load(id)).toEqual(states[i]);
  const { revisions, unsaved, sound: bytes } = await db.history(p.id);
  expect(revisions.map((r) => r.label)).toEqual(ids.map((_, i) => `v${i}`).reverse());
  const sizes = revisions.map((r) => r.song).reverse();
  expect(sizes[0]).toBeGreaterThanOrEqual(whole);
  expect(sizes.filter((s) => s > whole / 2)).toHaveLength(2);
  expect(Math.max(...sizes.filter((s) => s < whole / 2))).toBeLessThan(200);
  expect(revisions.map((r) => r.sound)).toEqual([...Array(24).fill(0), 5000]);
  expect([unsaved, bytes, revisions[0]!.changes]).toEqual([[], 5000, ['1 clip edited']]);
});

it('deleting, renaming and going back leave all others as they were', async () => {
  let p = song();
  const ids: string[] = [];
  const states: Project[] = [];
  for (let i = 0; i < 6; i++) {
    p = { ...clip(p, i, { gain: 0.3 }), bpm: 100 + i };
    await db.save(p);
    states.push(p);
    ids.push((await db.snapshot(p.id, `v${i}`)).id);
  }
  // The first is the whole one, and others are stored as changes of these.
  for (const gone of [0, 3, 5]) await db.deleteVersion(ids[gone]!);
  for (const i of [1, 2, 4]) expect(await db.load(ids[i]!)).toEqual(states[i]);
  await expect(db.load(ids[3]!)).rejects.toThrow('no longer stored');
  await db.renameVersion(ids[2]!, 'The good one');
  expect((await db.versions(p.id)).map((v) => v.label)).toEqual(['v4', 'The good one', 'v1']);
  expect((await db.restore(ids[1]!)).bpm).toBe(101);
  expect((await db.load(p.id)).bpm).toBe(101);
  const [before] = await db.versions(p.id);
  expect(await db.load(before!.id)).toEqual(states[5]);
  const copy = await db.duplicate(ids[2]!);
  expect([copy.bpm, copy.name, (await db.list()).length]).toEqual([102, 'Song copy', 2]);
  await db.bin(p.id);
  await db.delete(p.id);
  expect((await db.list()).map((s) => s.id)).toEqual([copy.id]);
  expect(await db.load(copy.id)).toEqual(copy);
  for (const i of [1, 2, 4]) await expect(db.load(ids[i]!)).rejects.toThrow('no longer stored');
});

it('says in words what changed', () => {
  const p = song(3);
  const voice = p.tracks[0]!;
  const notes = (n: number): Note[] => Array.from({ length: n }, (_, i) => ({ pitch: 60, start: i, duration: 1, velocity: 1 }));
  const drums = { ...newTrack('drums', 'Beat'), regions: [] };
  expect(whatChanged(p, p)).toEqual([]);
  expect(whatChanged(p, { ...p, loop: { ...p.loop, enabled: !p.loop.enabled } })).toEqual([]);
  expect(whatChanged(p, { ...p, tracks: [...p.tracks, drums], bpm: 90, key: 'Am' })).toEqual(['Added “Beat”', 'Tempo 90 BPM', 'Key Am']);
  expect(whatChanged({ ...p, tracks: [...p.tracks, drums] }, { ...p, notes: 'words' })).toEqual(['Removed “Beat”', 'Lyrics and notes']);
  expect(whatChanged(p, { ...p, tracks: [{ ...voice, volume: 0.2, regions: [...voice.regions.slice(1), { ...voice.regions[0]!, id: 'new', notes: notes(1) } as never] }] })).toEqual(['1 new clip', '1 clip removed', 'Mix']);
});
