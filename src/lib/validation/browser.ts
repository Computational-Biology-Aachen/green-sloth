/**
 * The validation engine's executor pool: mxlweb-core's analysis pool on WASM
 * workers, owned by one run. Cancelling terminates the workers, which is the
 * only way to stop a solve.
 */
import {
  createAnalysisPool,
  type AnalysisPool,
} from "@computational-biology-aachen/mxlweb-core/analysis";
import { createWasmPool } from "../stores/backends";

export type ValidationPool = AnalysisPool;

export function createValidationPool(): ValidationPool {
  const concurrency = Math.min(navigator.hardwareConcurrency ?? 2, 4);
  return createAnalysisPool(createWasmPool(concurrency));
}
