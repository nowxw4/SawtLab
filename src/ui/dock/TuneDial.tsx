/** The pieces Correct Tune is made of: the dial, the notes as piano keys, and a small drawing for each character. */
import { useRef } from 'react';
import type { AutoPitch, Id } from '../../model/types.ts';
import { Knob } from '../controls.tsx';
import { formatPercent } from '../format.ts';
import { isBlackKey } from './music.ts';
import { useSungNote } from './sung.ts';

const TICKS = 48;
/** They grow with the strength: short and thin at first, long and thick at the end. The dial turns 270 degrees, from the lower left. */
const ticks = Array.from({ length: TICKS }, (_, i) => {
  const p = i / (TICKS - 1);
  return { p, turn: -135 + p * 270, width: 1.6 + p * 4.4, height: 4 + p * 13 };
});

export function TuneDial({ strength, word, onStrength, onCommit }: { strength: number; word: string; onStrength(strength: number): void; onCommit(): void }) {
  return (
    <div className="tune-strength">
      <div className="tune-dial">
        <svg viewBox="-100 -100 200 200" aria-hidden="true">
          {ticks.map(({ p, turn, width, height }) => (
            <rect key={p} className={strength > 0 && p <= strength + 0.001 ? 'on' : ''} x={-width / 2} y={-81 - height} width={width} height={height} transform={`rotate(${turn})`} />
          ))}
        </svg>
        <Knob bare size={174} midi="tuning/strength" label="Strength" value={strength} min={0} max={1} defaultValue={0.5} format={formatPercent} onChange={onStrength} onCommit={onCommit} />
      </div>
      <p className="tune-said" aria-hidden="true"><strong className="num">{formatPercent(strength)}</strong> {word}</p>
    </div>
  );
}

/** Black keys above, white ones below, each where a piano has it. The one that is being sung lights up. */
export function TuneKeys({ trackId, tuning, names, onNote }: { trackId: Id; tuning: AutoPitch; names: readonly string[]; onNote(note: number): void }) {
  const keys = useRef<HTMLDivElement>(null);
  useSungNote(trackId, keys);
  let column = 1;
  return (
    <div ref={keys} className="tune-keys" role="group" aria-label="Notes to tune to">
      {names.map((n, i) => {
        const root = i === tuning.tonic, black = isBlackKey(i);
        // A white key is two columns wide, and a black one stands on the line between two.
        const at = black ? column - 1 : column;
        if (!black) column += 2;
        return (
          <button
            key={n} type="button" className={root ? 'root' : ''} style={{ gridColumn: `${at} / span 2`, gridRow: black ? 1 : 2 }}
            aria-pressed={tuning.scale.includes((i - tuning.tonic + 12) % 12)} disabled={root}
            title={root ? `${n} is the key, so it is always used` : undefined} onClick={() => onNote(i)}
          >
            {n}
          </button>
        );
      })}
    </div>
  );
}

const DRAWN: Record<string, string> = {
  'first-take': 'M3 12h3l2-5 3 10 3-13 3 12 2-4h2',
  'steady-hand': 'M3 9c3 0 3 6 6 6s3-3 5-3h7M3 19h18',
  'glass-edge': 'M12 3l8 9-8 9-8-9 8-9ZM4 12h16M12 3l-3 9 3 9 3-9-3-9Z',
  basement: 'M3 5h5v5h5v5h5v5h3',
  'small-hours': 'M19 14.500A8 8 0 1 1 9.500 5a6.500 6.500 0 0 0 9.500 9.500Z',
  secret: 'M3 12c5-7 13-7 18 0M5 15l-1.500 2.500M12 17v3M19 15l1.500 2.500M8.500 16.500 7.500 19M15.500 16.500l1 2.500',
  upstairs: 'M3 18h7M14 18V5M10.500 8.500 14 5l3.500 3.500M3 13h7',
  downstairs: 'M3 6h7M14 6v13M10.500 15.500 14 19l3.500-3.500M3 11h7',
  'two-friends': 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 20c0-7 9-7 9 0 0-7 9-7 9 0',
  'open-road': 'M9 4 4 20M15 4l5 16M12 5v3M12 11v3M12 17v3',
  'full-stairwell': 'M12 12h2v2h-4v-4h6v6H8V8h10v10H6V6h14',
  'family-table': 'M3 10h18M6 10v9M18 10v9M8 6.500h.5M12 6.500h.5M16 6.500h.5',
  'coin-slot': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 8v8',
  'tin-heart': 'M5 8h14v11H5V8ZM12 8V4M9 12.500v1M15 12.500v1M9.500 16.500h5',
  'long-distance': 'M4 9c5-5 11-5 16 0v3h-4v-2.500H8V12H4V9ZM8 14l-2 6h12l-2-6',
  'dead-battery': 'M3 8h15v8H3V8ZM21 10.500v3M6 10.500v3',
  'neon-stack': 'M12 4l9 4-9 4-9-4 9-4ZM3 12l9 4 9-4M3 16l9 4 9-4',
  'worn-tape': 'M3 6h18v12H3V6ZM8 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM16 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 14h8',
  'gentle-giant': 'M3 20 9 7l4 8 2.500-4L21 20H3Z',
  'pocket-size': 'M5 5h14v7a7 7 0 0 1-14 0V5ZM5 9h14M12 13v1',
  'fish-tank': 'M4 12c4-6 9-6 12 0-3 6-8 6-12 0ZM16 12l4-3.500v7L16 12ZM8 11.500v.5',
  'empty-station': 'M4 20V11a8 8 0 0 1 16 0v9M8.500 20v-8a3.500 3.500 0 0 1 7 0v8',
  'glow-worm': 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M18.700 5.300l-1.400 1.400M6.700 17.300l-1.400 1.400',
  'slow-orbit': 'M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM3.500 16.500C2 13 7 8 13 6.500s9 1 7.500 3.500C19 14 14 16.500 9 17.500',
};
export const CharacterDrawing = ({ id }: { id: string }) => (
  <svg className="tune-drawing" width={24} height={24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={DRAWN[id] ?? 'M3 12h18'} />
  </svg>
);
