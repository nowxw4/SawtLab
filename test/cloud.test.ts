/** Accounts and projects online: the server, and several people and devices that use it. */
import { beforeEach, expect, it, vi } from 'vitest';
import { FakeDb, openFake } from './fake-db.ts';
import { encodeWav } from '../src/export/wav.ts';
import { addRegion, addTrack, newAudioRegion, newProject, newTrack } from '../src/model/ops.ts';
import type { Project } from '../src/model/types.ts';
import { ProjectDb } from '../src/storage/db.ts';
import worker from '../server/worker.js';
import { FakeBucket } from '../server/fake-bucket.mjs';
import { changePassword, deleteAccount, recover, signIn, signOut, signUp } from '../src/cloud/account.ts';
import { ask, call, type CloudProject, getSession, openLink, post, readKey, showKey } from '../src/cloud/client.ts';
import { answer, bring, dropOnline, forkBy, invite, joinBy, keepOnline, mixBy, needsSync, projectLink, projectOf, remove, shareRevision, sync, unshare, useCloud } from '../src/cloud/sync.ts';

let bucket: any, env: any, sent: { method: string; path: string; bytes: number }[], address: string;
/** What a browser keeps. */
interface Device { db: ProjectDb; idb: FakeDb; local: Map<string, string> }
const device = (): Device => ({ db: new ProjectDb(crypto.randomUUID()), idb: new FakeDb(), local: new Map() });
const on = (d: Device): ProjectDb => {
  vi.stubGlobal('indexedDB', openFake(d.idb));
  vi.stubGlobal('localStorage', { getItem: (k: string) => d.local.get(k) ?? null, setItem: (k: string, v: string) => d.local.set(k, v), removeItem: (k: string) => d.local.delete(k) });
  d.db.author = () => getSession()?.me.name;
  return d.db;
};
const PASSWORD = 'correct horse';
const join = (name: string, more: object = { code: 'let me in' }) => signUp({ name, email: `${name}@example.com`, password: PASSWORD, ...more });
const person = async (name: string, more?: object): Promise<Device> => { const d = device(); on(d); await join(name, more); return d; };
const synced = async (d: Device) => { await sync(on(d)); expect(useCloud.getState().problem).toBe(''); };
const online = (d: Device, id: string): CloudProject => { on(d); return projectOf(useCloud.getState(), id)!; };
const wav = (level: number) => {
  const buffer = new AudioBuffer({ length: 44100, numberOfChannels: 1, sampleRate: 44100 });
  buffer.copyToChannel(Float32Array.from({ length: 44100 }, (_, i) => level * Math.sin(i / 10)), 0);
  return encodeWav(buffer, 16);
};
const asset = (id: string) => ({ id, name: id, kind: 'audio' as const, ext: 'wav', duration: 1 });
function song(name: string): Project {
  const t = newTrack('audio', 'صوتي');
  return addRegion(addTrack({ ...newProject(name), assets: { a: asset('a') } }, t), t.id, newAudioRegion('a', 0, 1, 'a'));
}
const keys = (part: string): string[] => [...bucket.files.keys()].filter((k: string) => k.includes(part));
beforeEach(() => {
  bucket = new FakeBucket();
  env = { BUCKET: bucket, INVITE: 'let me in', ASSETS: { fetch: () => new Response('the page') } };
  sent = [];
  address = '1.1.1.1';
  useCloud.setState({ isHere: true, me: null, problem: '', projects: [], links: {}, newer: {}, syncedAt: null, busy: '' });
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    const body = init.body === undefined ? undefined : Buffer.from(await new Response(init.body as BodyInit).arrayBuffer());
    sent.push({ method: init.method ?? 'GET', path: path.slice(6), bytes: body?.length ?? 0 });
    return worker.fetch(new Request(new URL(path, 'https://studio.test/'), { ...init, body, headers: { ...init.headers as object, 'cf-connecting-ip': address, ...(body && { 'content-length': String(body.length) }) } }), env);
  });
});

