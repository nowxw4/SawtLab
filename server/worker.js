/**
 * Accounts, songs with their revisions, and working on them together, kept in one Cloudflare R2 bucket. It runs beside
 * the website as `_worker.js` and answers only what begins with /api/.
 *
 *   accounts/<SHA-256 of the email>     who somebody is, and how to check their password
 *   sessions/<SHA-256 of the token>     a browser that is signed in
 *   mine/<person>/<project>             which projects somebody has or works on
 *   invites/<person>/<project>          which they are invited to
 *   data/<owner>/<project>/about        who works on it, its Project Link and its revision links
 *   data/<owner>/<project>/song         the song with its revisions, gzipped JSON made by src/cloud/sync.ts
 *   data/<owner>/<project>/sounds/<SHA-256>, .../shared/<token>, .../mix/<token>
 *   links/<token>                       what a link leads to
 *   tries/<SHA-256>                     wrong passwords and codes, to slow down whoever guesses
 *
 * A browser stretches the password (600,000 rounds, src/cloud/account.ts) before it sends it: Cloudflare's free plan has
 * only 10 ms for a request. What arrives is salted and hashed once more, so the bucket alone signs nobody in.
 *
 * Settings: the bucket as BUCKET, and INVITE, the code a new person has to know unless they come by a Project Link.
 * Optional: TOTAL_GB and PERSON_GB.
 */
const GB = 1e9;
/** R2 is free up to 10 GB, so this stays below. */
const TOTAL = 9, PERSON = 1;
/** Cloudflare takes 100 MB in one request. */
const MOST_SOUND = 95e6, MOST_SONG = 20e6, MOST_JSON = 8e6;
const MOST_PEOPLE = 50, MOST_LINKS = 200, PAGE = 50;
const MINUTE = 60_000, DAY = 1440 * MINUTE;
const SIGNED_IN = 90 * DAY, PAUSE = 15 * MINUTE;
/** How long the size of everything is believed before it is counted again. */
const FRESH = MINUTE;
const TOKEN = '[A-Z2-7]{32}';

