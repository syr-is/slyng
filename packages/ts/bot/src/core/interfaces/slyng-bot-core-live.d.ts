// Made from packages/rust/slyng-bot-core by codegen/build.mjs.
/** @module Interface slyng:bot-core/live@0.1.0 **/
export type Failure = import('./slyng-bot-core-types.js').Failure;
export type Refusal = import('./slyng-bot-core-types.js').Refusal;
export interface Timing {
  silence: number,
  backoff: number,
  maxBackoff: number,
}
export interface Resume {
  sessionId: string,
  lastSequence: number,
}
export interface Goodbye {
  reason: string,
  reconnect: boolean,
}
export interface TurnedDown {
  refusal: Refusal,
  token: string,
}
export type Ending = EndingClosed | EndingSilent | EndingTold | EndingRefused;
export interface EndingClosed {
  tag: 'closed',
}
export interface EndingSilent {
  tag: 'silent',
}
export interface EndingTold {
  tag: 'told',
  val: Goodbye,
}
export interface EndingRefused {
  tag: 'refused',
  val: TurnedDown,
}
export interface Wait {
  attempt: number,
  delay: number,
}
export type Then = ThenAgain | ThenGiveUp;
export interface ThenAgain {
  tag: 'again',
  val: Wait,
}
export interface ThenGiveUp {
  tag: 'give-up',
  val: Failure,
}

export class Session implements Disposable {
  constructor(timing: Timing)
  hello(now: number): Resume | undefined;
  beat(now: number): boolean;
  ready(id: string, sequence: number, now: number): boolean;
  resumed(now: number): void;
  received(sequence: number, now: number): boolean;
  ended(ending: Ending, random: number): Then;
  [Symbol.dispose](): void;
}
