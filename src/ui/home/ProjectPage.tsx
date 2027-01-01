/** The page of one song: how it went from version to version, what that takes, and who works on it. */
import { useCallback, useEffect, useState } from 'react';
import { onlineAvailable } from '../../online/config.ts';
import type { Id } from '../../model/types.ts';
import type { Revision, SongHistory } from '../../storage/db.ts';
import { run } from '../actions.ts';
import { Button, Menu, type MenuItem } from '../controls.tsx';
import { askSure, askText, showDialog } from '../dialogs/ask.tsx';
import { formatBytes, formatWhen, plural } from '../format.ts';
import { Icon } from '../icons.tsx';
import { db, toast } from '../session.ts';
import { openSaved, restoreVersion, saveBundle } from '../song.ts';
import { showBand, showProject } from './address.ts';
import { useCloud } from '../../cloud/sync.ts';
import { People, RevisionLink } from './People.tsx';
import { Picture } from './Picture.tsx';
import { changePicture, menuOf, PlayButton } from './Row.tsx';
import { type Entry, lineOf } from './songs.ts';
import './project.css';

interface Given { id: Id; entry?: Entry; loading: boolean; then(job: Promise<unknown>): void }

export function ProjectPage({ id, entry, loading, then }: Given) {
  const [history, setHistory] = useState<SongHistory | null>(null);
  const [problem, setProblem] = useState('');
  const cloud = useCloud((s) => s.isHere);
  const synced = useCloud((s) => s.syncedAt);
  const savedAt = entry?.savedAt;
  const look = useCallback(() => db.history(id).then((h) => { setHistory(h); setProblem(''); }, (e: Error) => { console.error(e); setProblem(e.message); }), [id]);
  // Another tab may save it while this page is open.
  useEffect(() => { if (savedAt !== undefined) void look(); }, [look, savedAt]);
  useEffect(() => db.watch(() => void look()), [look]);
  useEffect(() => { if (synced) void look(); }, [look, synced]);

  const back = <button type="button" className="project-back" onClick={() => showBand(null)}><Icon name="chevron" size={12} />All songs</button>;
  if (!entry) return <section aria-label="Project">{back}{!loading && <p className="notice" role="alert">This song isn't in your Library. It may be under Deleted songs, or in another browser or on another device.</p>}</section>;
  const { name, about } = entry;
  const change = (job: Promise<unknown>) => then(job.finally(look));
  const save = () => askText({ title: 'Save a revision', label: 'What did you change?', value: suggestion(history), action: 'Save', done: (label) => change(db.snapshot(id, label)) });
  const has = !!history?.revisions.length;
  const isNew = !has || !!history.unsaved?.length;
  return (
    <section className="project" aria-labelledby="project-name">
      {back}
      <header className="project-head">
        <button type="button" className="project-cover" aria-label="Change picture" onClick={() => change(changePicture(id))}><Picture about={about} /></button>
        <div className="project-title">
          <h2 id="project-name">{name}</h2>
          <p className="dim">{lineOf(entry)}</p>
          <div className="project-actions">
            <Button primary onClick={() => run(openSaved(id))}>Open in Studio</Button>
            <div className="project-play"><PlayButton song={{ ...entry, id }} /></div>
            <Menu label={`More for ${name}`} items={() => menuOf(entry, change).slice(2)}><Icon name="more" /></Menu>
          </div>
        </div>
      </header>

      <div className="project-part">
        <h3>Revisions</h3>
        <Button icon="plus" disabled={!history || !isNew} onClick={save}>Save revision</Button>
      </div>
      {problem && <p className="notice" role="alert">{problem}</p>}
      {history && !has && <p className="dim">None yet. Save one before a big change, and you can always come back to it. In the studio, Ctrl+S or ⌘S does the same.</p>}
      {has && isNew && <p className="project-unsaved"><b>Since the last revision</b><span>{history.unsaved!.join(' · ')}</span></p>}
      <ol className="project-revisions" aria-label="Revisions">
        {history?.revisions.map((r, i) => <Row key={r.id} revision={r} number={history.revisions.length - i} name={name} song={id} change={change} />)}
      </ol>
      {history && <p className="dim project-space">{spaceText(history)}</p>}

      {cloud ? <People id={id} /> : <><div className="project-part"><h3>People</h3></div>{onlineAvailable
        ? <p className="dim">Only you. Open the song and press Share to work on it together.</p>
        : <div className="project-people"><p className="dim">Only you. Working on a song together needs an online studio, which SawtLab doesn't have yet. Until then you can send a friend the whole song as a file.</p><Button icon="send" onClick={() => run(db.load(id).then(saveBundle))}>Save song as a file</Button></div>}</>}
    </section>
  );
}

/** What the name of a new one begins with. */
const suggestion = (h: SongHistory | null): string => (h?.revisions.length ? h.unsaved?.slice(0, 2).join(', ') : '') || (h?.revisions.length ? `Revision ${h.revisions.length + 1}` : 'First version');

function spaceText({ revisions, sound }: SongHistory): string {
  const song = revisions.reduce((sum, r) => sum + r.song, 0);
  const sounds = sound ? `Sounds and recordings take ${formatBytes(sound)}, each stored once for the song and all its revisions.` : '';
  return [revisions.length > 0 && `${plural(revisions.length, 'revision')}: ${formatBytes(song)} besides the sounds.`, sounds].filter(Boolean).join(' ');
}

function Row({ revision: r, number, name, song, change }: { revision: Revision; number: number; name: string; song: Id; change(job: Promise<unknown>): void }) {
  const me = useCloud((s) => s.isHere && !!s.me);
  const items = (): MenuItem[] => [
    ...(me ? [{ label: 'Get revision link', icon: 'send' as const, run: () => showDialog(<RevisionLink id={song} name={name} revision={r} />) }] : []),
    { label: 'Go back to this', icon: 'history', run: () => run(restoreVersion(r.id)) },
    { label: 'Open as a new song', icon: 'copy', run: () => change(db.duplicate(r.id).then((copy) => { showProject(copy.id); toast({ text: `“${copy.name}” is a song of its own now. This one stays as it is.` }); })) },
    { label: 'Rename', icon: 'pencil', run: () => askText({ title: 'Rename revision', label: 'Name', value: r.label, action: 'Rename', done: (to) => change(db.renameVersion(r.id, to)) }) },
    'line',
    {
      label: 'Delete', icon: 'trash',
      run: () => askSure({ title: 'Delete this revision?', text: `“${r.label}” will be gone for good. The song and its other revisions stay as they are.`, action: 'Delete', done: () => change(db.deleteVersion(r.id).then(() => db.collect())) }),
    },
  ];
  return (
    <li>
      <span className="project-number num">{number}</span>
      <div className="project-play"><PlayButton song={{ id: r.id, name: `${name}, ${r.label}`, savedAt: r.savedAt }} /></div>
      <div className="project-revision">
        <b>{r.label}</b>
        {r.changes.length > 0 && <span>{r.changes.join(' · ')}</span>}
        <span className="dim">{r.by && `${r.by} · `}{formatWhen(r.savedAt)} · {formatBytes(r.song + r.sound)}{r.sound > 0 && ` (${formatBytes(r.sound)} new sound)`}</span>
      </div>
      <Menu label={`More for revision ${number}, ${r.label}`} items={items}><Icon name="more" /></Menu>
    </li>
  );
}
