/** The Library: your songs, whenever none is open. */
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { useCloud } from '../../cloud/sync.ts';
import { onlineAvailable } from '../../online/config.ts';
import { run } from '../actions.ts';
import { Button, IconButton, Menu, type MenuItem, topDialog } from '../controls.tsx';
import { closeDialog } from '../dialogs/ask.tsx';
import { BRING_SONGS, bringSongs, DEADLINE, openBandlabDialog } from '../dialogs/ImportDialogs.tsx';
import { chooseFiles } from '../files.ts';
import { formatSize, plural } from '../format.ts';
import { Icon } from '../icons.tsx';
import { Logo } from '../Logo.tsx';
import { install, useInstallable } from '../install.tsx';
import { LIBRARY_READY, LibraryLine, LibraryStrip } from '../library.tsx';
import { AccountButton } from '../online/Account.tsx';
import { UploadLine } from '../online/BandlabOnline.tsx';
import { Glyph, PrivacyLink, SourceLink, TermsLink } from '../online/bits.tsx';
import { useQueue, who } from '../online/queue.ts';
import { refreshQuietly } from '../online/session.ts';
import { Invitations, useLinks } from '../online/Songs.tsx';
import { useOnline } from '../online/state.ts';
import { useView } from '../session.ts';
import { newSong, openSaved, useApp } from '../song.ts';
import { showBand, showPage, useBand } from './address.ts';
import { Deleted } from './Deleted.tsx';
import { Invitation } from './Invitation.tsx';
import { playOrPause, stopListening, useListening } from './listen.ts';
import { AccountPlace } from './Account.tsx';
import { cameFrom } from './came.ts';
import { useWithout } from './cloud.ts';
import { JoinPage, Landing, RevisionPage } from './Landing.tsx';
import { Invites } from './People.tsx';
import { PlayerBar } from './PlayerBar.tsx';
import { ProjectPage } from './ProjectPage.tsx';
import { Row } from './Row.tsx';
import { arrange, entriesOf, type Sort, useSongs, type View } from './songs.ts';
import './home.css';

const VoiceScreen = lazy(() => import('../voice/VoiceScreen.tsx').then((m) => ({ default: m.VoiceScreen })));
const MasteringScreen = lazy(() => import('../dialogs/MasteringScreen.tsx').then((m) => ({ default: m.MasteringScreen })));
/** A screen of its own, with the way back. */
function Page({ page }: { page: 'voice' | 'mastering' }) {
  const from = cameFrom((s) => s.song);
  const back = () => { cameFrom.setState({ song: null }); if (from) run(openSaved(from.id)); else showBand(null); };
  return (
    <main className="home-page" tabIndex={-1}>
      <button type="button" className="project-back" onClick={back}><Icon name="chevron" size={12} />{from ? `Back to “${from.name}”` : 'Library'}</button>
      <Suspense fallback={<p role="status">Opening…</p>}>{page === 'voice' ? <VoiceScreen /> : <MasteringScreen />}</Suspense>
    </main>
  );
}

/** Stays as it is while a song is open in between. */
export const useHome = create<{ view: View; sort: Sort; search: string }>(() => ({ view: 'all', sort: 'changed', search: '' }));
/** How far down the list was, for the way back from a song. */
let scrolled = 0;

const SORTS: Record<Sort, string> = { changed: 'Last changed', name: 'Name', newest: 'Newest' };
interface Place { view: View; name: string; icon: ReactNode }
/** The links on the left. More kinds of songs, or other pages, go in here. */
const PLACES: Place[] = [{ view: 'all', name: 'All songs', icon: <Icon name="wave" /> }, { view: 'bandlab', name: 'From BandLab', icon: <Icon name="bring" /> }, ...(onlineAvailable ? [] : [{ view: 'together' as const, name: 'Collaborations', icon: <Glyph name="share" /> }])];
const ONLINE_PLACES: Place[] = [{ view: 'shared', name: 'Shared with me', icon: <Glyph name="person" /> }, { view: 'together', name: 'Collaborations', icon: <Glyph name="share" /> }];
const NONE: Record<View, string> = {
  all: 'No songs yet.', bandlab: 'No songs from BandLab yet. Import brings them here.', shared: 'Nobody has shared a song with you yet.',
  together: onlineAvailable ? 'Nothing yet. Open a song, press Share, and it shows here on every device you sign in on.' : 'Songs you make with friends will show here. That needs an online studio, which SawtLab doesn\'t have yet.', deleted: '',
};

const isBusy = (el: Element | null): boolean => !!topDialog() || !!el?.closest?.('button, input, select, textarea, a, summary, [popover]');

