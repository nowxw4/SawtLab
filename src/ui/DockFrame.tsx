/** The panel under the timeline, with its tabs. On computers its head stays when the panel is closed. */
import { useRef } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { clamp } from '../model/ops.ts';
import type { TrackKind } from '../model/types.ts';
import { IconButton, Tooltip } from './controls.tsx';
import { InputColumn } from './dialogs/InputDialog.tsx';
import { Dock } from './dock/Dock.tsx';
import { useFxBus } from './dock/fxBus.ts';
import { useDockTrack } from './dock/shared.tsx';
import { Icon, type IconName } from './icons.tsx';
import { Mixer, TrackLevel } from './Mixer.tsx';
import { TrackSheet } from './phone/TrackSheet.tsx';
import { KIND_ICON } from './TrackHeads.tsx';
import { type DockTab, showDock, useView } from './view.ts';
import './dockframe.css';

interface Tab { id: DockTab; label: string; icon: IconName; tip: string }
const PHONE_TABS: Tab[] = [
  { id: 'track', label: 'Track', icon: 'wave', tip: '' }, { id: 'clip', label: 'Clip', icon: 'pencil', tip: '' }, { id: 'sound', label: 'Sound', icon: 'keys', tip: '' },
  { id: 'effects', label: 'Effects', icon: 'effects', tip: '' }, { id: 'mixer', label: 'Mixer', icon: 'mixer', tip: '' },
];
/** What makes the sound of each kind of track. */
const SOUND: Record<TrackKind, Omit<Tab, 'id'>> = {
  audio: { label: 'Tune', icon: 'mic', tip: 'The input and tuning of this track' },
  instrument: { label: 'Instrument', icon: 'keys', tip: 'Choose the instrument of this track' },
  drums: { label: 'Drum kit', icon: 'drums', tip: 'Choose the drum kit of this track' },
};
const tabsOf = (kind: TrackKind): Tab[] => [
  { id: 'effects', label: 'Effects', icon: 'effects', tip: 'The effects of this track' }, { id: 'sound', ...SOUND[kind] },
  { id: 'clip', label: 'Edit', icon: 'pencil', tip: 'Edit the selected clip' }, { id: 'mixer', label: 'Mixer', icon: 'mixer', tip: 'Every track side by side' },
];
const MIN = 160;
const most = () => Math.max(MIN, innerHeight - 300);
const close = () => useView.setState({ dockOpen: false });

/** The tabs, and the arrow keys between them. Pressing the open one closes the panel. */
function Tabs({ tabs, label, disabled = () => false }: { tabs: Tab[]; label: string; disabled?(tab: DockTab): boolean }) {
  const { shown: last, open, phone } = useView(useShallow((v) => ({ shown: v.dockTab, open: v.dockOpen, phone: v.size === 'phone' })));
  // A window that was as small as a phone may have left it on the tab only phones have.
  const shown = last === 'track' && !phone ? 'clip' : last;
  const free = tabs.filter((t) => !disabled(t.id));
  // The Tab key reaches one of them, which has to be one that can be pressed.
  const stop = free.some((t) => t.id === shown) ? shown : free[0]!.id;
  const onKeyDown = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = free[(free.findIndex((t) => t.id === stop) + by + free.length) % free.length]!;
    showDock(next.id);
    document.getElementById(`dock-tab-${next.id}`)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((t) => {
        const on = open && shown === t.id;
        const button = (
          <button
            key={t.id} id={`dock-tab-${t.id}`} type="button" role="tab" aria-selected={on} aria-controls="dock-panel" disabled={disabled(t.id)}
            tabIndex={stop === t.id ? 0 : -1} onClick={() => (on ? close() : showDock(t.id))}
          >
            <Icon name={t.icon} size={phone ? 18 : 16} />{t.label}
          </button>
        );
        return t.tip ? <Tooltip key={t.id} text={disabled(t.id) ? 'Select a track first' : t.tip}>{button}</Tooltip> : button;
      })}
    </div>
  );
}

