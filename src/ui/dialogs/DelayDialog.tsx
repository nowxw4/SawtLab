/** Recording delay by itself: one test for each device, so that recordings land where they were sung. */
import type { Id } from '../../model/types.ts';
import { Button, Dialog } from '../controls.tsx';
import { inputOf, isTested, useInput } from '../inputs.ts';
import { toast } from '../toast.ts';
import { closeDialog, showDialog } from './ask.tsx';
import { LatencyTest } from './LatencyTest.tsx';
import './delay.css';

export const openDelay = (trackId: Id): void => showDialog(<DelayDialog trackId={trackId} />);

export function DelayDialog({ trackId }: { trackId: Id }) {
  return (
    <Dialog title="Recording delay" onClose={closeDialog}>
      <div className="form">
        <p>Every phone, computer and pair of headphones hands over the sound a little late. This test plays clicks, hears them come back, and moves your recordings by exactly that much.</p>
        <p className="dim">Use the microphone and headphones you record with. Test again when you change them. Bluetooth headphones are the latest of all, and a cable is best.</p>
        <LatencyTest trackId={trackId} begin />
      </div>
      <div className="ctl-dialog-actions"><Button primary onClick={closeDialog}>Done</Button></div>
    </Dialog>
  );
}

/** Opens the test, and says whether this device has been through it. */
export function DelayButton({ trackId }: { trackId: Id }) {
  const input = useInput();
  const { deviceId } = inputOf(trackId, input);
  const tested = isTested(deviceId, input);
  return (
    <button type="button" className={`delay${tested ? ' tested' : ''}`} onClick={() => openDelay(trackId)}>
      <span>Recording delay</span>
      <span className="delay-state">{tested ? 'Tested' : 'Not tested yet'}</span>
    </button>
  );
}

let told = false;
/** After the first recording on a device that was never tested. Once, and never while recording. */
export function offerDelayTest(trackId: Id): void {
  if (told || isTested(inputOf(trackId).deviceId)) return;
  told = true;
  toast({ text: 'Does your recording sound a little late? Test the delay of this device once, and it is corrected from then on.', actions: [{ label: 'Test the delay', run: () => openDelay(trackId) }] });
}