it('makes an account only with the invite code, and signs in only with the password', async () => {
  on(device());
  await expect(ask('projects')).rejects.toMatchObject({ status: 401 });
  await expect(join('sara', { code: 'guess' })).rejects.toThrow('invite code');
  await expect(signUp({ name: 'x', email: 'nothing', password: PASSWORD, code: 'let me in' })).rejects.toThrow('email address');
  const recovery = await join('sara');
  expect(getSession()!.me).toMatchObject({ name: 'sara', email: 'sara@example.com' });
  await expect(join('sara')).rejects.toThrow('Sign in instead');
  const stored = [...bucket.files.values()].map((f: any) => `${f.key} ${f.data}`).join('\n');
  for (const secret of [PASSWORD, recovery, getSession()!.token]) expect(stored).not.toContain(secret);
  await signOut();
  expect(getSession()).toBeNull();
  await expect(signIn('sara@example.com', 'wrong one')).rejects.toThrow('isn\'t right');
  await expect(signIn('nobody@example.com', PASSWORD)).rejects.toThrow('The email or the password');
  await signIn(' Sara@Example.com', PASSWORD);
  const old = getSession()!;
  // A forgotten password, and then the old browser and the old code are out.
  on(device());
  await expect(recover('sara@example.com', 'A'.repeat(32), 'a new password')).rejects.toThrow('recovery code');
  const next = await recover('sara@example.com', recovery, 'a new password');
  expect(next).not.toBe(recovery);
  await expect(ask('me', { token: old.token })).rejects.toMatchObject({ status: 401 });
  await expect(recover('sara@example.com', recovery, 'once more')).rejects.toThrow('recovery code');
  await changePassword('a new password', 'and another');
  await expect(signIn('sara@example.com', 'a new password')).rejects.toThrow();
  await signIn('sara@example.com', 'and another');
  expect([readKey(showKey(next).toLowerCase()), readKey('abc')]).toEqual([next, null]);
  env = { ASSETS: env.ASSETS };
  expect(await ask('here')).toEqual({ storage: false });
  await expect(ask('me')).rejects.toMatchObject({ status: 503 });
});

it('slows down who guesses passwords', async () => {
  await person('sara');
  const guess = (i: number) => post('account/in', { email: 'sara@example.com', password: String(i).padStart(64, '0') });
  for (let i = 0; i < 10; i++) await expect(guess(i)).rejects.toMatchObject({ status: 403 });
  address = '2.2.2.2';
  await expect(guess(11)).rejects.toMatchObject({ status: 429 });
  // Whoever is signed in stays so.
  expect(await ask('me')).toMatchObject({ me: { name: 'sara' } });
});

it('a second device gets the song with every revision, and a new revision sends only its change', async () => {
  const mac = await person('sara');
  let p = song('أغنية');
  await on(mac).save(p, new Map([['a', wav(0.5)]]));
  await on(mac).snapshot(p.id, 'First');
  await synced(mac);
  const sounds = sent.filter((x) => x.method === 'PUT' && x.path.includes('/sounds/'));
  expect(sounds.length).toBe(1);
  // Smaller than the recording, and yet the same afterwards.
  expect(sounds[0]!.bytes).toBeLessThan(wav(0.5).size);
  expect(await needsSync(mac.db)).toBe(false);
  sent = [];
  const states = [p];
  for (const bpm of [90, 91, 92]) { p = { ...p, bpm }; states.push(p); await mac.db.save(p); await mac.db.snapshot(p.id, `At ${bpm}`); }
  expect(await needsSync(mac.db)).toBe(true);
  await synced(mac);
  const put = sent.filter((x) => x.method === 'PUT');
  expect(put.length).toBe(1);
  expect(put[0]!.bytes).toBeLessThan(1600);
  sent = [];
  await synced(mac);
  expect(sent.filter((x) => x.method === 'PUT')).toEqual([]);

  const phone = device();
  on(phone);
  await signIn('sara@example.com', PASSWORD);
  await synced(phone);
  const [there] = useCloud.getState().projects;
  expect([there!.name, there!.count, there!.role]).toEqual(['أغنية', '4', 'owner']);
  expect(await bring(phone.db, there!)).toBe(p.id);
  expect(await phone.db.load(p.id)).toEqual(p);
  const { revisions } = await phone.db.history(p.id);
  expect(revisions.map((r) => [r.label, r.by])).toEqual([['At 92', 'sara'], ['At 91', 'sara'], ['At 90', 'sara'], ['First', 'sara']]);
  expect(await Promise.all(revisions.map((r) => phone.db.load(r.id)))).toEqual([...states].reverse());
  expect(Buffer.from(await (await phone.db.asset('a'))!.arrayBuffer()).equals(Buffer.from(await wav(0.5).arrayBuffer()))).toBe(true);
  await phone.db.save({ ...p, name: 'From the phone' });
  await synced(phone);
  await synced(mac);
  expect((await mac.db.load(p.id)).name).toBe('From the phone');
  // A browser that forgot what it had sent makes no second project of it.
  mac.local.delete('sawtlab:synced');
  await synced(mac);
  expect([(await mac.db.list()).length, keys('/song').length]).toEqual([1, 1]);
});

