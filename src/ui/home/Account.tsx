/** Making an account, signing in, and what somebody can do with their account. */
import { type FormEvent, useEffect, useState } from 'react';
import { changePassword, deleteAccount, LEAST_PASSWORD, recover, signIn, signOut, signUp } from '../../cloud/account.ts';
import { readKey, showKey, space } from '../../cloud/client.ts';
import { sync, useCloud } from '../../cloud/sync.ts';
import { run } from '../actions.ts';
import { Button, Dialog } from '../controls.tsx';
import { askSure, closeDialog, showDialog } from '../dialogs/ask.tsx';
import { formatBytes, formatWhen } from '../format.ts';
import { Failed, PrivacyLink, TermsLink, Text, useJob } from '../online/bits.tsx';
import { db, toast } from '../session.ts';
import { goWithout } from './cloud.ts';
import './account.css';

type Way = 'new' | 'in' | 'recover';
const TITLES: Record<Way, string> = { new: 'Create your account', in: 'Sign in', recover: 'Choose a new password' };
const ACTIONS: Record<Way, string> = { new: 'Create account', in: 'Sign in', recover: 'Save and sign in' };

/** `link`: the Project Link somebody came by, which takes the place of the invite code. */
export function AuthForm({ start = 'new', link, done }: { start?: Way; link?: string; done?(): void }) {
  const [way, setWay] = useState<Way>(start);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const { busy, error, setError, run: work } = useJob();
  const go = (to: Way) => { setWay(to); setError(''); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    void work(async () => {
      let recovery = '';
      if (way === 'in') await signIn(email, password);
      else if (way === 'new') recovery = await signUp({ name, email, password, ...(link ? { link } : { code }) });
      else {
        const key = readKey(code);
        if (!key) throw new Error('A recovery code has 32 letters and digits. You got it when you made your account.');
        recovery = await recover(email, key, password);
      }
      goWithout(false);
      done?.();
      // The page under it may be gone by now, so this is a dialog.
      if (recovery) showDialog(<Recovery code={recovery} />);
    });
  };
  return (
    <form className="form auth" onSubmit={submit} aria-labelledby="auth-title">
      <h2 id="auth-title">{TITLES[way]}</h2>
      {way === 'new' && <Text label="Your name" value={name} onChange={setName} autoComplete="name" maxLength={40} required note="The people you make music with see it." />}
      <Text label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" required />
      {way === 'recover' && <Text label="Recovery code" value={code} onChange={setCode} autoComplete="off" required />}
      <Text label={way === 'recover' ? 'New password' : 'Password'} type="password" value={password} onChange={setPassword} autoComplete={way === 'in' ? 'current-password' : 'new-password'} required minLength={way === 'in' ? undefined : LEAST_PASSWORD} note={way === 'in' ? undefined : `At least ${LEAST_PASSWORD} characters.`} />
      {way === 'new' && !link && <Text label="Invite code" value={code} onChange={setCode} autoComplete="off" required note="From the person who runs this studio." />}
      <Failed>{error}</Failed>
      <Button primary large type="submit" disabled={busy}>{busy ? 'One moment…' : ACTIONS[way]}</Button>
      <p className="auth-ways">
        {way !== 'in' && <button type="button" onClick={() => go('in')}>I have an account</button>}
        {way !== 'new' && <button type="button" onClick={() => go('new')}>Create an account</button>}
        {way === 'in' && <button type="button" onClick={() => go('recover')}>Forgot password</button>}
      </p>
      <p className="dim auth-terms"><TermsLink /> and <PrivacyLink /></p>
    </form>
  );
}

export const openSignIn = (start: 'new' | 'in' = 'in'): void => showDialog(<Dialog title="Your account" onClose={closeDialog}><AuthForm start={start} done={closeDialog} /></Dialog>);

function Recovery({ code }: { code: string }) {
  const [saved, setSaved] = useState(false);
  const [asked, setAsked] = useState(false);
  return (
    <Dialog title="Save your recovery code" onClose={() => { if (saved) closeDialog(); else setAsked(true); }}>
      <div className="cloud">
        <p>If you forget your password, this code is the only way back into your account. SawtLab sends no emails, and it can't show the code again.</p>
        <code className="auth-code">{showKey(code)}</code>
        <Button onClick={() => run(navigator.clipboard.writeText(showKey(code)).then(() => toast({ text: 'The code is copied. Keep it somewhere safe.' })))}>Copy code</Button>
        <label className="auth-saved"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />I saved it somewhere safe</label>
        {asked && !saved && <p className="form-error" role="alert">Save the code first, then tick the box. You can't see it again.</p>}
      </div>
      <div className="ctl-dialog-actions"><Button primary disabled={!saved} onClick={closeDialog}>Continue</Button></div>
    </Dialog>
  );
}

const initials = (name: string): string => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]!.toUpperCase()).join('');
export const Avatar = ({ name }: { name: string }) => <span className="avatar" aria-hidden="true">{initials(name)}</span>;

