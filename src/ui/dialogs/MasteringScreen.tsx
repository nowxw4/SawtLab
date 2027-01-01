/** The mastering screen: finished files or songs of the Library go in, one file or one ZIP comes out. */
import { type DragEvent, useEffect, useRef, useState } from 'react';
import { MASTERING_PRESETS } from '../../engine/mastering.ts';
import { masterFiles } from '../../export/batch-master.ts';
import type { M4aBitrate } from '../../export/m4a.ts';
import type { Mp3Bitrate } from '../../export/mp3.ts';
import type { StemFormat } from '../../export/stems.ts';
import type { WavBits } from '../../export/wav.ts';
import { newMastering } from '../../model/ops.ts';
import { Button, IconButton, Knob, Menu, Progress, Select, Switch } from '../controls.tsx';
import { mixOf, wasCancelled } from '../exporting.ts';
import { chooseFiles } from '../files.ts';
import { formatPercent, plural, signed } from '../format.ts';
import { download, fileName } from '../song.ts';
import { during, messageOf } from '../toast.ts';
import { db } from '../session.ts';
import './mastering.css';

const formatTone = (v: number) => `${signed(v)} dB`;

/** The song as it is before mastering, or it would be mastered twice. */
async function plainMix(id: string, signal: AbortSignal, tell: (fraction: number) => void): Promise<File> {
  const project = { ...await db.load(id), mastering: null };
  return new File([await mixOf(project, signal, tell)], `${fileName(project.name, 'wav')}`, { type: 'audio/wav' });
}

