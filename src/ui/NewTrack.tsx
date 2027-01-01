/** What a track can begin as: a list under Add track, also with Shift+T, and a dialog after New song and on phones. */
import { type KeyboardEvent, useRef, useState } from 'react';
import { Dialog, Tooltip } from './controls.tsx';
import { closeDialog, showDialog } from './dialogs/ask.tsx';
import { Icon } from './icons.tsx';
import { Popover } from './overlays.tsx';
import { arm, useInput } from './recording.ts';
import { addTrackMenu } from './TrackHeads.tsx';
import './new-track.css';

export const openNewTrack = (): void => showDialog(<NewTrackDialog />);

/** What Record armed by itself was for the track before, whose input would stay open. */
const letGo = (): void => { if (useInput.getState().byRecord) void arm(null); };

/** Up and Down go from one kind to the next. */
function onArrow(e: KeyboardEvent<HTMLDivElement>): void {
  const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
  if (!by) return;
  e.preventDefault();
  e.stopPropagation();
  const all = [...e.currentTarget.querySelectorAll('button')];
  const at = all.indexOf(document.activeElement as HTMLButtonElement);
  all[at < 0 ? (by > 0 ? 0 : all.length - 1) : (at + by + all.length) % all.length]?.focus();
}

export function NewTrackList({ close }: { close(): void }) {
  return (
    <div className="new-track" onKeyDown={onArrow}>
      {addTrackMenu().map(({ label, about, icon, color, notes, run }) => (
        <button key={label} type="button" className={color ? undefined : 'new-track-more'} onClick={() => { close(); letGo(); run(); }}>
          <span className="new-track-tile" style={{ background: color }}><Icon name={icon} size={color ? 20 : 18} /></span>
          <strong>{label}</strong>{notes && <> <span className="new-track-notes">MIDI</span></>} <span className="dim">{about}</span>
        </button>
      ))}
    </div>
  );
}

export const NewTrackDialog = () => <Dialog title="New track" onClose={closeDialog}><NewTrackList close={closeDialog} /></Dialog>;

/** Add track above the tracks. Its list opens right below it. */
export function AddTrackButton() {
  const list = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const place = () => {
    const box = button.current!.getBoundingClientRect();
    Object.assign(list.current!.style, { left: `${box.left}px`, top: `${box.bottom + 6}px`, maxHeight: `${innerHeight - box.bottom - 14}px` });
  };
  const close = () => list.current?.hidePopover();
  return (
    <>
      <Tooltip text="Add track" shortcut="Shift+T">
        <button
          ref={button} type="button" className={`ctl-button tools-add${open ? ' open' : ''}`} popoverTarget="new-track-list" aria-haspopup="dialog" aria-expanded={open}
        >
          <Icon name="plus" />Add track
        </button>
      </Tooltip>
      <Popover
        ref={list} id="new-track-list" popover="auto" role="dialog" aria-label="New track" className="new-track-drop" close={close}
        onToggle={(e) => { if (e.target !== e.currentTarget) return; if (e.newState === 'open') place(); setOpen(e.newState === 'open'); }}
      >
        {open && <><h3>New track</h3><NewTrackList close={close} /></>}
      </Popover>
    </>
  );
}

/** Shift+T: the list under Add track where that is on screen. */
export function askNewTrack(): void {
  const list = document.getElementById('new-track-list');
  if (list) list.togglePopover(); else openNewTrack();
}