/** At the top of the Library. */
export function AccountPlace() {
  const me = useCloud((s) => s.me);
  const problem = useCloud((s) => s.problem);
  if (!me) return <Button onClick={() => openSignIn()}>Sign in</Button>;
  return <button type="button" className={`account-place${problem ? ' bad' : ''}`} aria-haspopup="dialog" aria-label={`Your account, ${me.name}${problem ? ', not everything is online' : ''}`} onClick={() => showDialog(<AccountDialog />)}><Avatar name={me.name} /></button>;
}

function AccountDialog() {
  const { me, busy, problem, syncedAt } = useCloud();
  const [room, setRoom] = useState<{ used: number; most: number } | null>(null);
  const [change, setChange] = useState<'password' | 'delete' | null>(null);
  useEffect(() => { space().then(setRoom, console.debug); }, [syncedAt]);
  if (!me) return null;
  return (
    <Dialog title="Your account" onClose={closeDialog}>
      <div className="cloud">
        <div className="account-me"><Avatar name={me.name} /><div><b>{me.name}</b><p className="dim">{me.email}</p></div></div>
        <div className="cloud-key">
          <div><p role="status">{busy ? `${busy}…` : problem ? 'Not everything is online.' : syncedAt ? `Everything is saved online. ${formatWhen(syncedAt)}.` : 'Your songs weren\'t compared yet.'}</p>{room && <p className="dim">You use {formatBytes(room.used)} of {formatBytes(room.most)}.</p>}</div>
          <Button disabled={!!busy} onClick={() => void sync(db)}>Save now</Button>
        </div>
        {problem && <p className="notice" role="alert">{problem}</p>}
        {change === 'password' ? <NewPassword done={() => setChange(null)} /> : change === 'delete' ? <Leave /> : (
          <p className="auth-ways"><button type="button" onClick={() => setChange('password')}>Change password</button><button type="button" onClick={() => setChange('delete')}>Delete account</button></p>
        )}
      </div>
      <div className="ctl-dialog-actions">
        <Button onClick={() => askSure({ title: 'Sign out?', text: 'Your songs stay in this browser, where whoever uses it can open them. Changes go online again when you sign in.', action: 'Sign out', done: () => run(signOut()) })}>Sign out</Button>
        <Button primary onClick={closeDialog}>Done</Button>
      </div>
    </Dialog>
  );
}

function NewPassword({ done }: { done(): void }) {
  const [old, setOld] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run: work } = useJob();
  const submit = (e: FormEvent) => { e.preventDefault(); if (!busy) void work(async () => { await changePassword(old, password); toast({ text: 'Your password is changed. Your other devices are signed out.' }); done(); }); };
  return (
    <form className="form" onSubmit={submit}>
      <Text label="Your password now" type="password" value={old} onChange={setOld} autoComplete="current-password" required />
      <Text label="New password" type="password" value={password} onChange={setPassword} autoComplete="new-password" required minLength={LEAST_PASSWORD} note={`At least ${LEAST_PASSWORD} characters.`} />
      <Failed>{error}</Failed>
      <div className="form-row"><Button primary type="submit" disabled={busy}>Change password</Button><Button onClick={done}>Cancel</Button></div>
    </form>
  );
}
function Leave() {
  const [password, setPassword] = useState('');
  const { busy, error, run: work } = useJob();
  const submit = (e: FormEvent) => { e.preventDefault(); if (!busy) void work(async () => { await deleteAccount(password); closeDialog(); toast({ text: 'Your account is deleted. Your songs are still in this browser.' }); }); };
  return (
    <form className="form" onSubmit={submit}>
      <p>This deletes your account and everything you own online for good, also for the people you work with. Songs in this browser stay.</p>
      <Text label="Your password" type="password" value={password} onChange={setPassword} autoComplete="current-password" required />
      <Failed>{error}</Failed>
      <div className="form-row"><Button danger type="submit" disabled={busy || !password}>Delete my account</Button></div>
    </form>
  );
}
