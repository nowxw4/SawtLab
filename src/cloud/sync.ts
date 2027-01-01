/**
 * Keeps the songs of this browser and the projects online the same. A song goes up with its revisions as they are stored
 * here: each only as what it changed. Sounds go up packed without loss, each once for a project. Nothing here ever
 * deletes a project online by itself, and when two people or devices changed the same one, both states stay.
 */
import { create } from 'zustand';
import type { Id, Project } from '../model/types.ts';
import { fingerprint, pack, type Packed, unpack } from '../online/sounds.ts';
import { openAnywhere, type ProjectDb, type StoredSong, whileClosed } from '../storage/db.ts';
import { ask, call, CloudError, type CloudProject, cloudProjects, encodeName, getSession, type Me, type People, post, setSession } from './client.ts';
import { merge, under, wholes } from './merge.ts';

interface Sound { sha: string; packed: Packed; type: string }
type Sounds = Record<Id, Sound>;
interface Sent { song: StoredSong; sounds: Sounds }
/** Which project a song here is, and what both had the last time: the mark of the song, and that of the one online. */
interface Known { project: string; here: string; there: string }

export interface CloudState {
  isHere: boolean;
  me: Me | null;
  busy: string;
  problem: string;
  projects: CloudProject[];
  /** The project online of each song here. */
  links: Record<Id, string>;
  /** Songs that are open while somebody saved a newer state: who did. It comes in once the song is closed. */
  newer: Record<Id, string>;
  syncedAt: number | null;
}
export const useCloud = create<CloudState>(() => ({ isHere: false, me: getSession()?.me ?? null, busy: '', problem: '', projects: [], links: {}, newer: {}, syncedAt: null }));
export const projectOf = ({ projects, links }: Pick<CloudState, 'projects' | 'links'>, id: Id): CloudProject | undefined => projects.find((p) => p.id === links[id]);

const SYNCED = 'sawtlab:synced', SOUNDS = 'sawtlab:sounds';
const load = <T extends object>(name: string): T => { try { return JSON.parse(localStorage.getItem(name) ?? '{}') as T; } catch { return {} as T; } };
const store = (name: string, value: object): void => { try { localStorage.setItem(name, JSON.stringify(value)); } catch (e) { console.warn(e); } };
/** By person, because several may use this browser: nobody's songs go into the account of another. */
type Everybody = Record<string, Record<Id, Known>>;
const mine = (): Record<Id, Known> => load<Everybody>(SYNCED)[getSession()?.me.id ?? ''] ?? {};
const ofOthers = (): Set<Id> => new Set(Object.entries(load<Everybody>(SYNCED)).filter(([who]) => who !== getSession()?.me.id).flatMap(([, songs]) => Object.keys(songs)));
function note(id: Id, entry: Known | undefined): void {
  const [all, songs] = [load<Everybody>(SYNCED), mine()];
  if (entry) songs[id] = entry; else delete songs[id];
  store(SYNCED, { ...all, [getSession()!.me.id]: songs });
  showLinks();
}
const showLinks = (): void => useCloud.setState({ links: Object.fromEntries(Object.entries(mine()).map(([id, k]) => [id, k.project])) });
/** Not online, and not to be sent by itself. */
const GONE: Known = { project: '', here: '', there: '' };

const zip = (text: string): Promise<Blob> => new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
const unzip = (data: Blob): Promise<string> => new Response(data.stream().pipeThrough(new DecompressionStream('gzip'))).text();
async function readSong(project: string): Promise<{ sent: Sent; etag: string }> {
  const response = await call(`projects/${project}/song`);
  return { sent: JSON.parse(await unzip(await response.blob())) as Sent, etag: response.headers.get('x-etag')! };
}