export function MasteringScreen() {
  const [files, setFiles] = useState<File[]>([]);
  const [preset, setPreset] = useState('balanced');
  const [intensity, setIntensity] = useState(0.5);
  const [low, setLow] = useState(0);
  const [mid, setMid] = useState(0);
  const [high, setHigh] = useState(0);
  const [autoInput, setAutoInput] = useState(true);
  const [format, setFormat] = useState<StemFormat>('wav');
  const [bits, setBits] = useState<WavBits>(24);
  const [kbps, setKbps] = useState<Mp3Bitrate>(320);
  const [m4aKbps, setM4aKbps] = useState<M4aBitrate>(256);
  const [m4a, setM4a] = useState<M4aBitrate[] | null>(null);
  const [progress, setProgress] = useState<{ fraction: number; label: string } | null>(null);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    void import('../../export/m4a.ts').then((x) => x.m4aBitrates()).then((can) => {
      setM4a(can);
      if (can[0]) setM4aKbps(can[0]!);
    }, console.error);
  }, []);

  const working = progress !== null;
  const pick = async () => {
    const added = await chooseFiles('audio/*,.wav,.mp3,.m4a,.ogg,.flac', true);
    add(added);
  };

  const add = (added: File[]) => { if (added.length) { setFiles((old) => [...old, ...added]); setMessage(null); } };
  const drop = (e: DragEvent) => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); if (!working) add([...e.dataTransfer.files].filter((f) => /^audio\//.test(f.type) || /\.(wav|mp3|m4a|ogg|flac)$/i.test(f.name))); };
  const work = async (label: string, job: (signal: AbortSignal) => Promise<void>) => {
    setMessage(null);
    setProgress({ fraction: 0, label });
    const control = abort.current = new AbortController();
    try { await job(control.signal); } catch (e) {
      if (!wasCancelled(e) && !(e instanceof DOMException && e.name === 'AbortError')) { console.error(e); setMessage({ text: messageOf(e), bad: true }); }
    } finally { setProgress(null); }
  };
  const addSong = (id: string, name: string) => void work(`Getting ${name} ready`, async (signal) => add([await during(() => plainMix(id, signal, (fraction) => setProgress({ fraction, label: `Getting ${name} ready` })))]));
  const [songs, setSongs] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { void db.list().then((l) => setSongs(l.filter((s) => s.about?.length)), console.error); }, []);
  // Nothing goes on behind another screen.
  useEffect(() => () => abort.current?.abort(), []);

  const start = async () => {
    if (!files.length) return;
    await work(`Mastering ${files[0]!.name}`, async (signal) => {
      const mastering = { ...newMastering(preset), intensity, low, mid, high };
      const out = await during(() => masterFiles(files, {
        mastering, format, bits, kbps, m4aKbps, autoInput, signal,
        onProgress: (fraction, label) => setProgress({ fraction, label: `Mastering ${label}` }),
      }));
      download(out.blob, fileName(out.name ?? 'Mastered files', out.ext));
      setMessage({ text: files.length === 1 ? 'Mastered and downloaded.' : `Mastered ${plural(files.length, 'file')} into one ZIP.` });
    });
  };

  return (
    <section className="master" aria-labelledby="master-title" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); } }} onDrop={drop}>
      <div className="master-files">
        <h2 id="master-title">Mastering</h2>
        <p className="dim">Makes finished songs louder and evener, ready to publish. It all happens in this browser.</p>
        <div className="master-drop">
          <p>{files.length ? plural(files.length, 'file') : 'Drop audio files here'}</p>
          <div className="form-row">
            <Button icon="folder" disabled={working} onClick={() => void pick()}>Choose audio files</Button>
            {songs.length > 0 && !working && <Menu className="ctl-button" label="Add one of my songs" items={() => songs.slice(0, 40).map((s) => ({ label: s.name, run: () => addSong(s.id, s.name) }))}><span>Add one of my songs</span></Menu>}
          </div>
        </div>
        {files.length > 0 && (
          <ul className="rows" aria-label="Files to master">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`}>
                <span className="rows-main">{f.name}</span>
                <IconButton small icon="close" label={`Remove ${f.name}`} disabled={working} onClick={() => setFiles((old) => old.filter((_, j) => j !== i))} />
              </li>
            ))}
          </ul>
        )}
        {files.length > 1 && <Button disabled={working} onClick={() => setFiles([])}>Clear list</Button>}
      </div>
      <div className="master-sound">
        <h3>Sound</h3>
        <div className="master-styles" role="group" aria-label="Preset">
          {MASTERING_PRESETS.map((p) => <button key={p.id} type="button" aria-pressed={p.id === preset} disabled={working} onClick={() => setPreset(p.id)}><b>{p.name}</b><small>{p.about}</small></button>)}
        </div>
        <div className="mastering-knobs">
          <Knob label="Intensity" value={intensity} min={0} max={1} defaultValue={0.5} disabled={working} format={formatPercent} onChange={setIntensity} />
          <Knob label="Low" value={low} min={-12} max={12} defaultValue={0} disabled={working} format={formatTone} onChange={setLow} />
          <Knob label="Mid" value={mid} min={-12} max={12} defaultValue={0} disabled={working} format={formatTone} onChange={setMid} />
          <Knob label="High" value={high} min={-12} max={12} defaultValue={0} disabled={working} format={formatTone} onChange={setHigh} />
        </div>
        <Switch label="Set input level automatically for each file" checked={autoInput} disabled={working} onChange={setAutoInput} />
        <h3>File</h3>
        <div className="form-row">
          <Select
            label="Format" value={format} disabled={working} onChange={(v) => setFormat(v as StemFormat)}
            options={[{ value: 'wav', label: 'WAV' }, { value: 'mp3', label: 'MP3' }, ...(m4a?.length ? [{ value: 'm4a', label: 'M4A (AAC)' }] : [])]}
          />
          {format === 'wav' && (
            <Select label="Quality" value={String(bits)} disabled={working} onChange={(v) => setBits(Number(v) as WavBits)} options={[{ value: '16', label: '16-bit' }, { value: '24', label: '24-bit' }, { value: '32', label: '32-bit float' }]} />
          )}
          {format === 'mp3' && (
            <Select label="Quality" value={String(kbps)} disabled={working} onChange={(v) => setKbps(Number(v) as Mp3Bitrate)} options={['320', '256', '192', '128'].map((value) => ({ value, label: `${value} kbps` }))} />
          )}
          {format === 'm4a' && m4a && (
            <Select label="Quality" value={String(m4aKbps)} disabled={working} onChange={(v) => setM4aKbps(Number(v) as M4aBitrate)} options={m4a.map((n) => ({ value: String(n), label: `${n} kbps` }))} />
          )}
        </div>
        {m4a?.length === 0 && <p className="dim">This browser can't make M4A files.</p>}
        {progress && <Progress value={progress.fraction} label={progress.label} />}
        {progress && <p className="dim">{progress.label}…</p>}
        {message && <p className={message.bad ? 'form-error' : 'form-ok'} role={message.bad ? 'alert' : 'status'}>{message.text}</p>}
        <div className="master-go">
          <Button primary large icon="effects" disabled={working || !files.length} onClick={() => void start()}>Master {files.length > 1 ? plural(files.length, 'file') : 'file'}</Button>
          {working && <Button large onClick={() => abort.current?.abort()}>Cancel</Button>}
        </div>
      </div>
    </section>
  );
}
