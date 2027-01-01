import { randomInt } from 'node:crypto';

const LETTERS = '0123456789abcdefghijklmnopqrstuvwxyz';

/** An ID like the ones the database makes, for when it has to be known beforehand. */
export const newId = () =>
	Array.from({ length: 20 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
