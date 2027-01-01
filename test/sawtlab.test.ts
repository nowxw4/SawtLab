/** What SawtLab adds: the library of effects, and Correct Tune as a circle. */
import { afterEach, describe, expect, it } from 'vitest';
import { attribute, closeAll, fire, refresh, show } from './dock-kit.ts';
import { effects } from '../src/effects/registry.ts';
import { newProject, newTrack } from '../src/model/ops.ts';
import { useStudio } from '../src/model/store.ts';

Object.assign(globalThis, { location: { origin: '', pathname: '' } });
const { DockFrame } = await import('../src/ui/DockFrame.tsx');
const { findEffects, useLibrary } = await import('../src/ui/dock/EffectLibrary.tsx');
const { noteIn, steady } = await import('../src/ui/dock/sung.ts');
const { notesIn } = await import('../src/ui/dock/music.ts');
const { useView } = await import('../src/ui/view.ts');

const track = () => useStudio.getState().project.tracks[0]!;
const open = (dockTab: 'effects' | 'sound') => {
  useStudio.getState().open({ ...newProject('Song'), tracks: [{ ...newTrack('audio', 'Voice'), id: 'voice' }] });
  useStudio.getState().selectTrack('voice');
  useView.setState({ size: 'wide', dockOpen: true, dockTab });
  return show(DockFrame, {});
};
afterEach(() => { closeAll(); useLibrary.setState({ open: true }); });

it('offers every effect as a card, and finds them by name, kind and what they do', () => {
  const ui = open('effects');
  expect(ui.all('button').filter((b) => /^Add .+\. /.test(String(attribute(b, 'aria-label'))))).toHaveLength(effects.length);
  expect(findEffects('reverb').length).toBeGreaterThan(2);
  expect(findEffects('', 'delay').every((e) => e.category === 'delay')).toBe(true);
  expect(findEffects('nothing is called this')).toEqual([]);
});

it('puts a pressed card last in the chain, as one undo step each', () => {
  const ui = open('effects');
  expect(track().effects).toEqual([]);
  const cards = () => ui.all('button').filter((b) => /^Add .+\. /.test(String(attribute(b, 'aria-label'))));
  for (const i of [3, 0]) { fire(cards()[i]!, 'onClick'); refresh(); }
  expect(track().effects.map((e) => e.type)).toEqual([effects[3]!.id, effects[0]!.id]);
  expect(useStudio.getState().past).toHaveLength(2);
});

it('has the twelve notes around the strength, and never leaves out the key', () => {
  const ui = open('sound');
  const notes = () => ui.all('button').filter((b) => notesIn(0, null).includes(b.words));
  expect(notes()).toHaveLength(12);
  expect(attribute(notes()[0]!, 'disabled')).toBe(true);
  ui.get('Strength');
  fire(notes()[1]!, 'onClick');
  refresh();
  expect(attribute(notes()[1]!, 'aria-pressed')).toBe(false);
});

it('writes the notes as the key does', () => {
  expect(notesIn(4, 'major')[8]).toBe('G#');
  expect(notesIn(3, 'major')[8]).toBe('A♭');
  expect(notesIn(9, 'minor')[1]).toBe('C#');
});

it('takes over the key of the song, which is offered once there is one', () => {
  const ui = open('sound');
  const offer = () => ui.all('button').find((b) => b.words.startsWith("Use the song's key"));
  expect(offer()).toBeUndefined();
  useStudio.getState().edit('Key', (p) => ({ ...p, key: 'D' }));
  refresh();
  fire(offer()!, 'onClick');
  expect(track().autoPitch!.tonic).toBe(2);
});

it('keeps the way of tuning, the mix and the harmonies in a drawer', () => {
  const ui = open('sound');
  expect(ui.find('Hard')).toBeUndefined();
  fire(ui.get('Way of tuning, mix and harmonies'), 'onClick');
  refresh();
  fire(ui.get('Hard'), 'onClick');
  expect(track().autoPitch!.way).toBe('tight');
  for (const name of ['Mix', 'Voice 1']) ui.get(name);
});

describe('the note that is being sung', () => {
  const sing = (midi: number, level = 0.3) => Float32Array.from({ length: 2048 }, (_, i) => {
    const at = 2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) * i / 48000;
    return level * (Math.sin(at) + 0.5 * Math.sin(2 * at) + 0.3 * Math.sin(3 * at));
  });
  it('is the same key in every octave, also a little out of tune, and none in a quiet room', () => {
    for (const midi of [45, 57, 69, 81]) expect(noteIn(sing(midi + 0.3), 48000)).toBe(9);
    expect(noteIn(sing(60), 48000)).toBe(0);
    expect(noteIn(sing(60, 0.001), 48000)).toBeNull();
    expect(noteIn(new Float32Array(2048), 48000)).toBeNull();
  });
  it('does not flicker at one odd reading or a consonant, and goes out after the voice', () => {
    const settle = steady();
    expect([4, 4, 11, 4, 4, null, null, 4, 7, 7, null, null, null, null].map(settle)).toEqual([null, 4, 4, 4, 4, 4, 4, 4, 4, 7, 7, 7, 7, null]);
  });
});

it('knows an iPad, which says it is a Mac', async () => {
  const { deviceOf } = await import('../src/ui/install.tsx');
  const of = (userAgent: string, maxTouchPoints = 0) => deviceOf({ userAgent, maxTouchPoints });
  expect([of('(iPhone; CPU iPhone OS 18_0)', 5), of('(Macintosh; Intel Mac OS X)', 5), of('(Macintosh; Intel Mac OS X)'), of('(Linux; Android 15)', 5)]).toEqual(['apple', 'apple', 'computer', 'android']);
});

it('shows on the voice panel whether the recording delay of this device was tested', async () => {
  const { useInput } = await import('../src/ui/inputs.ts');
  const ui = open('sound');
  expect(ui.text()).toContain('Not tested yet');
  useInput.setState({ calibration: { '': 0.042 } });
  refresh();
  expect(ui.text()).not.toContain('Not tested yet');
  expect(ui.text()).toContain('Tested');
  useInput.setState({ calibration: {} });
});