/** Bytes this site takes in the browser. Undefined where the browser doesn't say. */
function useSpace(songs: unknown): number | undefined {
  const [space, setSpace] = useState<number>();
  useEffect(() => { globalThis.navigator?.storage?.estimate?.().then(({ usage }) => setSpace(usage), console.debug); }, [songs]);
  return space;
}

/** The bands' screens, fetched once there is a band to show. Null until then, and without a connection. */
function useBandScreens(wanted: boolean): typeof import('../online/Bands.tsx') | null {
  const [screens, setScreens] = useState<typeof import('../online/Bands.tsx') | null>(null);
  useEffect(() => { if (wanted) import('../online/Bands.tsx').then(setScreens, console.debug); }, [wanted]);
  return screens;
}

const CARD = 'openlab:bring-card';
/** The six colours of new tracks. */
const BARS = [['#f12b18', 30], ['#03c37d', 62], ['#ffaf14', 92], ['#b400ff', 70], ['#00c6d1', 46], ['#3093f6', 22]] as const;
function BringCard() {
  const [closed, setClosed] = useState(() => { try { return localStorage.getItem(CARD) === 'closed'; } catch { return false; } });
  if (closed) return null;
  const close = () => { setClosed(true); try { localStorage.setItem(CARD, 'closed'); } catch { /* It shows again next time. */ } };
  return (
    <section className="home-card" aria-labelledby="home-card">
      <IconButton icon="close" label="Close" onClick={close} />
      <svg viewBox="0 0 240 130" aria-hidden="true">{BARS.map(([color, h], i) => <rect key={color} x={50 + i * 25} y={65 - h / 2} width="14" height={h} rx="7" fill={color} />)}</svg>
      <h2 id="home-card">Bring your songs from <b>BandLab</b></h2>
      <p>{DEADLINE}</p>
      <Button primary onClick={bringSongs}>Bring my songs</Button>
    </section>
  );
}

