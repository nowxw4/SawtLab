/** When the songs here and online are compared, and whether the landing page shows. */
import { create } from 'zustand';
import { getSession, isHere } from '../../cloud/client.ts';
import { needsSync, sync, useCloud } from '../../cloud/sync.ts';
import { db, toast } from '../session.ts';
import { useApp } from '../song.ts';

const HERE = 'sawtlab:online', WITHOUT = 'sawtlab:without-account';
const get = (key: string): boolean => { try { return localStorage.getItem(key) === 'yes'; } catch { return false; } };
const set = (key: string, on: boolean): void => { try { if (on) localStorage.setItem(key, 'yes'); else localStorage.removeItem(key); } catch { /* It is asked again next time. */ } };
/** Whether somebody chose to go on without an account. */
export const useWithout = create<{ on: boolean }>(() => ({ on: get(WITHOUT) }));
export const goWithout = (on: boolean): void => { set(WITHOUT, on); useWithout.setState({ on }); };

const LOOK = 120_000;
let known = (): void => {};
const answered = new Promise<void>((resolve) => { known = resolve; });
/** Until it is known whether this site has accounts, so nobody sees the Library flash before the landing page. */
export const beforeFirst = (): Promise<unknown> => (getSession() || useWithout.getState().on ? Promise.resolve() : Promise.race([answered, new Promise((resolve) => { setTimeout(resolve, 2500); })]));

export function watchCloud(): () => void {
  db.author = () => getSession()?.me.name;
  const now = () => void sync(db).catch(console.error);
  void isHere().then((here) => {
    if (here !== null) set(HERE, here);
    useCloud.setState({ isHere: here ?? get(HERE) });
    known();
    now();
  });
  // Asks online only when there is something to send, or somebody else may have sent something.
  const timer = setInterval(() => {
    if (document.visibilityState !== 'hidden' && useCloud.getState().projects.some((p) => p.people.length)) { now(); return; }
    void needsSync(db).then((needs) => { if (needs) now(); }, console.error);
  }, LOOK);
  let { screen } = useApp.getState();
  const offs = [
    useApp.subscribe((s) => { if (s.screen !== screen) { ({ screen } = s); if (screen === 'start') now(); } }),
    useCloud.subscribe((s, old) => {
      if (s.me && s.me !== old.me) now();
      for (const [id, by] of Object.entries(s.newer)) if (!old.newer[id]) toast({ text: `${by} saved a newer state of this song. Yours stays as it is, and both come together when you go back to the Library.` });
    }),
  ];
  return () => { clearInterval(timer); for (const off of offs) off(); };
}