it('a friend joins by the Project Link, records, and both see it with who saved it', async () => {
  const sara = await person('sara');
  const p = song('Ours');
  await sara.db.save(p, new Map([['a', wav(0.5)]]));
  await synced(sara);
  const project = online(sara, p.id).id;
  await projectLink(project, true);
  const link = online(sara, p.id).link!;
  expect(await openLink(link)).toEqual({ kind: 'project', owner: 'sara', people: 1, name: 'Ours' });

  // Without the studio's code, because the link vouches for them.
  const omar = await person('omar', { link });
  expect(await joinBy(omar.db, link)).toBe(p.id);
  await omar.db.save({ ...await omar.db.load(p.id), assets: { a: asset('a'), b: asset('b') }, bpm: 70 }, new Map([['b', wav(0.2)]]));
  await omar.db.snapshot(p.id, 'With guitar');
  await synced(omar);
  // Only the owner hands out links, invites, removes and deletes.
  expect(online(omar, p.id)).toMatchObject({ role: 'collaborator', owner: { name: 'sara' }, people: [{ name: 'omar' }], link: null });
  for (const job of [() => projectLink(project, true), () => invite(project, 'x@example.com'), () => dropOnline(project)]) await expect(job()).rejects.toMatchObject({ status: 403 });

  await synced(sara);
  expect((await sara.db.load(p.id)).bpm).toBe(70);
  expect((await sara.db.history(p.id)).revisions.map((r) => [r.label, r.by])).toEqual([['With guitar', 'omar']]);
  expect(await sara.db.asset('b')).toBeDefined();
  expect(online(sara, p.id)).toMatchObject({ by: 'omar', people: [{ name: 'omar' }] });

  // A replaced link no longer works, and who was removed gets nothing more, but keeps the song.
  await projectLink(project, true);
  await expect(openLink(link)).rejects.toMatchObject({ status: 404 });
  await remove(project, online(sara, p.id).people[0]!.id);
  on(omar);
  await expect(call(`projects/${project}/song`)).rejects.toMatchObject({ status: 404 });
  await synced(omar);
  expect([(await omar.db.list()).length, useCloud.getState().projects.length]).toEqual([1, 0]);
  await omar.db.save({ ...p, bpm: 1 + p.bpm });
  await synced(omar);
  await synced(sara);
  expect((await sara.db.load(p.id)).bpm).toBe(70);
  // It becomes a project of their own when they say so.
  await keepOnline(on(omar), p.id);
  expect(online(omar, p.id)).toMatchObject({ role: 'owner', owner: { name: 'omar' } });
});

it('two people who change a song at once lose nothing, and get no second song', async () => {
  const sara = await person('sara');
  const p = song('Ours');
  await sara.db.save(p, new Map([['a', wav(0.5)]]));
  await synced(sara);
  await projectLink(online(sara, p.id).id, true);
  const link = online(sara, p.id).link!;
  const omar = await person('omar', { link });
  await joinBy(omar.db, link);
  await omar.db.save({ ...p, bpm: 77 });
  await omar.db.snapshot(p.id, 'Slower');
  await omar.db.save({ ...p, bpm: 78 });
  await synced(omar);
  await new Promise((r) => setTimeout(r, 5));
  await on(sara).save({ ...p, bpm: 88 });
  await synced(sara);
  const look = async (d: Device) => {
    const db = on(d);
    const versions = await db.versions(p.id);
    return { songs: (await db.list()).length, bpm: (await db.load(p.id)).bpm, versions: await Promise.all(versions.map(async (v) => [v.label, v.by, (await db.load(v.id)).bpm])) };
  };
  const both = { songs: 1, bpm: 88, versions: [['omar\'s version', 'omar', 78], ['Slower', 'omar', 77]] };
  expect(await look(sara)).toEqual(both);
  await synced(omar);
  expect(await look(omar)).toEqual(both);
  await synced(sara); await synced(omar);
  expect(await look(sara)).toEqual(both);
  expect(keys('/song').length).toBe(1);
});

