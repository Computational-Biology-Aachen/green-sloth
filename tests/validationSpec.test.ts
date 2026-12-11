import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  expandScans,
  OPS,
  parse,
  refs,
  type Validation,
} from "@computational-biology-aachen/mxlweb-core/analysis";
import { derivedKeys } from "../src/lib/utils";

const MODELS = fileURLToPath(new URL("../src/lib/models", import.meta.url));
const slugs = readdirSync(MODELS).filter((slug) =>
  existsSync(`${MODELS}/${slug}/validation.ts`),
);

type Builder = {
  parameters: Map<string, unknown>;
  variables: Map<string, unknown>;
  reactions: Map<string, unknown>;
  data: Map<string, unknown>;
  sortDependencies(): string[];
  sortReadoutDependencies(): string[];
};

describe.runIf(slugs.length > 0).each(slugs)("%s validation.ts", (slug) => {
  it("only refers to ids its model defines", async () => {
    const { initModel } = (await import(`${MODELS}/${slug}/model.ts`)) as {
      initModel(): Builder;
    };
    const { validations } = (await import(
      `${MODELS}/${slug}/validation.ts`
    )) as { validations: Validation[] };
    const model = initModel();
    const columns = new Set([
      "time",
      ...model.variables.keys(),
      ...derivedKeys(model),
    ]);
    const missing: string[] = [];

    for (const v of validations.map(expandScans)) {
      const at = `${v.id}`;
      const ids = Object.keys(v.scenarios);
      const opNames = new Set(
        (v.ops ?? [])
          .filter((o) => !o.into && o.op !== "column")
          .map((o) => o.as),
      );
      const addedColumns = (v.ops ?? []).filter(
        (o) => o.into || o.op === "column",
      );
      const eachNames = new Set([
        ...Object.keys(v.deriveEach ?? {}),
        ...addedColumns.map((o) => o.as),
      ]);
      const derived = new Set(Object.keys(v.derive ?? {}));

      const dataRef = (path: string[]) =>
        path[0] === "data" && path[1] in (v.data ?? {});
      const pointColumns = (name: string): string[] | undefined =>
        v.mca?.[name]?.outputs ??
        (v.stability?.[name] ? ["real", "imag"] : undefined);
      const tableRef = (path: string[]) =>
        (path[0] in (v.collect ?? {}) &&
          (path[1] === "x" || path[1] in v.collect![path[0]].columns)) ||
        (pointColumns(path[0]) !== undefined &&
          (path[1] === "x" || pointColumns(path[0])!.includes(path[1])));
      const scenarioRef = (path: string[]) =>
        path[0] === "param" ||
        path[0] === "init" ||
        dataRef(path) ||
        (path[0] === "ddt" && v.returnRhs === true) ||
        opNames.has(path[0]) ||
        (path.length === 1 && (columns.has(path[0]) || eachNames.has(path[0])));
      const globalRef = (path: string[]) =>
        (path.length === 1 && derived.has(path[0])) ||
        dataRef(path) ||
        tableRef(path) ||
        path[0] === "param" ||
        path[0] === "init" ||
        (ids.includes(path[0]) && scenarioRef(path.slice(1)));

      const check = (
        where: string,
        src: string,
        ok: (path: string[]) => boolean,
      ) => {
        for (const path of refs(parse(src))) {
          if (!ok(path)) missing.push(`${at} ${where}: ${path.join(".")}`);
        }
      };

      for (const [id, s] of Object.entries(v.scenarios)) {
        for (const key of Object.keys(s.parameters ?? {})) {
          if (!model.parameters.has(key)) {
            missing.push(`${at} ${id} parameter: ${key}`);
          }
        }
        for (const key of Object.keys(s.initial ?? {})) {
          if (!model.variables.has(key)) {
            missing.push(`${at} ${id} initial: ${key}`);
          }
        }
        for (const e of s.edits ?? []) {
          if ("removeReaction" in e && !model.reactions.has(e.removeReaction)) {
            missing.push(`${at} ${id} edit: ${e.removeReaction}`);
          }
          if ("setData" in e) {
            if (!model.data.has(e.setData)) {
              missing.push(`${at} ${id} edit: ${e.setData}`);
            }
            check(`${id} edit.${e.setData}`, e.to, dataRef);
          }
        }
      }
      for (const op of v.ops ?? []) {
        if (op.op === "column") {
          check(`ops.${op.as}`, op.expr as string, scenarioRef);
        } else if (!(op.op in OPS)) {
          missing.push(`${at} op: ${op.op}`);
        }
      }
      for (const [name, table] of Object.entries(v.collect ?? {})) {
        for (const [col, exprs] of Object.entries(table.columns)) {
          if (exprs.length !== table.x.length) {
            missing.push(`${at} collect.${name}.${col}: length`);
          }
          exprs.forEach((src) =>
            check(`collect.${name}.${col}`, src, globalRef),
          );
        }
      }
      for (const [name, src] of Object.entries(v.deriveEach ?? {})) {
        check(`deriveEach.${name}`, src, scenarioRef);
      }
      for (const [name, src] of Object.entries(v.derive ?? {})) {
        check(`derive.${name}`, src, globalRef);
      }
      for (const plot of v.plots) {
        if (plot.type === "line") {
          check("plot.x", plot.x, globalRef);
          for (const line of plot.y) {
            check("plot.y", line.of, globalRef);
            if (line.x) check("plot.y.x", line.x, globalRef);
            if (line.err) check("plot.y.err", line.err, globalRef);
          }
        } else if (plot.type === "scatter") {
          for (const point of plot.series) {
            check("plot.x", point.x, globalRef);
            check("plot.y", point.y, globalRef);
          }
        } else if (plot.type === "stackedBar") {
          plot.stacks.forEach((stack) =>
            stack.of.forEach((src) => check("plot.stack", src, globalRef)),
          );
        } else {
          plot.z.flat().forEach((src) => check("plot.z", src, globalRef));
        }
      }
      for (const [name, g] of Object.entries(v.golden ?? {})) {
        check(`golden.${name}.x`, g.x, globalRef);
        check(`golden.${name}.y`, g.y, globalRef);
      }
    }
    expect(missing).toEqual([]);
  });

  it("has a golden for every declared series", async () => {
    const { validations } = (await import(
      `${MODELS}/${slug}/validation.ts`
    )) as { validations: Validation[] };
    const golden = JSON.parse(
      readFileSync(`${MODELS}/${slug}/validation.golden.json`, "utf8"),
    ) as Record<string, Record<string, unknown>>;
    for (const v of validations) {
      expect(Object.keys(golden[v.id] ?? {}).sort()).toEqual(
        Object.keys(v.golden ?? {}).sort(),
      );
    }
  });
});