export function Home({ openFiles }: { openFiles(files: File[]): void }) {
  const { songs, problem, bin, refresh } = useSongs();
  const { view: chosen, sort, search } = useHome();
  const notice = useApp((s) => s.notice);
  const arriving = useApp((s) => (!!s.asking && s.asking !== 'lost') || (!!s.library && !s.library.isOver));
  const came = useApp((s) => s.library?.songs.filter((x) => x.state === 'ready').length ?? 0);
  const phone = useView((v) => v.size === 'phone');
  const me = useOnline((s) => s.me);
  const online = useOnline((s) => s.songs);
  const links = useLinks();
  const bands = useOnline((s) => s.bands.length > 0);
  const space = useSpace(songs);
  const installable = useInstallable();
  const cloud = useCloud((s) => s.isHere);
  const projects = useCloud((s) => s.projects);
  const cloudLinks = useCloud((s) => s.links);
  const joined = useCloud((s) => !!s.me) && cloud;
  const without = useWithout((s) => s.on);
  const page = useBand((s) => s.page);
  const synced = useCloud((s) => s.syncedAt);
  // What came from another device.
  useEffect(() => { if (synced) void refresh(); }, [synced]);
  const signedIn = onlineAvailable && !!me;
  const invited = !!who();
  const goesOnline = useQueue((s) => s.choice.on) && invited;
  // Also when it was turned off since.
  const wentOnline = useQueue((s) => s.all > s.waiting.size) && invited;
  const view = signedIn || !onlineAvailable || !ONLINE_PLACES.some((p) => p.view === chosen) ? chosen : 'all';
  const asked = useBand((s) => s.id);
  const band = signedIn ? asked : null;
  const project = useBand((s) => s.song);
  const screens = useBandScreens(signedIn && (bands || !!band));
  const entries = useMemo(() => songs && entriesOf(songs, online ?? [], links, { projects, links: cloudLinks }), [songs, online, links, projects, cloudLinks]);
  const shown = useMemo(() => entries && arrange(entries, view, sort, search), [entries, view, sort, search]);
  const copies = shown?.filter((s) => s.online?.folded) ?? [];
  const body = useRef<HTMLDivElement>(null);
  const listed = !!songs;
  useLayoutEffect(() => { if (listed && body.current) body.current.scrollTop = scrolled; }, [listed]);
  // The storage tells only the other tabs of a new song.
  useEffect(() => { if (came) void refresh(); }, [came]);
  // Nor does it tell this one of a song that came just now from a link or an invitation.
  useEffect(() => { if (project) void refresh(); }, [project, refresh]);
  const then = useCallback((job: Promise<unknown>) => run(job.finally(refresh)), [refresh]);

  useEffect(() => {
    refreshQuietly();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== ' ' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !useListening.getState().song || isBusy(e.target as Element | null)) return;
      e.preventDefault();
      if (!e.repeat) playOrPause();
    };
    window.addEventListener('keydown', onKey);
    // This screen goes when a song opens.
    return () => { window.removeEventListener('keydown', onKey); stopListening(); };
  }, []);

  const importItems = (): MenuItem[] => [
    { label: BRING_SONGS, icon: 'bring', run: bringSongs },
    { label: 'Open a file', icon: 'folder', ...(!phone && { about: 'Or drop it anywhere: songs, BandLab exports, audio and MIDI' }), run: () => void chooseFiles().then(openFiles) },
    { label: 'Master finished files', icon: 'effects', run: () => showPage('mastering') },
  ];
  const sortItems = (): MenuItem[] => (Object.keys(SORTS) as Sort[]).map((s) => ({ label: SORTS[s], checked: s === sort, run: () => useHome.setState({ sort: s }) }));
  const create = <Button primary icon="plus" className="home-new" onClick={() => run(newSong())}>New song</Button>;
  const goHome = () => { useHome.setState({ view: 'all' }); showBand(null); };
  const link = ({ view: to, name, icon }: Place, count?: number) => (
    <button key={to} type="button" aria-current={to === view && !band && !project ? 'page' : undefined} onClick={() => { useHome.setState({ view: to }); showBand(null); }}>
      {icon}<span>{name}</span>{!!count && <span className="home-count num">{count}</span>}
    </button>
  );
  const isEmpty = !entries?.length;
  const field = !isEmpty && (
    <label className="home-search">
      <Icon name="search" />
      <input className="ctl-input" type="search" aria-label="Search songs and people" placeholder="Search songs and people" value={search} onChange={(e) => useHome.setState({ search: e.target.value })} />
    </label>
  );
  const places = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!phone) return;
    const nav = places.current;
    if (!nav) return;
    const current = nav.querySelector('[aria-current="page"]');
    if (!current) return;
    const row = nav.getBoundingClientRect(), item = current.getBoundingClientRect();
    nav.scrollLeft += Math.min(0, item.left - row.left) + Math.max(0, item.right - row.right);
  }, [phone, view, band, project, screens, signedIn]);
  /** The first visit: the page itself says how to begin. */
  const isFirst = songs?.length === 0 && isEmpty && !signedIn && !arriving;
  const whole = !arriving && !!songs && isEmpty && <Button icon="bring" className="home-new" onClick={bringSongs}>{BRING_SONGS}</Button>;

  const opened = /^(join|revision)\/(.+)$/.exec(page ?? '');
  if (opened || (cloud && !joined && !without && !page && !project)) {
    return <div className="home open">{opened?.[1] === 'join' ? <JoinPage key={page} token={opened[2]!} /> : opened ? <RevisionPage key={page} token={opened[2]!} /> : <Landing />}<footer className="home-foot"><PlayerBar /></footer></div>;
  }
  return (
    <div className="home">
      <header className="home-head">
        <h1 className="home-brand"><Logo /><span className="sr-only">SawtLab, Library</span></h1>
        {!phone && (
          <div className="home-top" role="navigation" aria-label="SawtLab">
            <button type="button" aria-current={page ? undefined : 'page'} onClick={goHome}><Icon name="note" />Library</button>
            <button type="button" aria-current={page === 'voice' ? 'page' : undefined} onClick={() => showPage('voice')}><Icon name="mic" />Voice training</button>
            <button type="button" aria-current={page === 'mastering' ? 'page' : undefined} onClick={() => showPage('mastering')}><Icon name="effects" />Mastering</button>
          </div>
        )}
        {onlineAvailable && <AccountButton words />}
        {cloud && phone && <AccountPlace />}
        {!phone && <Button primary icon="plus" className="home-create" onClick={() => run(newSong())}>Create</Button>}
        {cloud && !phone && <AccountPlace />}
      </header>
      {page ? <div className="home-body"><Page key={page} page={page as 'voice' | 'mastering'} /></div> : <div ref={body} className="home-body" onScroll={(e) => { if (listed) scrolled = e.currentTarget.scrollTop; }}>
        <div className="home-side">
          <div className="home-links">
            <nav ref={places} aria-label="Library">
              {PLACES.map((p) => link(p))}
              {signedIn && ONLINE_PLACES.map((p) => link(p))}
              {signedIn && bands && screens && <><h2>Bands</h2><screens.BandLinks open={showBand} current={band} /></>}
              {!phone && <>
                <hr />
                {link({ view: 'deleted', name: 'Deleted songs', icon: <Icon name="trash" /> }, bin.songs.length)}
                <button type="button" onClick={bringSongs}><Icon name="bring" /><span>{BRING_SONGS}</span></button>
                {installable && <button type="button" onClick={install}><Icon name="plus" /><span>Install SawtLab</span></button>}
              </>}
            </nav>
            {phone && (
              <Menu className="home-places" label={`More places, ${plural(bin.songs.length, 'deleted song')}`} items={() => [
                { label: `Deleted songs (${bin.songs.length})`, icon: 'trash', checked: view === 'deleted', run: () => { useHome.setState({ view: 'deleted' }); showBand(null); } },
                { label: 'Voice training', icon: 'mic', run: () => showPage('voice') },
                { label: 'Mastering', icon: 'effects', run: () => showPage('mastering') },
                ...(installable ? [{ label: 'Put SawtLab on your home screen', icon: 'plus' as const, run: install }] : []),
              ]}><Icon name="more" />{!!bin.songs.length && <span>{bin.songs.length}</span>}</Menu>
            )}
          </div>
        </div>
        <main className="home-main" tabIndex={-1}>
          {notice && <p className="notice" role="alert">{notice}</p>}
          {problem && <div className="notice home-problem" role="alert"><p>Your songs can't be shown right now. {problem}</p><Button onClick={() => void refresh()}>Try again</Button></div>}
          <LibraryStrip showBookmark={openBandlabDialog} />
          {LIBRARY_READY && !arriving && <LibraryLine songs={songs} changed={refresh} />}
          {signedIn && <UploadLine songs={songs} refresh={refresh} />}
          {signedIn && <Invitations />}
          {joined && <Invites />}
          {band ? (
            <section aria-label="Band">
              {screens ? <screens.BandPage id={band} left={() => showBand(null)} edited={closeDialog} /> : <p role="status">The band shows once there is a connection.</p>}
            </section>
          ) : project ? <ProjectPage key={project} id={project} entry={entries?.find((e) => e.id === project)} loading={!entries} then={then} />
            : view === 'deleted' ? <Deleted {...bin} then={then} refresh={refresh} /> : (
            <section aria-label={[...PLACES, ...ONLINE_PLACES].find((p) => p.view === view)!.name}>
              {/* The list has no room for it on a phone. Without any songs it is at the bottom. */}
              {phone && !arriving && view === 'bandlab' && !isEmpty && <Button icon="bring" className="home-bring" onClick={bringSongs}>{BRING_SONGS}</Button>}
              <div className="home-tools">
                {phone && field}
                {!isEmpty && <Menu className="ctl-button" label={`Sort by: ${SORTS[sort]}`} items={sortItems}>{phone ? <Icon name="sort" /> : <><span>{SORTS[sort]}</span><Icon name="chevron" size={12} /></>}</Menu>}
                <span className="home-tools-gap" />
                <Menu className="ctl-button" label="Import" items={importItems}><Icon name="bring" />{!phone && <span>Import</span>}</Menu>
                {!phone && !isFirst && whole}
                {!phone && !isFirst && create}
              </div>
              {!phone && field}
              {isFirst && <Invitation start={!phone && create} />}
              {shown?.length === 0 && (!isEmpty || signedIn) && <p className="dim home-none">{search.trim() && !isEmpty ? `Nothing here matches "${search.trim()}".` : view === 'together' && cloud ? joined ? 'Nothing yet. Open a song\'s page and press Invite, and it shows here.' : 'Sign in to make songs with friends.' : NONE[view]}</p>}
              <ul className="home-songs" aria-label="Songs">{shown?.filter((s) => !s.online?.folded).map((s) => <Row key={s.key} song={s} then={then} />)}</ul>
              {!!copies.length && <details className="online-copies">
                <summary>Copies from before joining ({copies.length})</summary>
                <ul className="home-songs">{copies.map((s) => <Row key={s.key} song={s} then={then} />)}</ul>
              </details>}
              {signedIn && me.invited && !online && <p className="dim" role="status">Your online songs show once there is a connection. Those you have opened here open without one.</p>}
              {search.trim() && <p className="sr-only" role="status">{plural(shown?.length ?? 0, 'song')} found</p>}
            </section>
          )}
        </main>
        <aside className="home-aside" aria-label="About your songs">
          {!phone && !isFirst && songs && <BringCard />}
          <p className="dim">
            {songs && `${plural(songs.length, 'song')}${space && songs.length ? `, ${formatSize(space)} in this browser` : ''}. `}
            {joined ? 'Your songs and their revisions are on this device and online.' : goesOnline || wentOnline
              ? `Songs are kept in this browser, on this ${phone ? 'device' : 'computer'}. What you share is online too, and so are ${goesOnline ? 'your songs from BandLab, one after the other' : 'songs from BandLab that went online before'}. Only you can open those until you share one.`
              : `Songs stay in this browser, on this ${phone ? 'device' : 'computer'}. ${onlineAvailable ? 'Only what you share goes online.' : 'Nothing is uploaded.'}`} <PrivacyLink />, <TermsLink />, <SourceLink />
          </p>
        </aside>
      </div>}
      <footer className="home-foot"><PlayerBar />{phone && !project && !page && !isFirst && whole}{phone && !project && !page && create}</footer>
    </div>
  );
}
