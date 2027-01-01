// Made from packages/rust/slyng-bot-core by codegen/build.mjs.
/** @module Interface slyng:bot-core/statements@0.1.0 **/
export function keysAreStale(age: number | undefined, hasKey: boolean): boolean;
/**
 * @throws {Problem} The error of the result.
 */
export function readLaunch(statement: string, expected: ExpectedLaunch, now: number): string;
/**
 * @throws {Problem} The error of the result.
 */
export function verifyLaunch(statement: string, known: boolean): void;
export function launchKeys(didDocument: string): Array<string>;
/**
 * @throws {Problem} The error of the result.
 */
export function readToken(token: string, kind: TokenKind, expected: ExpectedToken, now: number): string;
/**
 * @throws {Problem} The error of the result.
 */
export function verifyToken(token: string, kind: TokenKind, expected: ExpectedToken, x: string | undefined): string;
export function tokenKeys(jwks: string): Array<TokenKey>;
export interface Problem {
  code: string,
  message: string,
}
export interface ExpectedLaunch {
  site: string,
  audience: string,
  bot: string,
  nonce: string,
}
export interface ExpectedToken {
  site: string,
  clientId: string,
  nonce: string,
}
/**
 * # Variants
 * 
 * ## `"id"`
 * 
 * ## `"logout"`
 */
export type TokenKind = "id" | "logout";
export interface TokenKey {
  kid: string,
  x: string,
}