/** The sounds that aren't online yet. Gives where each of them is. */
async function sendSounds(db: ProjectDb, project: string, assets: readonly Id[]): Promise<{ sounds: Sounds; extra: boolean }> {
  const there = new Set((await ask<{ sounds: string[] }>(`projects/${project}/sounds`)).sounds);
  const sounds: Sounds = {};
  for (const asset of assets) {
    const old = load<Sounds>(SOUNDS)[asset];
    if (old && there.has(old.sha)) { sounds[asset] = old; continue; }
    const file = await db.asset(asset);
    // The song has a place for a sound that is missing here as well.
    if (!file) continue;
    const { data, packed } = await pack(file);
    const sound = { sha: await fingerprint(data), packed, type: file.type };
    if (!there.has(sound.sha)) await call(`projects/${project}/sounds/${sound.sha}`, { method: 'PUT', body: data });
    there.add(sound.sha);
    sounds[asset] = sound;
    store(SOUNDS, { ...load(SOUNDS), [asset]: sound });
  }
  const used = new Set(Object.values(sounds).map((s) => s.sha));
  return { sounds, extra: [...there].some((s) => !used.has(s)) };
}
async function getSounds(db: ProjectDb, sounds: Sounds, from: string, token?: null): Promise<Map<Id, Blob>> {
  const files = new Map<Id, Blob>();
  for (const [asset, { sha, packed, type }] of Object.entries(sounds)) {
    if (await db.asset(asset)) continue;
    const data = await (await call(`${from}/sounds/${sha}`, token === null ? { token } : {})).blob();
    if (await fingerprint(data) !== sha) throw new Error('A sound arrived damaged, so nothing was changed here. Try again.');
    files.set(asset, packed ? await unpack(data, type) : data.slice(0, undefined, type));
  }
  return files;
}

async function upload(db: ProjectDb, id: Id, project: string, after: string): Promise<void> {
  const { song, mark } = await db.exportSong(id);
  const put = (sounds: Sounds, was: string) => zip(JSON.stringify({ song, sounds } satisfies Sent)).then((body) => ask<{ etag: string }>(`projects/${project}/song`, {
    method: 'PUT', body, headers: { 'x-after': was, 'x-name': encodeName(song.info.name), 'x-at': String(song.info.savedAt), 'x-count': String(song.versions.length), 'x-song': id },
  }));
  // A project begins with its song, because there is no place for sounds before that.
  let etag = after || (await put({}, '')).etag;
  note(id, { project, here: '', there: etag });
  const { sounds } = await sendSounds(db, project, song.assets);
  ({ etag } = await put(sounds, etag));
  note(id, { project, here: mark, there: etag });
  // Somebody else may have tidied up just before the song said that it uses them.
  const { extra } = await sendSounds(db, project, song.assets);
  if (extra) await post(`projects/${project}/tidy`, { keep: Object.values(sounds).map((s) => s.sha), etag }).catch(console.warn);
}

const closed = <T>(id: Id, work: () => Promise<T>): Promise<T> => (globalThis.navigator?.locks ? whileClosed(id, work) : work());
/** Put what is online in the place of the song here. */
async function download(db: ProjectDb, project: string, id: Id): Promise<void> {
  const { sent, etag } = await readSong(project);
  const song = under(sent.song, id);
  wholes(song);
  const files = await getSounds(db, sent.sounds, `projects/${project}`);
  note(id, { project, here: await closed(id, () => db.importSong(song, files)), there: etag });
}
/** Both changed. */
async function join(db: ProjectDb, id: Id, { id: project, by }: CloudProject): Promise<void> {
  const { sent, etag } = await readSong(project);
  const theirs = under(sent.song, id);
  wholes(theirs);
  const files = await getSounds(db, sent.sounds, `projects/${project}`);
  await closed(id, async () => {
    const { song } = await db.exportSong(id);
    await db.importSong(merge(song, theirs, [getSession()!.me.name, by]), files);
  });
  note(id, { project, here: '', there: etag });
  await upload(db, id, project, etag);
}

