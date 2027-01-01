/** Making an account and signing in. */
import { getSession, type Me, post, setSession } from './client.ts';
import { useCloud } from './sync.ts';

const ROUNDS = 600_000;
export const LEAST_PASSWORD = 8;
/**
 * What is sent in place of the password, which never leaves this browser. Trying one costs as much as making this, also
 * for somebody who got hold of everything that is stored. The server hashes it again with a salt of its own.
 */
export async function stretched(email: string, password: string): Promise<string> {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', text.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: ROUNDS, salt: text.encode(`sawtlab:${email.trim().toLowerCase()}`) }, key, 256);
  return [...new Uint8Array(bits)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

interface In { token: string; me: Me; recovery?: string }
function begin({ token, me }: In): void {
  setSession({ token, me });
  useCloud.setState({ me, problem: '', projects: [], syncedAt: null });
}
/** Whoever makes one needs the studio's invite code, or comes by a Project Link. Gives the recovery code, which is shown only once. */
export async function signUp({ name, email, password, code, link }: { name: string; email: string; password: string; code?: string; link?: string }): Promise<string> {
  const made = await post<In>('account/new', { name, email, code, link, password: await stretched(email, password) });
  begin(made);
  return made.recovery!;
}
export async function signIn(email: string, password: string): Promise<void> {
  begin(await post<In>('account/in', { email, password: await stretched(email, password) }));
}
/** A new password with the recovery code. Gives the next one. */
export async function recover(email: string, recovery: string, password: string): Promise<string> {
  const made = await post<In>('account/recover', { email, recovery, password: await stretched(email, password) });
  begin(made);
  return made.recovery!;
}
export async function changePassword(old: string, password: string): Promise<void> {
  const { email } = getSession()!.me;
  const [a, b] = await Promise.all([stretched(email, old), stretched(email, password)]);
  begin(await post<In>('account/password', { old: a, password: b }));
}
export function signedOut(): void {
  setSession(null);
  useCloud.setState({ me: null, projects: [], links: {}, syncedAt: null, problem: '', busy: '', newer: {} });
}
export async function signOut(): Promise<void> {
  // Without a connection this browser forgets it all the same.
  await post('account/out').catch(console.warn);
  signedOut();
}
export async function deleteAccount(password: string): Promise<void> {
  const { email } = getSession()!.me;
  await post('account/delete', { old: await stretched(email, password) });
  signedOut();
}
