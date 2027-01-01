/** What somebody sees who isn't signed in: what this is, and a way in. Also what links open. */
import { type ReactNode, useEffect, useState } from 'react';
import { type Opened, openLink } from '../../cloud/client.ts';
import { forkBy, joinBy, mixBy, useCloud } from '../../cloud/sync.ts';
import { run } from '../actions.ts';
import { Button } from '../controls.tsx';
import { formatWhen, plural } from '../format.ts';
import { Logo } from '../Logo.tsx';
import { PrivacyLink, SourceLink, TermsLink } from '../online/bits.tsx';
import { db, toast } from '../session.ts';
import { AuthForm, openSignIn } from './Account.tsx';
import { showBand, showProject } from './address.ts';
import { goWithout } from './cloud.ts';
import { PlayButton } from './Row.tsx';
import './landing.css';

/** Name, colour, and the clips as [from, length] in percent. */
const TRACKS = [
  ['Voice', '#f12b18', [[6, 26], [38, 20], [64, 30]]], ['Harmony', '#ffaf14', [[38, 20], [64, 30]]], ['Guitar', '#03c37d', [[0, 32], [38, 56]]],
  ['Keys', '#00c6d1', [[14, 18], [52, 42]]], ['Bass', '#3093f6', [[6, 52], [64, 30]]], ['Drums', '#b400ff', [[6, 88]]],
] as const;
/** A wave that looks sung: always the same one for the same clip. */
function wave(seed: number, width: number): string {
  const top: string[] = [], bottom: string[] = [];
  const n = Math.round(width * 2.4);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const h = 16 * Math.sin(Math.PI * Math.min(1, t * 1.02)) ** 0.4 * (0.25 + 0.75 * Math.abs(Math.sin(i * 0.9 + seed) * Math.sin(i * 0.23 + seed * 2)));
    top.push(`${(t * 100).toFixed(1)} ${(20 - h).toFixed(1)}`);
    bottom.unshift(`${(t * 100).toFixed(1)} ${(20 + h).toFixed(1)}`);
  }
  return `M${[...top, ...bottom].join('L')}Z`;
}
function Song() {
  return (
    <div className="landing-song" aria-hidden="true">
      {TRACKS.map(([name, color, clips], i) => (
        <div key={name} style={{ '--track': color } as React.CSSProperties}>
          <span>{name}</span>
          <div>{clips.map(([from, length]) => <svg key={from} viewBox="0 0 100 40" preserveAspectRatio="none" style={{ left: `${from}%`, width: `${length}%` }}><path d={wave(i * 3 + from, length)} /></svg>)}</div>
        </div>
      ))}
      <i />
    </div>
  );
}

const Brand = () => <h1 className="home-brand"><button type="button" aria-label="SawtLab" onClick={() => showBand(null)}><Logo size={34} /></button></h1>;
const Foot = () => <footer className="landing-foot dim"><PrivacyLink /><TermsLink /><SourceLink /></footer>;

export function Landing() {
  return (
    <div className="landing">
      <header><Brand /><Button onClick={() => openSignIn()}>Sign in</Button></header>
      <main>
        <section className="landing-first">
          <div className="landing-words">
            <p className="landing-title">Record it.<br />Send it to a friend.<br />Finish it together.</p>
            <p>A music studio in your browser for a small circle of friends. It works the same on a computer, an iPhone and an Android phone.</p>
            <button type="button" className="landing-without" onClick={() => goWithout(true)}>Try it without an account</button>
          </div>
          <AuthForm />
        </section>
        <Song />
        <section className="landing-facts">
          <div><h2>Your voice first</h2><p>Record takes, pick the best parts, and tune them with Correct Tune. A short test finds your phone's delay, so takes land on the beat.</p></div>
          <div><h2>One song, many hands</h2><p>Invite friends with a Project Link. Everyone records on their own device, and every revision says who saved it.</p></div>
          <div><h2>Nothing gets lost</h2><p>Go back to any revision. When two of you change a song at once, both states are kept.</p></div>
        </section>
      </main>
      <Foot />
    </div>
  );
}

/** What is behind a link, or why it doesn't open. */
function useOpened(token: string): { it: Opened | null; problem: string } {
  const [state, setState] = useState<{ it: Opened | null; problem: string }>({ it: null, problem: '' });
  useEffect(() => { openLink(token).then((it) => setState({ it, problem: '' }), (e: Error) => setState({ it: null, problem: e.message })); }, [token]);
  return state;
}
function Card({ problem, ready, children, side }: { problem: string; ready: boolean; children: ReactNode; side?: ReactNode }) {
  return (
    <div className="landing">
      <header><Brand /></header>
      <main className="landing-link">
        <div className="landing-words">{problem ? <><p className="landing-title small">This link doesn't open</p><p role="alert">{problem}</p><Button onClick={() => showBand(null)}>Go to SawtLab</Button></> : ready ? children : <p role="status">Opening the link…</p>}</div>
        {!problem && ready && side}
      </main>
      <Foot />
    </div>
  );
}

export function JoinPage({ token }: { token: string }) {
  const { it, problem } = useOpened(token);
  const me = useCloud((s) => s.me);
  const [busy, setBusy] = useState(false);
  const join = () => { setBusy(true); run(joinBy(db, token).then((id) => { showProject(id); toast({ text: 'You work on this song now. Open it in the Studio and record.' }); }).finally(() => setBusy(false))); };
  const project = it?.kind === 'project' ? it : null;
  return (
    <Card ready={!!it} problem={problem || (it && !project ? 'This is not a Project Link.' : '')} side={!me && <AuthForm link={token} />}>
      <p className="landing-title small">{project?.owner} invites you to “{project?.name}”</p>
      <p>{plural(project?.people ?? 1, 'person', 'people')} on this song so far. As a collaborator you can open it, record, change it and save revisions.</p>
      {me ? <Button primary large disabled={busy} onClick={join}>{busy ? 'Getting the song…' : 'Join project'}</Button> : <p className="dim">Create an account or sign in to join.</p>}
    </Card>
  );
}

export function RevisionPage({ token }: { token: string }) {
  const { it, problem } = useOpened(token);
  const [busy, setBusy] = useState(false);
  const revision = it?.kind === 'revision' ? it : null;
  const fork = () => { setBusy(true); run(forkBy(db, token).then((id) => { goWithout(true); showProject(id); toast({ text: 'This copy is a song of your own. Theirs stays as it is.' }); }).finally(() => setBusy(false))); };
  return (
    <Card ready={!!it} problem={problem || (it && !revision ? 'This is not a revision link.' : '')}>
      {revision && <>
        <p className="dim">{revision.by} shared a revision with you</p>
        <p className="landing-title small">{revision.name}</p>
        <p><b>{revision.label}</b> · {formatWhen(revision.at)}</p>
        <div className="landing-listen project"><div className="project-play"><PlayButton song={{ id: `link ${token}`, name: revision.name, savedAt: revision.at, mix: () => mixBy(token) }} /></div><span>Listen</span></div>
        {revision.fork && <div><Button disabled={busy} icon="copy" onClick={fork}>{busy ? 'Getting the song…' : 'Make my own copy'}</Button></div>}
      </>}
    </Card>
  );
}
