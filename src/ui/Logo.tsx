/** SawtLab's logo. The drawings come from ../SawtLab-brand/make.py; keep them the same. */
import { useEffect, useRef } from 'react';
import { player } from './session.ts';
import { meterPosition } from './buttons.tsx';
import { onFrame } from './frame.ts';

/** How far a dot can stretch, in units of the drawing. */
const STRETCH = 20;

/** The icon. While `busy`, its dots go up and down by turns. */
export function Mark({ size = 24, busy = false, red = false }: { size?: number; busy?: boolean; red?: boolean }) {
  return (
    <svg className={`mark${busy ? ' busy' : ''}${red ? ' red' : ''}`} width={size} height={size} viewBox="0 0 128 128" aria-hidden="true">
      <rect className="mark-tile" width="128" height="128" rx="29" />
      <path d="M23 58v6c0 18 12 29 30 29h22c18 0 30-11 30-29v-6" />
      <rect className="mark-dot" x="36.5" y="27.5" width="21" height="21" rx="10.5" />
      <rect className="mark-dot" x="70.5" y="27.5" width="21" height="21" rx="10.5" />
    </svg>
  );
}

/** The icon in the studio: its dots rise with the left and the right side of the song. Red while recording. */
export function LiveMark({ size, playing, recording }: { size?: number; playing: boolean; recording: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!playing || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const dots = [...box.current!.querySelectorAll('.mark-dot')];
    const held = [0, 0];
    const draw = (i: number, h: number) => {
      dots[i]!.setAttribute('y', (27.5 - h).toFixed(1));
      dots[i]!.setAttribute('height', (21 + h).toFixed(1));
    };
    const stop = onFrame(() => {
      const { sides = [0, 0] } = player.level('master');
      // Squared, so that what is quiet hardly moves them.
      sides.forEach((level, i) => {
        held[i] = Math.max(meterPosition(level) ** 2, held[i]! - 0.03, 0);
        draw(i, Math.min(1, held[i]!) * STRETCH);
      });
    });
    return () => { stop(); draw(0, 0); draw(1, 0); };
  }, [playing]);
  return <span ref={box} className="mark-live"><Mark size={size} red={recording} /></span>;
}

/** The icon and the name, for the eye only: say "SawtLab" beside it. */
export function Logo({ size = 30 }: { size?: number }) {
  return (
    <span className="logo" aria-hidden="true">
      <Mark size={size} />
      <Wordmark height={size * 0.956} />
    </span>
  );
}

export function Wordmark({ height }: { height: number }) {
  return (
    <svg className="wordmark" width={height * 531 / 130} height={height} viewBox="-6 -121 531 130" aria-hidden="true">
      <path d="M43-60C39-68 33-72 24-72C12-72 5-66 5-57C5-47 13-43 24-40.5C36-38 45-34 45-23.5C45-13 37-8 24-8C14-8 7-12 3-21M131-72V-8M158-72v43a21 21 0 0 0 42 0v-43M200-29a21 21 0 0 0 42 0v-43M284-102v72c0 14 7 22 20 22M268-72h34M331-112V-8M421-72V-8M452-112V-8" />
      <circle cx="99" cy="-40" r="32" /><circle cx="389" cy="-40" r="32" /><circle cx="484" cy="-40" r="32" />
    </svg>
  );
}