it('invites by email who has an account, and they say yes or no', async () => {
  const sara = await person('sara');
  const omar = await person('omar');
  const p = song('Ours');
  await on(sara).save(p, new Map([['a', wav(0.5)]]));
  await synced(sara);
  // `me` is whoever signed up last in this test, and the session is the browser's.
  const project = online(sara, p.id).id;
  await expect(invite(project, 'nobody@example.com')).rejects.toThrow('Project Link');
  await expect(invite(project, 'sara@example.com')).rejects.toThrow('That\'s you');
  await invite(project, 'Omar@example.com');
  expect(online(sara, p.id).invited.map((x) => x.name)).toEqual(['omar']);
  await synced(omar);
  const [there] = useCloud.getState().projects;
  expect(there).toMatchObject({ role: 'invited', name: 'Ours', people: [], invited: [] });
  await expect(call(`projects/${project}/song`)).rejects.toMatchObject({ status: 403 });
  expect(await answer(omar.db, there!, true)).toBe(p.id);
  expect((await omar.db.load(p.id)).name).toBe('Ours');
  await remove(project, getSession()!.me.id);
  expect(useCloud.getState().projects).toEqual([]);
  await synced(sara);
  expect(online(sara, p.id).people).toEqual([]);
  await invite(project, 'omar@example.com');
  await synced(omar);
  await answer(omar.db, useCloud.getState().projects[0]!, false);
  expect([useCloud.getState().projects, keys('invites/')]).toEqual([[], []]);
  // Invited once more, the song that stayed here goes on.
  await synced(sara);
  await invite(project, 'omar@example.com');
  await synced(omar);
  expect(await answer(omar.db, useCloud.getState().projects[0]!, true)).toBe(p.id);
  expect((await omar.db.list()).length).toBe(1);
});

it('a revision link plays one revision, and gives the tracks only when copies are allowed', async () => {
  const sara = await person('sara');
  const p = song('Ours');
  await sara.db.save(p, new Map([['a', wav(0.5)]]));
  const { id: revision } = await sara.db.snapshot(p.id, 'Rough mix');
  const share = (fork: boolean) => shareRevision(on(sara), p.id, { revision, label: 'Rough mix', name: 'Ours', fork, mix: new Blob(['the mix']) });
  const closed = await share(false), open = await share(true);
  const project = online(sara, p.id).id;
  expect(online(sara, p.id).shares.map((s) => [s.token, s.fork])).toEqual([[closed, false], [open, true]]);

  const visitor = device();
  on(visitor);
  expect(await openLink(closed)).toMatchObject({ kind: 'revision', name: 'Ours', label: 'Rough mix', by: 'sara', fork: false });
  expect(await (await mixBy(closed)).text()).toBe('the mix');
  await expect(forkBy(visitor.db, closed)).rejects.toThrow('only be listened to');
  const sound = keys('/sounds/')[0]!.split('/').pop();
  await expect(call(`open/${closed}/sounds/${sound}`)).rejects.toMatchObject({ status: 403 });
  await expect(call(`open/${open}/sounds/${'0'.repeat(64)}`)).rejects.toMatchObject({ status: 404 });
  const copy = await forkBy(visitor.db, open);
  expect(copy).not.toBe(p.id);
  expect(await visitor.db.load(copy)).toEqual({ ...p, id: copy });
  expect(await visitor.db.asset('a')).toBeDefined();

  // Its sound stays while the link does, also when the song no longer uses it.
  bucket.now = () => Date.now() - 2 * 86_400_000;
  for (const f of bucket.files.values()) f.uploaded = new Date(bucket.now());
  await on(sara).deleteVersion(revision);
  await sara.db.save({ ...p, assets: {}, tracks: [] });
  await synced(sara);
  expect(keys('/sounds/').length).toBe(1);
  await unshare(project, open);
  await expect(openLink(open)).rejects.toMatchObject({ status: 404 });
  await sara.db.save({ ...p, assets: {}, tracks: [], bpm: 61 });
  await synced(sara);
  expect(keys('/sounds/').length).toBe(0);
});