function Handle({ tab, full }: { tab: DockTab; full: boolean }) {
  const side = useView((v) => v.side);
  const drag = useRef<number | null>(null);
  const moved = useRef(false);
  const stop = full ? 2 : 1;
  const set = (next: number) => {
    if (next <= 0) {
      close();
      document.getElementById(`dock-tab-${tab}`)?.focus();
    } else useView.setState(tab === 'clip' ? { clipFull: next >= 2 } : { panelFull: next >= 2 });
  };
  const toggle = () => set(full ? 1 : 2);
  return (
    <button
      className="panel-handle" type="button" role="slider" aria-label={side ? 'Panel width' : 'Panel height'}
      aria-orientation={side ? 'horizontal' : 'vertical'} aria-valuemin={0} aria-valuemax={2} aria-valuenow={stop} aria-valuetext={full ? 'Full' : 'Half'}
      onKeyDown={(e) => {
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? 2
          : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? stop + 1
          : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? stop - 1 : null;
        if (next === null) return;
        e.preventDefault();
        e.stopPropagation();
        set(next);
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = side ? e.clientX : e.clientY;
        moved.current = false;
      }}
      onPointerCancel={() => { drag.current = null; }}
      onPointerUp={(e) => {
        if (drag.current === null) return;
        const by = drag.current - (side ? e.clientX : e.clientY);
        drag.current = null;
        moved.current = Math.abs(by) > 10;
        if (moved.current) set(by < -(side ? innerWidth : innerHeight) / 2 ? 0 : stop + Math.sign(by));
      }}
      onClick={(e) => { if (!e.detail || !moved.current) toggle(); }}
    />
  );
}

export function DockFrame() {
  const full = useView((v) => v.dockTab === 'clip' ? v.clipFull : v.panelFull);
  const { shown, phone, open, height } = useView(useShallow((v) => ({ shown: v.dockTab, phone: v.size === 'phone', open: v.dockOpen, height: v.dockHeight })));
  // The window may have grown since.
  const tab = shown === 'track' && !phone ? 'clip' : shown;
  if (!phone) return <Panel tab={tab} height={height} open={open} />;
  return (
    <section className={`dock${open ? full ? ' open full' : ' open' : ''}`} aria-label="Dock">
      <div className="dock-bar">
        <Tabs label="Dock" tabs={PHONE_TABS} />
        <IconButton small icon="chevron" className={open ? '' : 'dock-up'} label={open ? 'Close the dock' : 'Open the dock'} onClick={() => useView.setState({ dockOpen: !open })} />
      </div>
      {open && <Handle tab={tab} full={full} />}
      {open && (
        <div id="dock-panel" className="dock-panel" role="tabpanel" aria-labelledby={`dock-tab-${tab}`}>
          {tab === 'mixer' ? <Mixer /> : tab === 'track' ? <TrackSheet /> : <Dock tab={tab} onTab={showDock} />}
        </div>
      )}
    </section>
  );
}

function Panel({ tab, height, open }: { tab: DockTab; height: number; open: boolean }) {
  const track = useDockTrack();
  const bus = useFxBus();
  const drag = useRef<{ y: number; height: number } | null>(null);
  const resize = (to: number) => useView.setState({ dockHeight: clamp(to, MIN, most()) });
  const own = tab === 'mixer' || (tab === 'effects' && bus) ? null : track;
  const nothing = (t: DockTab) => t !== 'mixer' && !track && !(t === 'effects' && bus);
  const { label, icon } = tabsOf(track?.kind ?? 'audio').find((t) => t.id === tab)!;
  return (
    <section className={open ? 'dock open' : 'dock'} aria-label="Dock">
      {open && <div
        className="dock-resize" role="separator" aria-orientation="horizontal" aria-label="Dock height" tabIndex={0}
        aria-valuenow={Math.round(height)} aria-valuemin={MIN} aria-valuemax={most()}
        onPointerDown={(e: PointerEvent<HTMLElement>) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, height }; }}
        onPointerMove={(e) => { if (drag.current) resize(drag.current.height + drag.current.y - e.clientY); }}
        onPointerUp={() => { drag.current = null; }}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowUp' ? 20 : e.key === 'ArrowDown' ? -20 : 0;
          if (by) { e.preventDefault(); resize(height + by); }
        }}
      />}
      <header className="dock-head">
        <span style={own ? { color: own.color } : undefined}><Icon name={own ? KIND_ICON[own.kind] : icon} size={16} /></span>
        <h3>{own ? own.name : tab === 'effects' && bus ? bus.name : label}</h3>
        <Tabs label="Panels" tabs={tabsOf(track?.kind ?? 'audio')} disabled={nothing} />
        <IconButton icon="chevron" className={open ? 'dock-toggle' : 'dock-toggle dock-up'} label={open ? 'Close the dock' : 'Open the dock'} disabled={!open && nothing(tab)} onClick={() => (open ? close() : showDock(tab))} />
      </header>
      {open && <div className="dock-body" style={{ height, ...(own && { '--track': own.color }) } as CSSProperties}>
        {tab === 'sound' && own?.kind === 'audio' && <InputColumn key={own.id} trackId={own.id} />}
        <div id="dock-panel" className="dock-panel" role="tabpanel" aria-labelledby={`dock-tab-${tab}`}>
          {tab === 'mixer' ? <Mixer /> : tab !== 'track' && <Dock tab={tab} onTab={showDock} />}
        </div>
        {own && <section className="dock-side" aria-label={`Level of ${own.name}`}><TrackLevel track={own} /></section>}
      </div>}
    </section>
  );
}
