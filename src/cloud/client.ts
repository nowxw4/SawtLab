/** Talking to server/worker.js: accounts, projects online, and the links into them. Without one on this site nothing of it shows. */
export interface Me { id: string; name: string; email: string }
interface Session { token: string; me: Me }
const SESSION = 'sawtlab:session';
export const getSession = (): Session | null => { try { return JSON.parse(localStorage.getItem(SESSION) ?? 'null') as Session | null; } catch { return null; } };
export const setSession = (session: Session | null): void => { if (session) localStorage.setItem(SESSION, JSON.stringify(session)); else localStorage.removeItem(SESSION); };

/** The recovery code and the tokens in links: 32 letters and digits, 160 bits. */
export const showKey = (key: string): string => key.match(/.{1,4}/g)!.join('-');
/** What somebody typed, or null when it can't be one. */
export function readKey(text: string): string | null {
  const key = text.toUpperCase().replace(/[\s-]/g, '').replaceAll('0', 'O').replaceAll('1', 'I').replaceAll('8', 'B');
  return /^[A-Z2-7]{32}$/.test(key) ? key : null;
}

export class CloudError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
/** `token`: null asks without saying who it is. */
export async function call(path: string, { token = getSession()?.token ?? null, ...init }: RequestInit & { token?: string | null } = {}): Promise<Response> {
  const response = await fetch(`./api/${path}`, { ...init, cache: 'no-store', headers: { ...init.headers as Record<string, string>, ...(token && { authorization: `Bearer ${token}` }) } })
    .catch((e: unknown) => { throw new CloudError(0, `There is no connection to the online studio. ${(e as Error).message}`); });
  if (response.ok) return response;
  const { error } = await response.json().catch(() => ({})) as { error?: string };
  throw new CloudError(response.status, error ?? `The online studio doesn't answer (${response.status}).`);
}
export const ask = async <T>(path: string, init?: Parameters<typeof call>[1]): Promise<T> => await (await call(path, init)).json() as T;
export const post = <T>(path: string, body: object = {}): Promise<T> => ask<T>(path, { method: 'POST', body: JSON.stringify(body) });

/** Whether this site has one. The plain website answers with a page instead. Null without a connection. */
export const isHere = (): Promise<boolean | null> => ask<{ storage?: boolean }>('here', { token: null }).then((x) => x.storage === true, (e: unknown) => (e instanceof CloudError && !e.status ? null : false));

export interface Person { id: string; name: string }
export interface Share { token: string; revision: string; label: string; by: string; at: number; fork: boolean; person: string }
export interface People { role: 'owner' | 'collaborator' | 'invited'; owner: Person; people: Person[]; invited: Person[]; link: string | null; shares: Share[] }
/** `song` is the id it has in the browser it came from, and `by` who saved it last. */
export interface CloudProject extends People { id: string; etag: string; bytes: number; name: string; at: string; count: string; song: string; by: string }

/** A name that was cut in the middle of a letter must not hide all the others. */
export const nameOf = (name: string | undefined): string => { try { return decodeURIComponent(name ?? '') || 'Song'; } catch { return 'Song'; } };
export const encodeName = (name: string): string => encodeURIComponent([...name].slice(0, 70).join('').replace(/\p{Cs}/gu, ''));
/** Those somebody has, works on, or is invited to. */
export async function cloudProjects(): Promise<CloudProject[]> {
  const all: CloudProject[] = [];
  for (let after: string | null = 'mine'; after;) {
    const page: { projects: CloudProject[]; after: string | null } = await ask(`projects?after=${encodeURIComponent(after)}`);
    all.push(...page.projects.map((p) => ({ ...p, name: nameOf(p.name), by: nameOf(p.by) })));
    ({ after } = page);
  }
  return all;
}

export const space = () => ask<{ used: number; most: number }>('me');
export type Opened = { kind: 'project'; owner: string; people: number; name: string } | { kind: 'revision'; name: string; label: string; by: string; at: number; fork: boolean };
export const openLink = async (token: string): Promise<Opened> => {
  const it = await ask<Opened>(`open/${token}`, { token: null });
  return it.kind === 'project' ? { ...it, name: nameOf(it.name) } : it;
};
export const linkTo = (kind: 'join' | 'revision', token: string): string => `${location.origin}${location.pathname}#${kind}/${token}`;