it('keeps people out of what isn\'t theirs', async () => {
  const sara = await person('sara');
  const p = song('Secret');
  await sara.db.save(p, new Map([['a', wav(0.5)]]));
  await synced(sara);
  const project = online(sara, p.id).id;
  const eve = await person('eve');
  for (const [path, init] of [
    ['song', {}], ['sounds', {}], ['song', { method: 'PUT', body: 'x' }], ['', { method: 'DELETE' }], ['link', { method: 'POST', body: '{"on":true}' }], ['answer', { method: 'POST', body: '{"yes":true}' }],
    ['share', { method: 'POST', body: '{}' }], ['tidy', { method: 'POST', body: '{}' }],
  ] as [string, RequestInit][]) await expect(call(`projects/${project}${path && `/${path}`}`, init)).rejects.toMatchObject({ status: 404 });
  // Nor can anybody begin a project in the place of somebody else.
  await expect(call(`projects/${project.split('.')[0]}.${crypto.randomUUID()}/song`, { method: 'PUT', body: 'x' })).rejects.toMatchObject({ status: 404 });
  for (const path of ['projects/..%2Fx', 'projects?after=data', 'open/../accounts', 'accounts']) await expect(call(path)).rejects.toMatchObject({ status: expect.any(Number) });
  expect(useCloud.getState().projects).toEqual([]);
  // Another person in the same browser: the first one's songs don't go into their account.
  on(sara);
  await signOut();
  await signIn('eve@example.com', PASSWORD);
  await synced(sara);
  expect(useCloud.getState().projects).toEqual([]);
  void eve;
});

it('stops before the free storage is used up, and takes no sound that arrived damaged', async () => {
  const sara = await person('sara');
  const p = song('One');
  await sara.db.save(p, new Map([['a', wav(0.5)]]));
  await synced(sara);
  const { id, etag } = online(sara, p.id);
  await expect(call(`projects/${id}/sounds/${'1'.repeat(64)}`, { method: 'PUT', body: 'hello' })).rejects.toMatchObject({ status: 500 });
  env.PERSON_GB = '0.0000001';
  await expect(call(`projects/${id}/song`, { method: 'PUT', body: 'x'.repeat(9999), headers: { 'x-after': etag } })).rejects.toThrow('Your online storage is full');
  env.PERSON_GB = '1';
  env.TOTAL_GB = '0.0000001';
  await expect(call(`projects/${id}/song`, { method: 'PUT', body: 'x'.repeat(9999), headers: { 'x-after': etag } })).rejects.toThrow('of this studio is full');
});

it('deletes online only when asked, and a deleted account leaves nothing', async () => {
  const sara = await person('sara');
  const [one, two] = [song('One'), { ...song('🎤'.repeat(100)), assets: {}, tracks: [] }];
  await sara.db.save(one, new Map([['a', wav(0.5)]]));
  await sara.db.save(two);
  await synced(sara);
  expect(online(sara, two.id).name).toBe('🎤'.repeat(70));
  // Gone from this browser, as when somebody clears it: nothing online may go with it.
  await sara.db.bin(one.id);
  await sara.db.delete(one.id);
  await synced(sara);
  expect(useCloud.getState().projects.length).toBe(2);
  await dropOnline(online(sara, two.id).id);
  await synced(sara);
  expect([useCloud.getState().projects.map((x) => x.name), (await sara.db.list()).length]).toEqual([['One'], 1]);
  // Under Deleted songs with a change that was never sent, it comes back with it.
  const [there] = useCloud.getState().projects;
  await bring(sara.db, there!);
  await sara.db.save({ ...one, bpm: 66 });
  await sara.db.bin(one.id);
  await bring(sara.db, there!);
  expect((await sara.db.load(one.id)).bpm).toBe(66);
  await projectLink(there!.id, true);
  await expect(deleteAccount('wrong')).rejects.toThrow('password');
  await deleteAccount(PASSWORD);
  expect([...bucket.files.keys()].filter((k: string) => !k.startsWith('tries/'))).toEqual([]);
  expect((await sara.db.list()).length).toBe(2);
  // Without a connection it says so, and nothing changes.
  await join('sara');
  vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
  await sync(sara.db);
  expect(useCloud.getState().problem).toContain('no connection');
});
