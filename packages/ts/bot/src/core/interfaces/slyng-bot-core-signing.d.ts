// Made from packages/rust/slyng-bot-core by codegen/build.mjs.
/** @module Interface slyng:bot-core/signing@0.1.0 **/
export function newKey(entropy: Uint8Array): string;
/**
 * @throws {Failure} The error of the result.
 */
export function publicKey(key: string): string;
export function signedAsBot(call: string): boolean;
/**
 * @throws {Failure} The error of the result.
 */
export function signCall(call: string, request: Uint8Array, who: Identity, place: Place, now: number, entropy: Uint8Array): string;
/**
 * @throws {Failure} The error of the result.
 */
export function keyProof(bot: string, site: string, challenge: string, key: string): string;
/**
 * @throws {Failure} The error of the result.
 */
export function checkOwnKey(key: string, known: string | undefined, hasGrant: boolean): void;
/**
 * @throws {Failure} The error of the result.
 */
export function ask(bot: Identity, options: string, now: number, entropy: Uint8Array): Question;
/**
 * @throws {Failure} The error of the result.
 */
export function readAnswer(state: string, grant: string | undefined, statement: string | undefined, key: string): Answer;
export type Failure = import('./slyng-bot-core-types.js').Failure;
export interface Identity {
  did: string,
  grant: string,
  site: string,
  key: string,
}
export interface Place {
  serverId?: string,
  action?: string,
  edits?: string,
}
export interface Question {
  request: string,
  key: string,
  expiresAt: number,
}
export interface Grant {
  id: string,
  did: string,
  site: string,
  key: string,
  abilities: Array<string>,
  servers?: Array<string>,
  expiresAt?: string,
}
export type Answer = AnswerGrant | AnswerPerson;
export interface AnswerGrant {
  tag: 'grant',
  val: Grant,
}
export interface AnswerPerson {
  tag: 'person',
  val: string,
}