/** An answer that stops the work. */
class No extends Error { constructor(status, message) { super(message); this.status = status; } }
const no = (status, message) => { throw new No(status, message); };
const SAFE = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const answer = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...SAFE } });
const file = (object) => (object ? new Response(object.body, { headers: { 'content-type': 'application/octet-stream', 'x-etag': object.etag, ...SAFE } }) : no(404, 'This isn\'t stored online any more.'));
const hex = (bytes) => [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (text) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const newToken = () => [...crypto.getRandomValues(new Uint8Array(32))].map((x) => LETTERS[x % 32]).join('');
const newId = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const words = (value, most) => String(value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, most);

async function read(bucket, key) { const o = await bucket.get(key); return o ? JSON.parse(await new Response(o.body).text()) : null; }
const write = (bucket, key, value) => bucket.put(key, JSON.stringify(value));
/** Change something that others may change at the same moment. `work` gets what is there and returns what it becomes. */
async function change(bucket, key, work) {
  for (let i = 0; i < 6; i++) {
    const old = await bucket.get(key);
    if (!old) no(404, 'This project isn\'t online any more.');
    const next = work(JSON.parse(await new Response(old.body).text()));
    if (await bucket.put(key, JSON.stringify(next), { onlyIf: { etagMatches: old.etag } })) return next;
  }
  return no(409, 'Somebody else is changing this right now. Try again.');
}
async function* all(bucket, prefix) {
  let cursor;
  do {
    const page = await bucket.list({ prefix, cursor });
    yield* page.objects;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}
async function erase(bucket, prefix) {
  const keys = [];
  for await (const o of all(bucket, prefix)) keys.push(o.key);
  for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
  counted.at = 0;
}
async function sizeOf(bucket, prefix) {
  let size = 0;
  for await (const o of all(bucket, prefix)) size += o.size;
  return size;
}

let counted = { bucket: null, at: 0, size: 0 };
async function makeRoom(env, owner, bytes, isMine) {
  const { BUCKET: bucket } = env;
  if (counted.bucket !== bucket || Date.now() - counted.at > FRESH) counted = { bucket, at: Date.now(), size: await sizeOf(bucket, 'data/') };
  if (counted.size + bytes > (Number(env.TOTAL_GB) || TOTAL) * GB) no(507, 'The online storage of this studio is full.');
  if (await sizeOf(bucket, `data/${owner}/`) + bytes > (Number(env.PERSON_GB) || PERSON) * GB) no(507, isMine ? 'Your online storage is full. Delete songs there that you don\'t need online.' : 'The online storage of this project\'s owner is full.');
  counted.size += bytes;
}

/** Wrong passwords and codes are counted, for the account and for the address they come from. */
async function guarded(bucket, names, work) {
  const keys = await Promise.all(names.map(async ([name, most]) => [`tries/${await sha(name)}`, most]));
  const now = Date.now();
  const tries = await Promise.all(keys.map(async ([key]) => { const t = await read(bucket, key); return t && t.until > now ? t : null; }));
  if (tries.some((t, i) => t && t.n >= keys[i][1])) no(429, 'There were too many wrong tries. Wait 15 minutes, then try again.');
  try { return await work(); } catch (e) {
    if (e instanceof No && e.status === 403) await Promise.all(keys.map(([key], i) => write(bucket, key, { n: (tries[i]?.n ?? 0) + 1, until: now + PAUSE }).catch(console.error)));
    throw e;
  }
}
const from = (request) => `ip ${request.headers.get('cf-connecting-ip') ?? 'unknown'}`;

const SECRET = /^[0-9a-f]{64}$/;
const emailOf = (value) => { const e = String(value ?? '').trim().toLowerCase(); return /^[^\s@]{1,64}@[^\s@]{1,180}\.[^\s@]{2,}$/.test(e) ? e : no(400, 'This isn\'t an email address.'); };
const checked = async (password, salt) => sha(`${salt}:${SECRET.test(password) ? password : no(400, 'The password is missing.')}`);
const shown = ({ id, name, email }) => ({ id, name, email });
async function signedIn(bucket, account, key) {
  const token = newToken();
  await write(bucket, `sessions/${await sha(token)}`, { account: key, epoch: account.epoch, until: Date.now() + SIGNED_IN });
  return { token, me: shown(account) };
}
async function whoIs(request, bucket) {
  const token = new RegExp(`^Bearer (${TOKEN})$`).exec(request.headers.get('authorization') ?? '')?.[1] ?? no(401, 'Sign in first.');
  const session = await read(bucket, `sessions/${await sha(token)}`);
  const account = session && session.until > Date.now() ? await read(bucket, session.account) : null;
  // A new password ends what was signed in with the old one.
  if (!account || account.epoch !== session.epoch) no(401, 'You are signed out. Sign in again.');
  return { ...account, key: session.account, session: `sessions/${await sha(token)}` };
}

const placeOf = (project) => { const [owner, id] = project.split('.'); return `data/${owner}/${id}/`; };
const roleOf = (about, me) => (about.owner.id === me.id ? 'owner' : about.people.some((p) => p.id === me.id) ? 'collaborator' : about.invited.some((p) => p.id === me.id) ? 'invited' : null);
/** What everybody who works on a project may know of it. Only its owner hands out the Project Link. */
const tellOf = (about, me) => { const role = roleOf(about, me); return role === 'invited' ? { role, owner: about.owner, people: [], invited: [], link: null, shares: [] } : { role, owner: about.owner, people: about.people, invited: about.invited, link: role === 'owner' ? about.link : null, shares: about.shares }; };
async function join(bucket, project, me) {
  const about = await change(bucket, `${placeOf(project)}about`, (a) => {
    if (a.owner.id === me.id || a.people.some((p) => p.id === me.id)) return a;
    if (a.people.length >= MOST_PEOPLE) no(403, 'This project has no room for more people.');
    return { ...a, people: [...a.people, { id: me.id, name: me.name }], invited: a.invited.filter((p) => p.id !== me.id) };
  });
  await write(bucket, `mine/${me.id}/${project}`, {});
  await bucket.delete(`invites/${me.id}/${project}`);
  return about;
}
async function deleteProject(bucket, project, about) {
  // First what leads there, so nobody finds half of it.
  await bucket.delete([...[about.owner, ...about.people].map((p) => `mine/${p.id}/${project}`), ...about.invited.map((p) => `invites/${p.id}/${project}`), ...[about.link, ...about.shares.map((s) => s.token)].filter(Boolean).map((t) => `links/${t}`)]);
  await erase(bucket, placeOf(project));
}
async function leave(bucket, project, id) {
  const about = await change(bucket, `${placeOf(project)}about`, (a) => ({ ...a, people: a.people.filter((p) => p.id !== id), invited: a.invited.filter((p) => p.id !== id) }));
  await bucket.delete([`mine/${id}/${project}`, `invites/${id}/${project}`]);
  return about;
}

/** Making an account, signing in, and a new password with the recovery code: there is no email from here. */
async function enter(request, env, what) {
  const { BUCKET: bucket, INVITE: invite } = env;
  const given = await request.json();
  const email = emailOf(given.email);
  const key = `accounts/${await sha(email)}`;
  const names = [[`${what} ${email}`, 10], [from(request), 40]];
  if (what === 'new') {
    return guarded(bucket, [[from(request), 40]], async () => {
      const byLink = new RegExp(`^${TOKEN}$`).test(given.link ?? '') && (await read(bucket, `links/${given.link}`))?.kind === 'project';
      if (!byLink && await sha(String(given.code ?? '').trim()) !== await sha(invite.trim())) no(403, given.link ? 'This Project Link doesn\'t work any more. Ask for a new one.' : 'This invite code isn\'t right. Ask the person who runs this studio.');
      const name = words(given.name, 40) || no(400, 'Your name is missing.');
      if (await bucket.head(key)) no(409, 'There is an account with this email already. Sign in instead.');
      const [salt, recovery] = [newToken(), newToken()];
      const account = { id: newId(), email, name, salt, password: await checked(given.password, salt), recovery: await sha(`${salt}:${recovery}`), epoch: 1, at: Date.now() };
      await write(bucket, key, account);
      return answer({ ...await signedIn(bucket, account, key), recovery });
    });
  }
  return guarded(bucket, names, async () => {
    const account = await read(bucket, key);
    if (what === 'in') {
      if (await checked(given.password, account?.salt ?? '') !== account?.password) no(403, 'The email or the password isn\'t right.');
      return answer(await signedIn(bucket, account, key));
    }
    if (!account || await sha(`${account.salt}:${given.recovery}`) !== account.recovery) no(403, 'The email or the recovery code isn\'t right.');
    const [salt, recovery] = [newToken(), newToken()];
    const next = { ...account, salt, password: await checked(given.password, salt), recovery: await sha(`${salt}:${recovery}`), epoch: account.epoch + 1 };
    await write(bucket, key, next);
    return answer({ ...await signedIn(bucket, next, key), recovery });
  });
}

/** What a link shows to anybody who has it. */
async function open(bucket, token, rest) {
  const link = await read(bucket, `links/${token}`) ?? no(404, 'This link doesn\'t work any more. Ask for a new one.');
  const place = placeOf(link.project);
  if (link.kind === 'project') {
    if (rest) no(404, 'There is nothing here.');
    const about = await read(bucket, `${place}about`) ?? no(404, 'This project isn\'t online any more.');
    const song = await bucket.head(`${place}song`);
    return answer({ kind: 'project', owner: about.owner.name, people: about.people.length + 1, name: song?.customMetadata.name ?? '' });
  }
  if (!rest) return answer({ kind: 'revision', name: link.name, label: link.label, by: link.by, at: link.at, fork: link.fork });
  if (rest === 'mix') return file(await bucket.get(`${place}mix/${token}`));
  // The song itself only when whoever made the link allowed copies.
  if (!link.fork) no(403, 'This revision can only be listened to.');
  if (rest === 'song') return file(await bucket.get(`${place}shared/${token}`));
  const sound = /^sounds\/([0-9a-f]{64})$/.exec(rest)?.[1];
  return file(sound && link.sounds.includes(sound) ? await bucket.get(`${place}sounds/${sound}`) : null);
}

async function inProject(request, env, me, project, rest) {
  const { BUCKET: bucket } = env;
  const { method } = request;
  const place = placeOf(project);
  const about = await read(bucket, `${place}about`);
  const role = about && roleOf(about, me);
  const isNew = !about && project.startsWith(`${me.id}.`) && rest === 'song' && method === 'PUT';
  if (!role && !isNew) no(404, 'This project isn\'t online any more, or you don\'t work on it.');
  const ownerOnly = () => role === 'owner' || no(403, 'Only the owner of this project can do that.');
  const tell = (a) => answer(tellOf(a, me));

  if (rest === 'answer' && method === 'POST') {
    if (role !== 'invited') no(404, 'You aren\'t invited to this any more.');
    if ((await request.json()).yes) { await join(bucket, project, me); return answer({ ok: true }); }
    await leave(bucket, project, me.id);
    return answer({ ok: true });
  }
  if (role === 'invited') no(403, 'Accept the invitation first.');

  const bytes = Number(request.headers.get('content-length'));
  const putFile = async (key, most, options, what) => {
    if (!(bytes > 0)) no(411, 'Its size is missing.');
    if (bytes > most) no(413, what);
    const old = await bucket.head(key);
    await makeRoom(env, project.split('.')[0], bytes - (old?.size ?? 0), role !== 'collaborator');
    return bucket.put(key, request.body, options);
  };
  if (rest === 'song') {
    if (method === 'GET') return file(await bucket.get(`${place}song`));
    if (method === 'PUT') {
      const old = await bucket.head(`${place}song`);
      // Only over the state that the sender knows, so nothing from anybody else gets lost.
      if ((old?.etag ?? '') !== (request.headers.get('x-after') ?? '')) no(409, 'This song was changed by somebody else, or on another device.');
      const customMetadata = { ...Object.fromEntries(['name', 'at', 'count', 'song'].map((k) => [k, (request.headers.get(`x-${k}`) ?? '').slice(0, 900)])), by: encodeURIComponent(me.name) };
      const put = await putFile(`${place}song`, MOST_SONG, { customMetadata, ...(old && { onlyIf: { etagMatches: old.etag } }) }, 'This song has too much in it for the online storage.');
      if (!put) no(409, 'This song was changed by somebody else, or on another device.');
      if (isNew) {
        await write(bucket, `${place}about`, { owner: { id: me.id, name: me.name }, people: [], invited: [], link: null, shares: [], at: Date.now() });
        await write(bucket, `mine/${me.id}/${project}`, {});
      }
      return answer({ etag: put.etag });
    }
  }
  /** Which sounds are there, so the others can be sent. */
  if (rest === 'sounds' && method === 'GET') {
    const sounds = [];
    for await (const o of all(bucket, `${place}sounds/`)) sounds.push(o.key.split('/').pop());
    return answer({ sounds });
  }
  const sound = /^sounds\/([0-9a-f]{64})$/.exec(rest)?.[1];
  if (sound && method === 'GET') return file(await bucket.get(`${place}sounds/${sound}`));
  if (sound && method === 'PUT') {
    // R2 compares it with what arrives, and keeps nothing that differs.
    if (!await bucket.head(`${place}sounds/${sound}`)) await putFile(`${place}sounds/${sound}`, MOST_SOUND, { sha256: sound }, 'This sound is too long for the online storage.');
    return answer({ ok: true });
  }
  /** Delete the sounds that neither the song nor a revision link uses. One that came just now may belong to a song on its way. */
  if (rest === 'tidy' && method === 'POST') {
    const { keep, etag } = await request.json();
    if (!Array.isArray(keep)) no(400, 'Not a list.');
    if ((await bucket.head(`${place}song`))?.etag !== etag) no(409, 'The song changed meanwhile.');
    const links = await Promise.all(about.shares.map((s) => read(bucket, `links/${s.token}`)));
    const used = new Set([...keep, ...links.flatMap((l) => l?.sounds ?? [])]), gone = [];
    for await (const o of all(bucket, `${place}sounds/`)) if (!used.has(o.key.split('/').pop()) && Date.now() - o.uploaded.getTime() > DAY) gone.push(o.key);
    for (let i = 0; i < gone.length; i += 1000) await bucket.delete(gone.slice(i, i + 1000));
    counted.at = 0;
    return answer({ deleted: gone.length });
  }
  if (!rest && method === 'DELETE') { ownerOnly(); await deleteProject(bucket, project, about); return answer({ ok: true }); }

  if (rest === 'invite' && method === 'POST') {
    ownerOnly();
    return guarded(bucket, [[`invite ${me.id}`, 30]], async () => {
      const email = emailOf((await request.json()).email);
      const other = await read(bucket, `accounts/${await sha(email)}`) ?? no(403, 'Nobody has an account with this email yet. Send them the Project Link instead: they can make an account with it.');
      if (other.id === me.id) no(400, 'That\'s you.');
      if (about.people.some((p) => p.id === other.id)) no(400, `${other.name} works on this already.`);
      const next = await change(bucket, `${place}about`, (a) => {
        if (a.people.length + a.invited.length >= MOST_PEOPLE) no(400, 'This project has no room for more people.');
        return { ...a, invited: [...a.invited.filter((p) => p.id !== other.id), { id: other.id, name: other.name }] };
      });
      await write(bucket, `invites/${other.id}/${project}`, {});
      return tell(next);
    });
  }
  if (rest === 'remove' && method === 'POST') {
    const { person } = await request.json();
    if (person !== me.id) ownerOnly();
    if (person === about.owner.id) no(400, 'The owner can\'t leave their own project.');
    if (![...about.people, ...about.invited].some((p) => p.id === person)) return tell(about);
    const next = await leave(bucket, project, person);
    return person === me.id ? answer({ ok: true }) : tell(next);
  }
  /** Turn the Project Link on, replace it, or turn it off. An old one stops working. */
  if (rest === 'link' && method === 'POST') {
    ownerOnly();
    const token = (await request.json()).on ? newToken() : null;
    if (token) await write(bucket, `links/${token}`, { kind: 'project', project });
    let old;
    const next = await change(bucket, `${place}about`, (a) => { old = a.link; return { ...a, link: token }; });
    if (old) await bucket.delete(`links/${old}`);
    return tell(next);
  }
  if (rest === 'share' && method === 'POST') {
    if (bytes > MOST_JSON) no(413, 'This revision is too large for a link.');
    const { revision, label, name, fork, sounds, data } = await request.json();
    if (about.shares.length >= MOST_LINKS) no(400, 'This project has too many revision links. Turn some off first.');
    if (!Array.isArray(sounds) || !sounds.every((s) => SECRET.test(s))) no(400, 'Not a revision.');
    const token = newToken();
    if (fork) {
      const body = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      await makeRoom(env, project.split('.')[0], body.length, role === 'owner');
      await bucket.put(`${place}shared/${token}`, body);
    }
    const share = { revision: words(revision, 80), label: words(label, 200), by: me.name, at: Date.now(), fork: !!fork };
    await write(bucket, `links/${token}`, { kind: 'revision', project, ...share, name: words(name, 200), sounds: fork ? sounds : [] });
    await change(bucket, `${place}about`, (a) => ({ ...a, shares: [...a.shares, { token, ...share, person: me.id }] }));
    return answer({ token });
  }
  const share = new RegExp(`^share/(${TOKEN})$`).exec(rest)?.[1];
  const it = share && about.shares.find((s) => s.token === share);
  if (it && method === 'PUT') { await putFile(`${place}mix/${share}`, MOST_SOUND, {}, 'This song is too long for a link.'); return answer({ ok: true }); }
  if (it && method === 'DELETE') {
    if (it.person !== me.id) ownerOnly();
    await bucket.delete([`links/${share}`, `${place}mix/${share}`, `${place}shared/${share}`]);
    return tell(await change(bucket, `${place}about`, (a) => ({ ...a, shares: a.shares.filter((s) => s.token !== share) })));
  }
  return no(404, 'There is nothing here.');
}

async function api(request, env, url) {
  const { BUCKET: bucket, INVITE: invite } = env;
  const { method } = request;
  const path = url.pathname.slice(5);
  if (path === 'here') return answer({ storage: !!bucket && !!invite });
  if (!bucket || !invite) no(503, 'Accounts aren\'t set up here.');
  const way = /^account\/(new|in|recover)$/.exec(path)?.[1];
  if (way && method === 'POST') return enter(request, env, way);
  const [, token, more] = new RegExp(`^open/(${TOKEN})(?:/(.+))?$`).exec(path) ?? [];
  if (token && method === 'GET') return open(bucket, token, more);

  const me = await whoIs(request, bucket);
  if (path === 'me' && method === 'GET') return answer({ me: shown(me), used: await sizeOf(bucket, `data/${me.id}/`), most: (Number(env.PERSON_GB) || PERSON) * GB });
  if (path === 'account/out' && method === 'POST') { await bucket.delete(me.session); return answer({ ok: true }); }
  if ((path === 'account/password' || path === 'account/delete') && method === 'POST') {
    const { old, password } = await request.json();
    return guarded(bucket, [[`in ${me.email}`, 10]], async () => {
      if (await checked(old, me.salt) !== me.password) no(403, 'Your password isn\'t right.');
      if (path.endsWith('password')) {
        const next = await change(bucket, me.key, (a) => ({ ...a, epoch: a.epoch + 1 }));
        const made = { ...next, password: await checked(password, next.salt) };
        await write(bucket, me.key, made);
        return answer(await signedIn(bucket, made, me.key));
      }
      for (const kind of ['mine', 'invites']) {
        for await (const o of all(bucket, `${kind}/${me.id}/`)) {
          const project = o.key.split('/').pop();
          const about = await read(bucket, `${placeOf(project)}about`);
          if (about?.owner.id === me.id) await deleteProject(bucket, project, about); else if (about) await leave(bucket, project, me.id);
        }
        await erase(bucket, `${kind}/${me.id}/`);
      }
      await erase(bucket, `data/${me.id}/`);
      await bucket.delete([me.key, me.session]);
      return answer({ ok: true });
    });
  }
  if (path === 'projects' && method === 'GET') {
    const [, kind, cursor] = /^(mine|invites)(?: (.+))?$/.exec(url.searchParams.get('after') ?? 'mine') ?? [];
    if (!kind) no(400, 'Not a page.');
    const page = await bucket.list({ prefix: `${kind}/${me.id}/`, cursor, limit: PAGE });
    const projects = await Promise.all(page.objects.map(async ({ key }) => {
      const id = key.split('/').pop();
      const [about, song] = await Promise.all([read(bucket, `${placeOf(id)}about`), bucket.head(`${placeOf(id)}song`)]);
      if (!about || !song || !roleOf(about, me)) { await bucket.delete(key); return null; }
      return { id, ...tellOf(about, me), etag: song.etag, bytes: song.size, ...song.customMetadata };
    }));
    return answer({ projects: projects.filter(Boolean), after: page.truncated ? `${kind} ${page.cursor}` : kind === 'mine' ? 'invites' : null });
  }
  if (path === 'join' && method === 'POST') {
    const { link } = await request.json();
    const to = new RegExp(`^${TOKEN}$`).test(link ?? '') ? await read(bucket, `links/${link}`) : null;
    if (to?.kind !== 'project') no(404, 'This Project Link doesn\'t work any more. Ask for a new one.');
    await join(bucket, to.project, me);
    return answer({ id: to.project });
  }
  const [, project, rest = ''] = /^projects\/([0-9a-f]{32}\.[0-9a-f-]{36})(?:\/(.+))?$/.exec(path) ?? [];
  return project ? inProject(request, env, me, project, rest) : no(404, 'There is nothing here.');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try { return await api(request, env, url); } catch (e) {
      if (e instanceof No) return answer({ error: e.message }, e.status);
      console.error(e);
      return answer({ error: 'The online studio has a problem. Try again later.' }, 500);
    }
  },
};
