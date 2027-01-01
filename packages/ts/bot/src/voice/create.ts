import { loadNative } from '../native-module';
import type { JoinOptions } from './call';
import { BroadcastInRust } from './native';
import { Broadcast } from './player';

/** For calls that were joined with the same `media`. */
export function createBroadcast(options: Pick<JoinOptions, 'media'> = {}): Broadcast {
	if (options.media !== 'native') return new Broadcast();
	loadNative();
	return new BroadcastInRust();
}
