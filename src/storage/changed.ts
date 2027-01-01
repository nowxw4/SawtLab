/** What somebody did between two states of a song, in a few words. */
import type { Project, Region, Track } from '../model/types.ts';
import { isSame } from './delta.ts';

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const names = (tracks: Track[]): string => (tracks.length > 2 ? count(tracks.length, 'track') : tracks.map((t) => `“${t.name}”`).join(' and '));
/** What is heard of a track besides its clips, effects and sound. */
const MIX = ['volume', 'pan', 'muted', 'solo', 'sends', 'automation', 'groupId', 'fxMix'] as const;

export function whatChanged(before: Project, after: Project): string[] {
  const out: string[] = [];
  const old = new Map(before.tracks.map((t) => [t.id, t]));
  const now = new Set(after.tracks.map((t) => t.id));
  const added = after.tracks.filter((t) => !old.has(t.id)), gone = before.tracks.filter((t) => !now.has(t.id));
  if (added.length) out.push(`Added ${names(added)}`);
  if (gone.length) out.push(`Removed ${names(gone)}`);
  const clips = (p: Project, has: (t: Track) => boolean) => new Map<string, Region>(p.tracks.filter(has).flatMap((t) => t.regions.map((r) => [r.id, r])));
  const [was, is] = [clips(before, (t) => now.has(t.id)), clips(after, (t) => old.has(t.id))];
  const fresh = [...is.keys()].filter((id) => !was.has(id)).length, lost = [...was.keys()].filter((id) => !is.has(id)).length;
  const edited = [...is].filter(([id, r]) => was.has(id) && !isSame(was.get(id), r)).length;
  if (fresh) out.push(`${count(fresh, 'new clip')}`);
  if (edited) out.push(`${count(edited, 'clip')} edited`);
  if (lost) out.push(`${count(lost, 'clip')} removed`);
  const both = after.tracks.flatMap((t) => (old.has(t.id) ? [[old.get(t.id)!, t] as const] : []));
  const where = (differs: (a: Track, b: Track) => boolean) => both.filter(([a, b]) => differs(a, b)).map(([, b]) => b);
  const field = (a: object, b: object, k: string) => !isSame((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]);
  const say = (what: string, tracks: Track[]) => { if (tracks.length) out.push(`${what} of ${names(tracks)}`); };
  say('Effects', where((a, b) => field(a, b, 'effects')));
  say('Tuning', where((a, b) => field(a, b, 'autoPitch')));
  say('Sound', where((a, b) => field(a, b, 'instrument')));
  if (both.some(([a, b]) => MIX.some((k) => field(a, b, k))) || ['masterVolume', 'buses', 'groups', 'fadeOut'].some((k) => field(before, after, k))) out.push('Mix');
  if (before.bpm !== after.bpm) out.push(`Tempo ${Math.round(after.bpm * 100) / 100} BPM`);
  if (before.key !== after.key) out.push(after.key ? `Key ${after.key}` : 'Key removed');
  if (field(before, after, 'mastering')) out.push('Mastering');
  if (before.notes !== after.notes) out.push('Lyrics and notes');
  if (before.name !== after.name) out.push(`Name “${after.name}”`);
  if (before.cover !== after.cover) out.push('Picture');
  return out.length || isSame({ ...before, loop: 0 }, { ...after, loop: 0 }) ? out : ['Small changes'];
}
