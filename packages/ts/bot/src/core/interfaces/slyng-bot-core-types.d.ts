// Made from packages/rust/slyng-bot-core by codegen/build.mjs.
/** @module Interface slyng:bot-core/types@0.1.0 **/
export interface Failure {
  code: string,
  message: string,
  grantCode?: string,
  reason?: string,
  missing?: string,
}
export interface Refusal {
  status: number,
  details: string,
  retryAfterMs?: string,
  slyngError?: string,
  slyngErrorReason?: string,
  missingPermission?: string,
  errorCode?: string,
}
