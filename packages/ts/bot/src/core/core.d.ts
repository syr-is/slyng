// Made from packages/rust/slyng-bot-core by codegen/build.mjs.
// world root:component/root
import type * as SlyngBotCoreTypesExports from './interfaces/slyng-bot-core-types.js'; // slyng:bot-core/types@0.1.0
import type * as SlyngBotCoreCallsExports from './interfaces/slyng-bot-core-calls.js'; // slyng:bot-core/calls@0.1.0
import type * as SlyngBotCoreLiveExports from './interfaces/slyng-bot-core-live.js'; // slyng:bot-core/live@0.1.0
import type * as SlyngBotCoreSigningExports from './interfaces/slyng-bot-core-signing.js'; // slyng:bot-core/signing@0.1.0
import type * as SlyngBotCoreStatementsExports from './interfaces/slyng-bot-core-statements.js'; // slyng:bot-core/statements@0.1.0
export interface ImportObject {
}
export interface Root {
  "slyng:bot-core/types@0.1.0": typeof SlyngBotCoreTypesExports,
  types: typeof SlyngBotCoreTypesExports,
  "slyng:bot-core/calls@0.1.0": typeof SlyngBotCoreCallsExports,
  calls: typeof SlyngBotCoreCallsExports,
  "slyng:bot-core/live@0.1.0": typeof SlyngBotCoreLiveExports,
  live: typeof SlyngBotCoreLiveExports,
  "slyng:bot-core/signing@0.1.0": typeof SlyngBotCoreSigningExports,
  signing: typeof SlyngBotCoreSigningExports,
  "slyng:bot-core/statements@0.1.0": typeof SlyngBotCoreStatementsExports,
  statements: typeof SlyngBotCoreStatementsExports,
  /** Permanently stop this instance and dispose guest-owned host resources. */
  readonly _util: { stop(): void; whenIdle(): Promise<void>; };
}

/**
* Options accepted by `instantiate`.
*/
export interface InstantiateOptions {
  /**
  * Whether this instance logs debugging information with `console.debug`.
  * Bindings contain the statements that log only when they were generated
  * with the `debug` runtime profile.
  * Defaults to whether the JCO_DEBUG environment variable is set when
  * instantiation begins. Later changes to the options or to the
  * environment do not affect the instance.
  */
  debug?: boolean;
  /**
  * Called with each trap of this instance as it happens, in whichever
  * task: including one a guest left running, which no call of the host's
  * would otherwise fail for. Not called for stopping the instance, which
  * it may do itself.
  */
  onTrap?: (error: WebAssembly.RuntimeError) => void;
  /** Runtime overrides for this instance. */
  shim?: {
    /** Platform globals used instead of those on `globalThis`. */
    globals?: {
      /**
      * The WebAssembly implementation used by this instance,
      * including by the default `instantiateCore`. Defaults to
      * `globalThis.WebAssembly`.
      */
      WebAssembly?: typeof WebAssembly;
    };
  };
}


/**
* Instantiates this component with the provided imports and
* returns a map of all the exports of the component.
*
* This function is intended to be similar to the
* `WebAssembly.Instantiate` constructor. The second `imports`
* argument is the "import object" for wasm, except here it
* uses component-model-layer types instead of core wasm
* integers/numbers/etc.
*
* The first argument to this function, `getCoreModule`, is
* used to compile core wasm modules within the component.
* Components are composed of core wasm modules and this callback
* will be invoked per core wasm module. The caller of this
* function is responsible for reading the core wasm module
* identified by `path` and returning its compiled
* `WebAssembly.Module` object. This would use the
* `WebAssembly.Module` constructor on the web, for example.
*
* The optional `options` argument configures instantiation; see
* `InstantiateOptions`.
*/
export function instantiate(
getCoreModule: (path: string) => WebAssembly.Module,
imports: ImportObject,
instantiateCore?: (module: WebAssembly.Module, imports: Record<string, any>) => WebAssembly.Instance,
options?: InstantiateOptions
): Root;

