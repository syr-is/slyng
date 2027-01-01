// Made from packages/rust/slyng-bot-core by codegen/build.mjs.
/** @module Interface slyng:bot-core/calls@0.1.0 **/
export function afterFailure(call: string, refusal: Refusal, token: string, attempt: number, mayDropSignature: boolean): Next;
export function describe(refusal: Refusal, token: string): Failure;
/**
 * @throws {Failure} The error of the result.
 */
export function checkAddress(scheme: string, host: string, port: string, allowInsecure: boolean): Address;
/**
 * @throws {Failure} The error of the result.
 */
export function checkToken(token: string): string;
export function checkBuilt(what: string, data: string): string | undefined;
export function sourceHash(): string;
export type Failure = import('./slyng-bot-core-types.js').Failure;
export type Refusal = import('./slyng-bot-core-types.js').Refusal;
export type Next = NextWait | NextUnsigned | NextGiveUp;
export interface NextWait {
  tag: 'wait',
  val: number,
}
export interface NextUnsigned {
  tag: 'unsigned',
}
export interface NextGiveUp {
  tag: 'give-up',
  val: Failure,
}
export interface Address {
  address: string,
  secure: boolean,
}
