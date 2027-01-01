/** Every effect as a card. Press one to put it last in the chain, or drag it to its place. */
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { create } from 'zustand';
import { effects } from '../../effects/registry.ts';
import type { EffectCategory, EffectDef } from '../../effects/types.ts';
import { Select } from '../controls.tsx';
import { useEscape } from '../escape.ts';
import { Icon } from '../icons.tsx';
import { effectName } from './chain.ts';

/** Stays as it was while you go from track to track. */
export const useLibrary = create<{ open: boolean }>(() => ({ open: true }));

export const CATEGORIES: Record<EffectCategory, string> = {
  dynamics: 'Dynamics', eq: 'EQ', reverb: 'Reverb', delay: 'Delay', modulation: 'Modulation', drive: 'Drive', amp: 'Amps', pitch: 'Pitch',
  creative: 'Creative', utility: 'Utility',
};
/** The same color on the card in the library and in the chain. */
export const CATEGORY_COLOR: Record<EffectCategory, string> = {
  dynamics: '#8fb0ff', eq: '#6fc7a5', reverb: '#c3a5f5', delay: '#f0a3c8', modulation: '#62c6d8', drive: '#ff9466', amp: '#f4c542', pitch: '#a8d672',
  creative: '#ff8f8f', utility: '#a9b2bc',
};

export function findEffects(search: string, category: EffectCategory | 'all' = 'all'): EffectDef[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return effects.filter((e) => {
    if (category !== 'all' && e.category !== category) return false;
    const text = `${effectName(e.id)} ${CATEGORIES[e.category]} ${e.about}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** Pixels a card moves before it counts as dragged, and not as pressed. */
const SLACK = 6;

export function EffectLibrary({ onAdd, placeAt, onOver }: {
  /** Without a place it goes last. */
  onAdd(type: string, index?: number): void;
  /** Where in the chain a card would land here; null outside of it. */
  placeAt(x: number, y: number): number | null;
  onOver(index: number | null): void;
}) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<EffectCategory | 'all'>('all');
  const [held, setHeld] = useState<{ name: string; x: number; y: number } | null>(null);
  const letGo = useRef<(() => void) | null>(null);
  /** The browser also reports a click where a drag ends. */
  const dragged = useRef(false);
  const found = findEffects(search, category);
  useEscape(() => { const drop = letGo.current; drop?.(); return !!drop; });
  useEffect(() => () => letGo.current?.(), []);

  const grab = (def: EffectDef) => (e: PointerEvent<HTMLButtonElement>) => {
    dragged.current = false;
    if (e.button !== 0) return;
    const el = e.currentTarget, from = { x: e.clientX, y: e.clientY };
    el.setPointerCapture(e.pointerId);
    let to: number | null = null;
    const onMove = (m: globalThis.PointerEvent) => {
      if (!dragged.current && Math.hypot(m.clientX - from.x, m.clientY - from.y) < SLACK) return;
      dragged.current = true;
      to = placeAt(m.clientX, m.clientY);
      onOver(to);
      setHeld({ name: effectName(def.id), x: m.clientX, y: m.clientY });
    };
    const stop = (u?: Event) => {
      letGo.current = null;
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', stop);
      el.removeEventListener('pointercancel', stop);
      setHeld(null);
      onOver(null);
      if (u?.type === 'pointerup' && dragged.current && to !== null) onAdd(def.id, to);
    };
    letGo.current = stop;
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
  };

  return (
    <section className="fx-library" aria-label="Effect library">
      <div className="fx-library-find">
        <input className="ctl-input" type="search" aria-label="Search effects" placeholder={`Search ${effects.length} effects`} value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select
          hideLabel label="Kind of effect" value={category} onChange={(v) => setCategory(v as EffectCategory | 'all')}
          options={[{ value: 'all', label: 'All kinds' }, ...Object.entries(CATEGORIES).map(([value, label]) => ({ value: value as EffectCategory, label }))]}
        />
      </div>
      <div className="fx-library-cards">
        {found.map((e) => (
          <button
            key={e.id} type="button" className="fx-pick" title={e.about} aria-label={`Add ${effectName(e.id)}. ${e.about}`} style={{ '--kind': CATEGORY_COLOR[e.category] } as CSSProperties}
            onPointerDown={grab(e)} onClick={() => { if (!dragged.current) onAdd(e.id); dragged.current = false; }}
          >
            <strong>{effectName(e.id)}</strong>
            <span>{CATEGORIES[e.category]}</span>
            <Icon name="plus" size={14} />
          </button>
        ))}
        {!found.length && <p className="dim">Nothing matches “{search}”. Try a shorter word, such as “echo” or “warm”.</p>}
      </div>
      {held && <div className="fx-held" style={{ left: held.x, top: held.y }} aria-hidden="true">{held.name}</div>}
    </section>
  );
}
