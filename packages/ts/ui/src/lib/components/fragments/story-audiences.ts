import type { StoryAudience } from '@slyng/types';

/** Who can see a story, from everyone to the fewest. */
export const STORY_AUDIENCES: { value: StoryAudience; label: string; about: string }[] = [
	{ value: 'public', label: 'Public', about: 'Anyone can see it.' },
	{
		value: 'followers',
		label: 'Followers',
		about: 'Only people who follow you see it. Anyone on this site can follow you.'
	},
	{
		value: 'friends',
		label: 'Friends',
		about: 'Only your friends see it, whether they follow you or not.'
	},
	{
		value: 'close_friends',
		label: 'Close friends',
		about: 'Only friends you marked with a star see it.'
	}
];

export const audienceLabel = (audience: StoryAudience): string =>
	STORY_AUDIENCES.find((a) => a.value === audience)?.label ?? 'Public';
