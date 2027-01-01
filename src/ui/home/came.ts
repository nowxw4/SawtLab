import { create } from 'zustand';
import type { Id } from '../../model/types.ts';

/** The song somebody left for voice training or mastering, for the way back. */
export const cameFrom = create<{ song: { id: Id; name: string } | null }>(() => ({ song: null }));
