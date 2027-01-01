/** Who works on a song: its owner, collaborators and invitations, its Project Link, and links to single revisions. */
import { type FormEvent, useState } from 'react';
import { type CloudProject, linkTo } from '../../cloud/client.ts';
import { answer, invite, keepOnline, projectLink, projectOf, remove, shareRevision, unshare, useCloud } from '../../cloud/sync.ts';
import type { Id } from '../../model/types.ts';
import type { Revision } from '../../storage/db.ts';
import { run } from '../actions.ts';
import { Button, Dialog, Progress, Switch } from '../controls.tsx';
import { askSure, closeDialog, showDialog } from '../dialogs/ask.tsx';
import { exportClosed } from '../exporting.ts';
import { formatWhen } from '../format.ts';
import { Failed, Text, useJob } from '../online/bits.tsx';
import { db, toast } from '../session.ts';
import { during } from '../toast.ts';
import { Avatar, openSignIn } from './Account.tsx';
import { showProject } from './address.ts';

const copy = (link: string) => run(navigator.clipboard.writeText(link).then(() => toast({ text: 'Link copied.' })));
function LinkRow({ label, link }: { label: string; link: string }) {
  return <div className="link-row"><input className="ctl-input" readOnly aria-label={label} value={link} onFocus={(e) => e.currentTarget.select()} /><Button primary onClick={() => copy(link)}>Copy link</Button></div>;
}

function InviteDialog({ id }: { id: Id }) {
  const project = useCloud((s) => projectOf(s, id));
  const [email, setEmail] = useState('');
  const [said, setSaid] = useState('');
  const { busy, error, run: work } = useJob();
  if (!project) return <Dialog title="Invite collaborators" onClose={closeDialog}><p>This song isn't online any more.</p></Dialog>;
  const send = (e: FormEvent) => { e.preventDefault(); setSaid(''); if (!busy) void work(async () => { await invite(project.id, email.trim()); setSaid(`Invited. It waits in their Library.`); setEmail(''); }); };
  return (
    <Dialog title="Invite collaborators" onClose={closeDialog}>
      <div className="cloud">
        <p>Collaborators can open “{project.name}”, record, change it and save revisions. Only you can invite people, remove them or delete the project.</p>
        <section>
          <h3>Project Link</h3>
          <p className="dim">Whoever has it can join, also without an account so far. Send it only to people you trust.</p>
          {project.link ? <>
            <LinkRow label="Project Link" link={linkTo('join', project.link)} />
            <p className="auth-ways"><button type="button" disabled={busy} onClick={() => void work(() => projectLink(project.id, true))}>Replace with a new link</button><button type="button" disabled={busy} onClick={() => void work(() => projectLink(project.id, false))}>Turn off</button></p>
          </> : <Button disabled={busy} onClick={() => void work(() => projectLink(project.id, true))}>Create Project Link</Button>}
        </section>
        <form onSubmit={send}>
          <Text label="Or invite somebody who has an account" type="email" placeholder="Their email" value={email} onChange={setEmail} autoComplete="off" required />
          <Button type="submit" disabled={busy || !email.trim()}>Invite</Button>
        </form>
        {said && <p className="form-ok" role="status">{said}</p>}
        <Failed>{error}</Failed>
      </div>
      <div className="ctl-dialog-actions"><Button primary onClick={closeDialog}>Done</Button></div>
    </Dialog>
  );
}

