/** The effect chain of a track or bus, left to right in the order sound passes through it. */
import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import type { Id, Project, Track } from '../../model/types.ts';
import { lane } from '../../model/types.ts';
import { addEffect, editTrack, moveEffect } from '../../model/ops.ts';
import { writeAutomation } from '../actions.ts';
import { formatPercent, plural } from '../format.ts';
import { Button, IconButton, Knob, openMenu } from '../controls.tsx';
import { Icon } from '../icons.tsx';
import { useEscape } from '../escape.ts';
import { toast, transport, useView } from '../session.ts';
import { type Chain, appendChain, putPoint, replaceChain, toChain, toEffect } from './chain.ts';
import { EffectCard } from './EffectCard.tsx';
import { CATEGORIES, EffectLibrary, findEffects, useLibrary } from './EffectLibrary.tsx';
import { showBus } from './fxBus.ts';
import { useLaneValues } from './Params.tsx';
import { presets } from './presets.ts';
import { PresetPop } from './PresetPop.tsx';
import { Pop, changeChain, changeTrack, edit, endGesture, useDockTrack } from './shared.tsx';

let copied: Chain | null = null;

/** For a bus, `track` is the bus dressed as one (see chain.ts). It has no automation and no mix setting. */
export function EffectsTab({ track, bus }: { track: Track; bus?: boolean }) {
  const selected = useDockTrack();
  const phone = useView((v) => v.size === 'phone');
  const group = bus ? 'Mix' : track.kind === 'drums' ? 'Drums' : track.kind === 'instrument' ? 'Keys' : 'Vocals';
  const change = (label: string, run: (p: Project) => Project) => changeChain(label, track.id, run);
  const library = useLibrary((s) => s.open) && !phone;
  const box = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState(2);
  const [drop, setDrop] = useState<number | null>(null);

  // Settings fill columns from top to bottom, so taller docks show them in fewer columns.
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setRows(Math.max(1, Math.floor((el.offsetHeight - 55) / 74)));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const placed = useRef(false);
  const add = (type: string, index?: number) => {
    placed.current = index !== undefined && index < track.effects.length;
    change('Add effect', (p) => addEffect(p, track.id, toEffect({ type, params: {} }), index));
  };
  /** How many effects stand left of the pointer; null while it isn't over the chain. */
  const placeAt = (x: number, y: number): number | null => {
    const view = box.current!.getBoundingClientRect();
    if (x < view.left || x > view.right || y < view.top || y > view.bottom) return null;
    return [...box.current!.querySelectorAll<HTMLElement>('[data-effect]')].filter((c) => { const b = c.getBoundingClientRect(); return b.left + b.width / 2 < x; }).length;
  };
  const count = useRef(track.effects.length);
  useLayoutEffect(() => {
    // One put between others is where the pointer is. One that goes last is brought into view.
    if (!placed.current && track.effects.length > count.current) box.current!.scrollTo({ left: box.current!.scrollWidth });
    placed.current = false;
    count.current = track.effects.length;
  }, [track.effects.length]);

  /** Ends the drag of an effect without moving it. */
  const letGo = useRef<(() => void) | null>(null);
  useEscape(() => {
    const drop = letGo.current;
    drop?.();
    return !!drop;
  });
  const grab = (id: Id, from: number) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let to = from;
    const onMove = (m: globalThis.PointerEvent) => {
      const others = [...box.current!.querySelectorAll<HTMLElement>('[data-effect]')].filter((c) => c.dataset.effect !== id);
      to = others.filter((c) => { const b = c.getBoundingClientRect(); return b.left + b.width / 2 < m.clientX; }).length;
      setDrop(to === from ? null : to < from ? to : to + 1);
      const view = box.current!.getBoundingClientRect();
      if (m.clientX > view.right - 30) box.current!.scrollLeft += 16;
      if (m.clientX < view.left + 30) box.current!.scrollLeft -= 16;
    };
    const stop = (u?: Event) => {
      letGo.current = null;
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', stop);
      el.removeEventListener('pointercancel', stop);
      setDrop(null);
      if (u?.type === 'pointerup' && to !== from) change('Move effect', (p) => moveEffect(p, track.id, id, to));
    };
    letGo.current = stop;
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
  };

  const mixLane = track.automation[lane.fxMix];
  const mix = useLaneValues({ mix: mixLane }).mix ?? track.fxMix;
  const setMix = (v: number) => {
    if (writeAutomation(track.id, lane.fxMix, v, `fxMix ${track.id}`)) return;
    if (mixLane?.length) edit('Change effects mix', (p) => putPoint(p, track.id, lane.fxMix, transport.position(), v), `fxMix ${track.id}`);
    else changeTrack('Change effects mix', track.id, (t) => ({ ...t, fxMix: v }), `fxMix ${track.id}`);
  };
  const browse = () => {
    useLibrary.setState({ open: true });
    // It is there after the next paint.
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.fx-library input')?.focus());
  };
  const allOff = track.effects.length > 0 && track.effects.every((e) => e.bypass);
  const none = !track.effects.length;

  return (
    <div className="dock-effects">
      <div className="dock-tools" role="toolbar" aria-label="Effect chain">
        {bus && (
          <>
            <h3 className="dock-bus-name">Effects on {track.name}</h3>
            <Button onClick={() => showBus(null)}>{selected ? `Back to ${selected.name}` : 'Back to tracks'}</Button>
            <span className="dock-gap" />
          </>
        )}
        {phone ? <Pop label="Add effect" icon="plus">{(close) => <EffectBrowser onPick={(type) => { add(type); close(); }} />}</Pop>
          : <button type="button" className={`ctl-button fx-library-button${library ? ' on' : ''}`} aria-pressed={library} onClick={() => useLibrary.setState({ open: !library })}><Icon name="plus" />Effect library</button>}
        <PresetPop track={track} bus={bus} />
        <span className="dock-push" />
        {!bus && (
          <>
            <span className="dim">Mix</span>
            <span onContextMenu={(e) => {
              e.preventDefault();
              openMenu({ x: e.clientX, y: e.clientY }, [
                { label: 'Automate this', icon: 'automation', run: () => edit('Add automation point', (p) => putPoint(p, track.id, lane.fxMix, transport.position(), mix)) },
              ], 'Effects mix');
            }}
            >
              <Knob bare size={26} midi="fxMix" label="Effects mix, dry to wet" value={mix} min={0} max={1} defaultValue={1} format={formatPercent} onChange={setMix} onCommit={endGesture} />
            </span>
            <span className="num dock-mix-value">{formatPercent(mix)}</span>
          </>
        )}
        <IconButton
          icon="power" label={allOff ? 'Turn all effects on' : 'Turn all effects off'} on={!allOff && !none} disabled={none}
          onClick={() => change(allOff ? 'Turn effects on' : 'Turn effects off', (p) => editTrack(p, track.id, (t) => ({ ...t, effects: t.effects.map((e) => ({ ...e, bypass: !allOff })) })))}
        />
        <IconButton
          icon="more" label="Copy and paste the chain"
          onClick={(e) => openMenu(e.currentTarget, [
            { label: 'Copy chain', icon: 'copy', disabled: none, run: () => { copied = toChain(track); toast({ text: `${plural(track.effects.length, 'effect')} copied` }); } },
            { label: 'Paste after these', disabled: !copied, run: () => change('Paste effects', (p) => appendChain(p, track.id, copied!)) },
            { label: 'Paste instead of these', disabled: !copied, run: () => change('Paste effects', (p) => replaceChain(p, track.id, copied!)) },
            'line',
            { label: 'Remove all effects', icon: 'trash', disabled: none, run: () => change('Remove effects', (p) => replaceChain(p, track.id, { effects: [], fxMix: track.fxMix })) },
          ], 'Chain')}
        />
      </div>
      <div className="fx-area">
      {library && <EffectLibrary onAdd={add} placeAt={placeAt} onOver={setDrop} />}
      <div ref={box} className={`dock-chain${none && drop !== null ? ' over' : ''}`} style={{ '--rows': rows } as CSSProperties}>
        {none && <p className="dock-pad dim">{bus && 'A bus is for an effect that several tracks share. Turn up its knob on each track you want in it. '}No effects on {track.name} yet. {phone ? 'Add one' : 'Press a card in the library, drag it here'}, or start from a preset.</p>}
        {phone && none && <div className="dock-wrap" role="group" aria-label={`${group} presets`}>
          {presets.filter((p) => p.group === group).slice(0, 5).map((preset) => (
            <Button key={preset.name} onClick={() => change(`Use preset ${preset.name}`, (p) => replaceChain(p, track.id, preset))}>{preset.name}</Button>
          ))}
        </div>}
        {track.effects.map((e, i) => (
          <div key={e.id} className={`dock-chain-item${drop === i ? ' drop' : ''}${drop === track.effects.length && i === drop - 1 ? ' drop-after' : ''}`}>
            <EffectCard track={track} bus={bus} effect={e} index={i} onGrab={grab(e.id, i)} />
          </div>
        ))}
        {!phone && <button type="button" className="fx-add" onClick={browse}><Icon name="plus" size={22} />Add effect</button>}
      </div>
      </div>
    </div>
  );
}

function EffectBrowser({ onPick }: { onPick(type: string): void }) {
  const [search, setSearch] = useState('');
  const found = findEffects(search);
  return (
    <div className="dock-browser">
      <input className="ctl-input" type="search" aria-label="Search effects" placeholder="Search effects" autoFocus={useView.getState().size !== 'phone'} value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="dock-browser-list">
        {Object.entries(CATEGORIES).map(([id, title]) => {
          const list = found.filter((e) => e.category === id);
          return list.length > 0 && (
            <section key={id} aria-label={title}>
              <h3>{title}</h3>
              {list.map((e) => <button key={e.id} type="button" onClick={() => onPick(e.id)}><strong>{e.name}</strong><span>{e.about}</span></button>)}
            </section>
          );
        })}
        {!found.length && <p className="dim">Nothing matches “{search}”. Try a shorter word, such as “echo” or “warm”.</p>}
      </div>
    </div>
  );
}
