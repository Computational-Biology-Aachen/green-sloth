import {
  compileModelNode,
  loadRadauNode,
} from "@computational-biology-aachen/mxlweb-core/backends/wasm/node";
import { runTree } from "@computational-biology-aachen/mxlweb-core/backends/wasm/opTree";
import {
  wasmExecutor,
  type Executor,
} from "@computational-biology-aachen/mxlweb-core/analysis";

/** The C op-tree executor on the real WASM backend, headless. */
export async function nodeExecutor(): Promise<Executor> {
  const mod = await loadRadauNode();
  return wasmExecutor((req) =>
    runTree(mod, req, (wat) => compileModelNode(wat, mod)),
  );
}
