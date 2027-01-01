/** The note that is being sung right now: into the microphone, or by the track while the song plays. */
import { type RefObject, useEffect } from 'react';
import { detectPitch } from '../../analysis/index.ts';
import type { Id } from '../../model/types.ts';
import { sourceOf, useInput } from '../inputs.ts';
import { onFrame, player, useTransportState } from '../session.ts';

/** Milliseconds between two looks. */
const EVERY = 45;
/** Long enough for two periods of the lowest voice. */
const FRAME = 2048;
/** Quieter than this is the room and not a voice. */
const QUIET = 0.004;

/** The note of a piece of sound, 0 for C to 11 for B, or null where nobody sings. */
export function noteIn(frame: Float32Array, rate: number): number | null {
  let sum = 0;
  for (const v of frame) sum += v * v;
  if (Math.sqrt(sum / frame.length) < QUIET) return null;
  const pitch = detectPitch(frame, rate);
  return pitch && pitch.clarity >= 0.8 ? ((Math.round(69 + 12 * Math.log2(pitch.hz / 440)) % 12) + 12) % 12 : null;
}

/** A new note has to be heard twice, and a short gap, as at a consonant, doesn't end one. */
export function steady(): (note: number | null) => number | null {
  let shown: number | null = null, next: number | null = null, missed = 0;
  return (note) => {
    if (note === null) {
      next = null;
      if (++missed > 3) shown = null;
    } else {
      missed = 0;
      if (note === next) shown = note;
      next = note;
    }
    return shown;
  };
}

/** Marks the key of the sung note inside `keys` with `data-sung`. Straight in the page, because it changes many times a second. */
export function useSungNote(trackId: Id, keys: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const frame = new Float32Array(FRAME);
    const settle = steady();
    const voice = player.watchVoice(trackId, FRAME);
    let input: AudioNode | null = null, ear: AnalyserNode | null = null;
    const listenTo = (to: AudioNode | null) => {
      if (to === input) return;
      // An input that was closed has let go of everything by itself.
      try { if (input && ear) input.disconnect(ear); } catch { /* See above. */ }
      input = to;
      ear = to && new AnalyserNode(to.context, { fftSize: FRAME });
      if (to && ear) to.connect(ear);
    };
    const show = (note: number | null) => {
      const all = keys.current?.children ?? [];
      for (let i = 0; i < all.length; i++) all[i]!.toggleAttribute('data-sung', i === note);
    };
    /** What the track sang, until it has come out of the speakers. */
    let coming: { at: number; note: number | null }[] = [];
    let next = 0, last: number | null = null, track: number | null = null;
    const off = onFrame((now) => {
      if (now < next) return;
      next = now + EVERY;
      const { armed } = useInput.getState();
      const { recorder } = sourceOf(trackId);
      listenTo(recorder.isOpen && (!armed.length || armed.includes(trackId)) ? recorder.input : null);
      let note: number | null = null;
      if (ear) {
        ear.getFloatTimeDomainData(frame);
        note = noteIn(frame, ear.context.sampleRate);
      }
      if (useTransportState.getState().playing) {
        const rate = voice.read(frame);
        coming.push({ at: player.ctx.currentTime, note: rate ? noteIn(frame, rate) : null });
        const heard = coming.filter((c) => c.at <= player.heard);
        coming = coming.slice(heard.length);
        // While you sing along, yours is the one to follow.
        if (heard.length) track = heard.at(-1)!.note;
        note ??= track;
      } else { coming = []; track = null; }
      const shown = settle(note);
      if (shown !== last) show(last = shown);
    });
    return () => { off(); voice.stop(); listenTo(null); if (last !== null) show(null); };
  }, [trackId, keys]);
}
