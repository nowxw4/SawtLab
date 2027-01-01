/** One song in the Library, and what can be done with it. */
import { memo } from 'react';
import type { MouseEvent } from 'react';
import { bring, dropOnline, keepOnline, remove, useCloud } from '../../cloud/sync.ts';
import { run } from '../actions.ts';
import { IconButton, Menu, type MenuItem, openMenu } from '../controls.tsx';
import { coverFrom } from '../cover.ts';
import { askSure, askText, showDialog } from '../dialogs/ask.tsx';
import { VersionsDialog } from '../dialogs/VersionsDialog.tsx';
import { exportClosed, exportedText } from '../exporting.ts';
import { chooseFiles } from '../files.ts';
import { plural } from '../format.ts';
import { Icon } from '../icons.tsx';
import { askEndSharing, endLabel } from '../online/Songs.tsx';
import { useQueue } from '../online/queue.ts';
import { openOnline } from '../online/room.ts';
import { db, toast } from '../session.ts';
import { download, fileName, KEEP_DAYS, openSaved, saveBundle } from '../song.ts';
import { inBackground } from '../toast.ts';
import { type Heard, listen, stopListening, useListening } from './listen.ts';
import { Picture } from './Picture.tsx';
import { showProject } from './address.ts';
import { type Entry, lineOf } from './songs.ts';

export const open = ({ id, online, cloud }: Entry): void => run(id ? openSaved(id) : cloud ? bring(db, cloud).then(openSaved) : openOnline(online!.id));

export async function changePicture(id: string): Promise<void> {
  const [file] = await chooseFiles('image/*', false);
  if (file) await db.setCover(id, await coverFrom(file));
}

/** What Export gives in the studio, without opening the song. */
async function downloadMix({ name, about }: Entry, id: string, kind: 'wav' | 'mp3'): Promise<void> {
  if (about && !about.length) throw new Error(`There is nothing to export in "${name}" yet.`);
  const made = await inBackground(`Exporting ${name}`, (signal, tell) => {
    const work = async () => exportClosed(await db.load(id), kind, signal, tell);
    // One after the other, because each can take all the memory there is.
    return navigator.locks ? navigator.locks.request('openlab-download-mix', { signal }, work) : work();
  });
  if (!made) return;
  download(made.blob, fileName(name, made.ext));
  toast({ text: `${name}: ${exportedText(made.lowered, made.live)}` });
}

/** `then` does something and looks at the list again. */
export function menuOf(e: Entry, then: (job: Promise<unknown>) => void): MenuItem[] {
  const { id, name, online, about, cloud } = e;
  const first: MenuItem = { label: 'Open in Studio', icon: 'folder', run: () => open(e) };
  const end: MenuItem[] = online ? [{ label: endLabel(online), icon: 'close', run: () => askEndSharing(online, !!id) }] : [];
  if (!id) return [first, ...(end.length ? ['line' as const, ...end] : [])];
  const both: MenuItem[] = [
    { label: 'Duplicate', icon: 'copy', run: () => then(db.duplicate(id)) },
    { label: 'Save as project file', icon: 'file', run: () => run(db.load(id).then(saveBundle)) },
    { label: 'Download WAV', icon: 'bring', run: () => run(downloadMix(e, id, 'wav')) },
    { label: 'Download MP3', icon: 'bring', run: () => run(downloadMix(e, id, 'mp3')) },
    'line',
  ];
  // Going back, a name and a picture are edits there, which reach the others only from the open song.
  if (online) return [first, { label: 'Version history', icon: 'history', run: () => run(openSaved(id).then(() => showDialog(<VersionsDialog />))) }, ...both, ...end];
  return [
    first,
    { label: 'Version history', icon: 'history', run: () => showDialog(<VersionsDialog id={id} />) },
    { label: 'Rename', icon: 'pencil', run: () => askText({ title: 'Rename song', label: 'Name', value: name, action: 'Rename', done: (to) => then(db.rename(id, to)) }) },
    { label: 'Change picture', icon: 'picture', run: () => then(changePicture(id)) },
    ...(about?.cover ? [{ label: 'Remove picture', icon: 'close', run: () => then(db.setCover(id, undefined)) } satisfies MenuItem] : []),
    ...both,
    {
      label: 'Delete', icon: 'trash',
      run: () => {
        const bin = async () => {
          // First online: without a connection the song would only come back from there.
          if (cloud) await (cloud.role === 'owner' ? dropOnline(cloud.id) : remove(cloud.id, useCloud.getState().me!.id));
          await db.bin(id);
          if (useListening.getState().song?.id === id) stopListening();
          const undo = () => then(cloud?.role === 'owner' ? db.unbin(id).then(() => keepOnline(db, id)) : db.unbin(id));
          toast({ text: `Deleted "${name}". It stays under Deleted songs for ${KEEP_DAYS} days.`, ...(!cloud?.people.length && { actions: [{ label: 'Undo', run: undo }] }) });
        };
        if (!cloud?.people.length) { then(bin()); return; }
        const isOwner = cloud.role === 'owner';
        askSure({
          title: isOwner ? 'Delete this project for everybody?' : 'Leave and delete this song?', action: isOwner ? 'Delete for everybody' : 'Leave and delete',
          text: isOwner ? `“${name}” is deleted online with all its links. ${plural(cloud.people.length, 'collaborator')} can't go on with it together. Each keeps the copy on their device, and yours stays under Deleted songs for ${KEEP_DAYS} days.` : `You no longer work on “${name}”. The others keep it, and your copy stays under Deleted songs for ${KEEP_DAYS} days.`,
          done: () => then(bin()),
        });
      },
    },
  ];
}

export function PlayButton({ song }: { song: Heard }) {
  const isIt = useListening((s) => s.song?.id === song.id);
  const playing = useListening((s) => s.playing && s.song?.id === song.id);
  return (
    <button type="button" className={`home-play${isIt ? ' on' : ''}`} aria-label={`${playing ? 'Pause' : 'Play'} ${song.name}`} onClick={() => void listen(song)}>
      <Icon name={playing ? 'pause' : 'play'} />
    </button>
  );
}

export const Row = memo(function Row({ song, then }: { song: Entry; then(job: Promise<unknown>): void }) {
  const { id, name, about } = song;
  const way = useQueue((s) => (!id || !s.choice.on || !s.waiting.has(id) ? '' : s.sending === id ? 'Going online' : 'Waiting to go online'));
  const label = `More for ${name}`;
  const items = () => menuOf(song, then);
  const onContextMenu = (e: MouseEvent) => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }, items(), label); };
  return (
    <li className="home-song" onContextMenu={onContextMenu}>
      <div className="home-picture"><Picture about={about} />{id && <PlayButton song={{ ...song, id }} />}</div>
      <button type="button" className="home-open" onClick={() => (id && !song.online ? showProject(id) : song.cloud ? run(bring(db, song.cloud).then(showProject)) : open(song))}><span className="home-name">{name}</span><span className="dim">{about?.isImport && <><span className="home-from"><span className="sr-only">From </span>BandLab</span> · </>}{lineOf(song, way)}</span></button>
      <IconButton icon="wave" label={`Open ${name} in the Studio`} onClick={() => open(song)} />
      <Menu label={label} items={items}><Icon name="more" /></Menu>
    </li>
  );
});