async function round(db: ProjectDb, projects: readonly CloudProject[]): Promise<void> {
  const there = new Map(projects.filter((p) => p.role !== 'invited').map((p) => [p.id, p]));
  const marks = await db.marks();
  const others = ofOthers();
  const problems: string[] = [];
  const newer: Record<Id, string> = {};
  for (const [id, { mark, name, savedAt, count }] of marks) {
    let known: Known | undefined = mine()[id];
    if (!known && others.has(id)) continue;
    // Somebody deleted it online, or this person no longer works on it. It stays here, and only here.
    if (known?.project && !there.has(known.project)) { note(id, GONE); known = GONE; }
    if (!known?.project) {
      // It may be online from another browser, or from before this one forgot.
      const linked = new Set(Object.values(mine()).map((k) => k.project));
      const same = [...there.values()].find((p) => p.song === id && !linked.has(p.id));
      if (known && !same) continue;
      if (same?.at === String(savedAt) && same.count === String(count)) { note(id, { project: same.id, here: mark, there: same.etag }); continue; }
      known = same && { project: same.id, here: '', there: '' };
    }
    const other = known && there.get(known.project)!;
    const [changed, came] = [known?.here !== mark, !!other && known!.there !== other.etag];
    if (!changed && !came) continue;
    try {
      if (came && (await openAnywhere()).has(id)) { newer[id] = other!.by; continue; }
      useCloud.setState({ busy: `${came ? 'Getting' : 'Saving'} “${name}”` });
      if (!came) await upload(db, id, other?.id ?? `${getSession()!.me.id}.${crypto.randomUUID()}`, other?.etag ?? '');
      else if (changed) await join(db, id, other!);
      else await download(db, other!.id, id);
    } catch (e) {
      if (e instanceof CloudError && [0, 401, 503].includes(e.status)) throw e;
      // Opened just now, or changed by somebody else just now: the next round looks again.
      if ((e as Error).name === 'AbortError' || (e instanceof CloudError && e.status === 409)) continue;
      console.error(e);
      problems.push(`${name}: ${(e as Error).message}`);
      if (e instanceof CloudError && e.status === 507) break;
    }
  }
  useCloud.setState({ newer });
  if (problems.length) throw new Error(problems.join(' '));
}

/** Whether anything here changed since the last time, without asking online. */
export async function needsSync(db: ProjectDb): Promise<boolean> {
  if (!getSession()) return false;
  const [known, others] = [mine(), ofOthers()];
  return [...await db.marks()].some(([id, { mark }]) => (known[id] ? !!known[id].project && known[id].here !== mark : !others.has(id)));
}

let going: Promise<void> | null = null;
/** One at a time, also over several tabs. */
export function sync(db: ProjectDb): Promise<void> {
  if (!getSession() || !useCloud.getState().isHere) return Promise.resolve();
  return going ??= (async () => {
    const work = async () => {
      let problem = '';
      try {
        const projects = await cloudProjects();
        useCloud.setState({ projects });
        showLinks();
        try { await round(db, projects); } catch (e) { problem = (e as Error).message; }
        useCloud.setState({ projects: await cloudProjects() });
      } catch (e) {
        problem ||= (e as Error).message;
        if (e instanceof CloudError && e.status === 401) { setSession(null); useCloud.setState({ me: null, projects: [], links: {} }); }
      }
      useCloud.setState({ busy: '', problem, ...(!problem && { syncedAt: Date.now() }) });
    };
    useCloud.setState({ busy: 'Looking for changes' });
    try {
      if (globalThis.navigator?.locks) await navigator.locks.request('sawtlab-sync', { ifAvailable: true }, async (lock) => { if (lock) await work(); else useCloud.setState({ busy: '' }); });
      else await work();
    } finally { going = null; }
  })();
}
/** A round that begins after now. */
const again = async (db: ProjectDb): Promise<void> => { await going?.catch(() => {}); await sync(db); };

/** Bring a project here that is only online. Gives the id of its song. */
export async function bring(db: ProjectDb, project: CloudProject): Promise<Id> {
  const known = Object.entries(mine()).find(([, k]) => k.project === project.id)?.[0];
  const bin = new Set((await db.deleted()).songs.map((s) => s.id));
  // Among the deleted ones it may have changes that were never sent, so it comes back as it is, and the next round compares.
  if (known && bin.has(known)) { await db.unbin(known); await again(db); return known; }
  const here = await db.marks();
  if (known && here.has(known)) return known;
  const { song } = project;
  if (!known && (bin.has(song) || here.has(song))) {
    if (mine()[song]?.project) throw new Error(`“${project.name}” is here already as a project of your own. Delete that one for good first.`);
    // The same song, such as from before leaving the project. Both states stay.
    if (bin.has(song)) await db.unbin(song);
    note(song, { project: project.id, here: '', there: '' });
    await again(db);
    return song;
  }
  const id = known ?? (/^[\w.-]{1,80}$/.test(song) ? song : crypto.randomUUID());
  await download(db, project.id, id);
  return id;
}
/** Put a song online that was deleted there, or that came from somebody else's project, as a project of one's own. */
export function keepOnline(db: ProjectDb, id: Id): Promise<void> { note(id, undefined); return again(db); }