/** The part of a song's page about people. Shows only where there are accounts. */
export function People({ id }: { id: Id }) {
  const state = useCloud();
  const project = projectOf(state, id);
  const { me, busy, problem, syncedAt } = state;
  if (!me) return <><div className="project-part"><h3>Collaborators</h3></div><div className="project-people"><p className="dim">This song is only on this device. Sign in to keep it online and work on it with others.</p><Button onClick={() => openSignIn()}>Sign in</Button></div></>;
  if (!project) {
    return (
      <><div className="project-part"><h3>Collaborators</h3></div><div className="project-people">
        <p className="dim" role="status">{busy ? `${busy}…` : problem || (syncedAt ? 'This song is only on this device.' : 'Looking online…')}</p>
        {!busy && !!syncedAt && <Button onClick={() => void keepOnline(db, id)}>Save online</Button>}
      </div></>
    );
  }
  const isOwner = project.role === 'owner';
  const drop = (person: { id: string; name: string }, isInvited = false) => askSure({
    title: isInvited ? 'Take back the invitation?' : `Remove ${person.name}?`, action: isInvited ? 'Take back' : 'Remove',
    text: isInvited ? `${person.name} can't join any more.` : `${person.name} gets no more changes and can't save to this project. The copy on their device stays there. If they still have the Project Link, replace it too.`, done: () => run(remove(project.id, person.id)),
  });
  const leave = () => askSure({ title: 'Leave this project?', text: 'You get no more changes, and yours are no longer sent. The song stays on this device.', action: 'Leave', done: () => run(remove(project.id, me.id)) });
  return (
    <>
      <div className="project-part"><h3>Collaborators</h3>{isOwner ? <Button icon="plus" onClick={() => showDialog(<InviteDialog id={id} />)}>Invite</Button> : <Button onClick={leave}>Leave project</Button>}</div>
      <ul className="people" aria-label="Collaborators">
        <li><Avatar name={project.owner.name} /><span><b>{project.owner.name}</b>{isOwner && ' (you)'}</span><small>Owner</small></li>
        {project.people.map((p) => <li key={p.id}><Avatar name={p.name} /><span><b>{p.name}</b>{p.id === me.id && ' (you)'}</span><small>Collaborator</small>{isOwner && <Button aria-label={`Remove ${p.name}`} onClick={() => drop(p)}>Remove</Button>}</li>)}
        {project.invited.map((p) => <li key={p.id} className="waiting"><Avatar name={p.name} /><span><b>{p.name}</b></span><small>Invited</small>{isOwner && <Button aria-label={`Take back the invitation of ${p.name}`} onClick={() => drop(p, true)}>Take back</Button>}</li>)}
      </ul>
      <p className="dim">{busy ? `${busy}…` : problem || `Saved online by ${project.by}. Last change: ${formatWhen(Number(project.at))}.`}</p>
    </>
  );
}

/** In the Library: what somebody is invited to. */
export function Invites() {
  const projects = useCloud((s) => s.projects).filter((p) => p.role === 'invited');
  return projects.map((p) => <Invite key={p.id} project={p} />);
}
function Invite({ project }: { project: CloudProject }) {
  const [busy, setBusy] = useState(false);
  const say = (yes: boolean) => { setBusy(true); run(answer(db, project, yes).then((id) => { if (id) showProject(id); }).finally(() => setBusy(false))); };
  return <div className="invited" role="status"><Avatar name={project.owner.name} /><p><b>{project.owner.name}</b> invites you to work on “{project.name}”.</p><Button disabled={busy} onClick={() => say(false)}>Decline</Button><Button primary disabled={busy} onClick={() => say(true)}>{busy ? 'One moment…' : 'Accept'}</Button></div>;
}

/** A link to one revision: to listen, and if wanted to copy. */
export function RevisionLink({ id, name, revision }: { id: Id; name: string; revision: Revision }) {
  const project = useCloud((s) => projectOf(s, id));
  const share = project?.shares.find((s) => s.revision === revision.id);
  const [fork, setFork] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const { busy, error, run: work } = useJob();
  const make = () => void work(() => during(async () => {
    setProgress(0);
    try {
      const { blob } = await exportClosed(await db.load(revision.id), 'mp3', new AbortController().signal, setProgress);
      setProgress(1);
      await shareRevision(db, id, { revision: revision.id, label: revision.label, name, fork, mix: blob });
    } finally { setProgress(null); }
  }));
  return (
    <Dialog title="Revision link" onClose={() => { if (!busy) closeDialog(); }}>
      <div className="cloud">
        <p>Whoever has the link can listen to “{revision.label}”, without an account. They see nothing of the project and its other revisions.</p>
        {share ? <>
          <LinkRow label="Revision link" link={linkTo('revision', share.token)} />
          <p className="dim">{share.fork ? 'People can make their own copy of this revision with all its tracks.' : 'People can only listen.'} Made by {share.by}, {formatWhen(share.at)}.</p>
          <p className="auth-ways"><button type="button" disabled={busy} onClick={() => void work(() => unshare(project!.id, share.token))}>Turn off this link</button></p>
        </> : <>
          <Switch label="Let people make their own copy, with all tracks" checked={fork} disabled={busy} onChange={setFork} />
          {progress !== null && <Progress value={progress} label="Making the sound for the link" />}
          <div><Button primary disabled={busy} onClick={make}>{busy ? 'Making the link…' : 'Create link'}</Button></div>
        </>}
        <Failed>{error}</Failed>
      </div>
      <div className="ctl-dialog-actions"><Button disabled={busy} onClick={closeDialog}>Done</Button></div>
    </Dialog>
  );
}
