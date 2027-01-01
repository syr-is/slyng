/**
 * What the rest of the package knows about calls. The code that joins them is
 * in ./voice and is only loaded by the first `channel.join()`.
 */

import type { Call } from './voice/call';

export type { Broadcast } from './voice/player';

/** What `channel.join()` gives you. */
export type VoiceConnection = Call;
