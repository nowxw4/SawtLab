/** Putting the studio on the home screen or among the programs, where it opens like an app of its own. */
import { create } from 'zustand';
import { run } from './actions.ts';
import { Button, Dialog } from './controls.tsx';
import { closeDialog, showDialog } from './dialogs/ask.tsx';

/** Chrome, Edge and Android hand this over and then ask by themselves. Safari and Firefox don't know it. */
interface InstallEvent extends Event { prompt(): Promise<unknown> }
const useOffer = create<{ event: InstallEvent | null; installed: boolean }>(() => ({
  event: null, installed: !!globalThis.matchMedia?.('(display-mode: standalone)').matches || !!(globalThis.navigator as { standalone?: boolean } | undefined)?.standalone,
}));
globalThis.window?.addEventListener?.('beforeinstallprompt', (e) => { e.preventDefault(); useOffer.setState({ event: e as InstallEvent }); });
globalThis.window?.addEventListener?.('appinstalled', () => useOffer.setState({ event: null, installed: true }));

/** Whether there is anything to offer: not when it already runs as an app. */
export const useInstallable = (): boolean => useOffer((s) => !s.installed);

/** An iPad says it is a Mac, but a Mac has no touch screen. */
export const deviceOf = ({ userAgent, maxTouchPoints }: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): 'apple' | 'android' | 'computer' => (
  /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1) ? 'apple' : /Android/.test(userAgent) ? 'android' : 'computer'
);

export function install(): void {
  const { event } = useOffer.getState();
  if (!event) { showDialog(<InstallDialog device={deviceOf(navigator)} />); return; }
  // It can only be used once.
  useOffer.setState({ event: null });
  run(event.prompt().then(() => {}));
}

export function InstallDialog({ device }: { device: ReturnType<typeof deviceOf> }) {
  return (
    <Dialog title="Install SawtLab" onClose={closeDialog}>
      <div className="form">
        {device === 'apple' && <>
          <ol>
            <li>Open this page in Safari.</li>
            <li>Press the Share button, the square with the arrow.</li>
            <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
          </ol>
          <p>Do this before your first song. The installed studio keeps its own songs, and Safari can clear a page that wasn't opened for a week.</p>
        </>}
        {device === 'android' && <ol><li>Open this page in Chrome.</li><li>Press the three dots at the top.</li><li>Choose <b>Add to home screen</b>, then <b>Install</b>.</li></ol>}
        {device === 'computer' && <p>In Chrome or Edge, press the install icon at the right end of the address bar. In Safari on a Mac, choose File, then Add to Dock.</p>}
      </div>
      <div className="ctl-dialog-actions"><Button primary onClick={closeDialog}>Done</Button></div>
    </Dialog>
  );
}
