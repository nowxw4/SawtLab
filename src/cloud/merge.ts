/** Two people changed the same song apart from each other: both states stay, one as the song and one as a revision. */
import type { Id, Project } from '../model/types.ts';
import type { StoredSong } from '../storage/db.ts';
import { isSame, withDelta } from '../storage/delta.ts';
import { validateProject } from '../storage/validate.ts';

type Version = StoredSong['versions'][number];
/** Every revision as a whole song. Throws when one can't be one, such as after a damaged upload. */
export function wholes({ versions }: StoredSong): Map<Id, Project> {
  const byId = new Map(versions.map((v) => [v.id, v]));
  const done = new Map<Id, Project>();
  const open = new Set<Id>();
  const read = (id: Id): Project => {
    const ready = done.get(id);
    if (ready) return ready;
    const v = byId.get(id);
    if (!v || open.has(id)) throw new Error('A revision of this song is incomplete online, so the song here stays as it was.');
    open.add(id);
    const project = validateProject(v.whole ?? withDelta(read(v.patch!.base), v.patch!.delta));
    done.set(id, project);
    return project;
  };
  for (const { id } of versions) read(id);
  return done;
}

/** The song under the id that it has here. */
export function under(song: StoredSong, id: Id): StoredSong {
  return { ...song, project: { ...song.project, id }, versions: song.versions.map((v) => (v.whole ? { ...v, whole: { ...v.whole, id } } : v)) };
}

export function merge(mine: StoredSong, theirs: StoredSong, [me, them]: [string, string]): StoredSong {
  const versions = new Map<Id, Version>([...mine.versions, ...theirs.versions].map((v) => [v.id, v]));
  const [newer, older, name] = mine.info.savedAt >= theirs.info.savedAt ? [mine, theirs, them] : [theirs, mine, me];
  const sorted = () => [...versions.values()].sort((a, b) => a.savedAt - b.savedAt);
  if (!isSame(older.project, newer.project)) {
    const kept = [...wholes({ ...older, versions: sorted() }).values()].some((p) => isSame(p, older.project));
    if (!kept) {
      const { savedAt } = older.info;
      const id = crypto.randomUUID();
      versions.set(id, { id, name: older.project.name, savedAt, by: name, label: me === them ? 'From another device' : `${name}'s version`, assets: Object.keys(older.project.assets), whole: older.project });
    }
  }
  return { info: newer.info, project: newer.project, versions: sorted(), assets: [...new Set([...mine.assets, ...theirs.assets])] };
}