const show = (project: string, people: People): void => useCloud.setState((s) => ({ projects: s.projects.map((p) => (p.id === project ? { ...p, ...people } : p)) }));
const drop = (project: string): void => {
  const id = Object.entries(mine()).find(([, k]) => k.project === project)?.[0];
  // So that the next round doesn't send it again.
  if (id) note(id, GONE);
  useCloud.setState((s) => ({ projects: s.projects.filter((p) => p.id !== project) }));
};
/** Delete a project online, for everybody. The song in this browser stays. */
export async function dropOnline(project: string): Promise<void> { await call(`projects/${project}`, { method: 'DELETE' }); drop(project); }
export async function invite(project: string, email: string): Promise<void> { show(project, await post(`projects/${project}/invite`, { email })); }
/** Somebody who works on it or is invited. Whoever leaves keeps the song in this browser. */
export async function remove(project: string, person: string): Promise<void> {
  const people = await post<People | { ok: true }>(`projects/${project}/remove`, { person });
  if ('ok' in people) drop(project); else show(project, people);
}
/** Turn the Project Link on or off. Turned on again it is another one. */
export async function projectLink(project: string, on: boolean): Promise<void> { show(project, await post(`projects/${project}/link`, { on })); }
export async function answer(db: ProjectDb, project: CloudProject, yes: boolean): Promise<Id | null> {
  await post(`projects/${project.id}/answer`, { yes });
  useCloud.setState({ projects: await cloudProjects() });
  return yes ? bring(db, project) : null;
}
/** Join by a Project Link. Gives the id of the song here. */
export async function joinBy(db: ProjectDb, link: string): Promise<Id> {
  const { id } = await post<{ id: string }>('join', { link });
  const projects = await cloudProjects();
  useCloud.setState({ projects });
  const known = Object.entries(mine()).find(([, k]) => k.project === id)?.[0];
  return known && (await db.marks()).has(known) ? known : bring(db, projects.find((p) => p.id === id)!);
}

/**
 * A link to one revision. Whoever has it can listen to `mix`, a finished file, and only with `fork` gets the song itself to
 * go on with. Gives its token.
 */
export async function shareRevision(db: ProjectDb, id: Id, { revision, label, name, fork, mix }: { revision: Id; label: string; name: string; fork: boolean; mix: Blob }): Promise<string> {
  await again(db);
  const it = projectOf(useCloud.getState(), id);
  if (!it) throw new Error(useCloud.getState().problem || 'This song isn\'t online yet. Try again in a moment.');
  const song = await db.load(revision);
  const sounds = fork ? (await sendSounds(db, it.id, Object.keys(song.assets))).sounds : {};
  const data = fork ? btoa([...new Uint8Array(await (await zip(JSON.stringify({ project: song, sounds }))).arrayBuffer())].map((x) => String.fromCharCode(x)).join('')) : '';
  const { token } = await post<{ token: string }>(`projects/${it.id}/share`, { revision, label, name, fork, sounds: Object.values(sounds).map((s) => s.sha), data });
  const end = async () => useCloud.setState({ projects: await cloudProjects() });
  try { await call(`projects/${it.id}/share/${token}`, { method: 'PUT', body: mix }); } catch (e) { await unshare(it.id, token).catch(console.warn); throw e; }
  await end();
  return token;
}
export async function unshare(project: string, token: string): Promise<void> { show(project, await ask(`projects/${project}/share/${token}`, { method: 'DELETE' })); }
export const mixBy = async (token: string): Promise<Blob> => (await (await call(`open/${token}/mix`, { token: null })).blob()).slice(0, undefined, 'audio/mpeg');
/** Somebody's revision as a song of one's own. Their project stays as it is. */
export async function forkBy(db: ProjectDb, token: string): Promise<Id> {
  const { project, sounds } = JSON.parse(await unzip(await (await call(`open/${token}/song`, { token: null })).blob())) as { project: Project; sounds: Sounds };
  const files = await getSounds(db, sounds, `open/${token}`, null);
  const id = crypto.randomUUID(), savedAt = Date.now();
  await db.importSong({ info: { name: project.name, savedAt, createdAt: savedAt }, project: { ...project, id }, versions: [], assets: Object.keys(project.assets) }, files);
  return id;
}
