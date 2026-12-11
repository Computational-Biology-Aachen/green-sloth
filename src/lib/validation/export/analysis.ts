/**
 * A model's validations as an mxl-schemas analysis document
 * (`v1/analysis.schema.json`, vendored as `../analysis.schema.json`).
 *
 * `validation.ts` files write expressions as strings; the document stores
 * them as node trees (mxl-schemas ADR 0014), so a consumer only evaluates
 * trees and never parses. Every string in an expression position is compiled
 * here with the reference parser.
 */
import {
  OdeModelBuilder,
  SteadyStateModelBuilder,
  type ModelBuilderBase,
} from "@computational-biology-aachen/mxlweb-core";
import type { JsonNode } from "@computational-biology-aachen/mxlweb-core/mathml";
import { parse } from "@computational-biology-aachen/mxlweb-core/analysis";
import type {
  ModelEdit,
  Plot,
  PointSetup,
  Scenario,
  ScenarioValue,
  Validation,
} from "@computational-biology-aachen/mxlweb-core/analysis";

export const ANALYSIS_SCHEMA_URL =
  "https://raw.githubusercontent.com/Computational-Biology-Aachen/mxl-schemas/main/v0/analysis.schema.json";

export type ModelKind = "kinetic" | "ode" | "steady-state";

export function modelKind(model: ModelBuilderBase): ModelKind {
  if (model instanceof SteadyStateModelBuilder) return "steady-state";
  if (model instanceof OdeModelBuilder) return "ode";
  return "kinetic";
}

const tree = (src: string): JsonNode => parse(src).toJson();
const trees = (srcs: string[]): JsonNode[] => srcs.map(tree);

function mapValues<T, U>(
  o: Record<string, T> | undefined,
  f: (v: T) => U,
): Record<string, U> | undefined {
  return o === undefined
    ? undefined
    : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));
}

const scenarioValues = (o: Record<string, ScenarioValue> | undefined) =>
  mapValues(o, (v) => (typeof v === "number" ? v : tree(v)));

function edits(es: ModelEdit[] | undefined) {
  return es?.map((e) =>
    "to" in e && typeof e.to === "string" ? { ...e, to: tree(e.to) } : e,
  );
}

function pointSetup<T extends PointSetup>(p: T) {
  return {
    ...p,
    set: scenarioValues(p.set),
    initial: scenarioValues(p.initial),
    edits: edits(p.edits),
  };
}

function scenario(s: Scenario) {
  return {
    ...s,
    parameters: scenarioValues(s.parameters),
    initial: scenarioValues(s.initial),
    edits: edits(s.edits),
    stages: s.stages?.map((st) => ({ ...st, edits: edits(st.edits) })),
  };
}

/** Only the listed keys of `o`: presentation fields stay out of the document. */
function pick<T extends object, K extends keyof T>(
  o: T,
  keys: K[],
): Pick<T, K> {
  return Object.fromEntries(
    keys.filter((k) => k in o).map((k) => [k, o[k]]),
  ) as Pick<T, K>;
}

/**
 * A plot as the schema has it. Styling (colours, markers, ticks, annotations, …)
 * reproduces a publication's look on the website only, so it is dropped.
 */
function plot(p: Plot) {
  switch (p.type) {
    case "line":
      return {
        ...pick(p, [
          "type",
          "title",
          "xLabel",
          "yLabel",
          "yRightLabel",
          "xLim",
          "yLim",
          "yRightLim",
          "logX",
        ]),
        x: tree(p.x),
        y: p.y.map((s) => ({
          ...pick(s, ["label", "style"]),
          // A further twin axis counts as the right one.
          ...(s.axis === undefined
            ? {}
            : { axis: s.axis === "left" ? "left" : "right" }),
          of: tree(s.of),
          x: s.x === undefined ? undefined : tree(s.x),
          err: s.err === undefined ? undefined : tree(s.err),
        })),
        phases: p.phases?.map((ph) => pick(ph, ["from", "to"])),
      };
    case "scatter":
      return {
        ...pick(p, ["type", "title", "xLabel", "yLabel", "lim", "identity"]),
        series: p.series.map((s) => ({
          ...pick(s, ["label"]),
          x: tree(s.x),
          y: tree(s.y),
        })),
      };
    case "stackedBar":
      return {
        ...pick(p, ["type", "title", "categories", "yLabel", "yLim"]),
        stacks: p.stacks.map((s) => ({ label: s.label, of: trees(s.of) })),
      };
    case "heatmap":
      return {
        ...pick(p, ["type", "title", "rows", "columns"]),
        z: p.z.map(trees),
      };
  }
}

/** One validation with every expression string replaced by its node tree. */
export function treeify({ columns: _layout, ...v }: Validation): object {
  return {
    ...v,
    scenarios: mapValues(v.scenarios, scenario),
    scans: mapValues(v.scans, (s) => ({ ...s, edits: edits(s.edits) })),
    mca: mapValues(v.mca, pointSetup),
    stability: mapValues(v.stability, pointSetup),
    ops: v.ops?.map((op) =>
      op.op === "column" && typeof op.expr === "string"
        ? { ...op, expr: tree(op.expr) }
        : op,
    ),
    deriveEach: mapValues(v.deriveEach, tree),
    collect: mapValues(v.collect, (c) => ({
      ...c,
      columns: mapValues(c.columns, trees),
    })),
    derive: mapValues(v.derive, tree),
    plots: v.plots.map(plot),
    golden: mapValues(v.golden, (g) => ({ ...g, x: tree(g.x), y: tree(g.y) })),
  };
}

/**
 * Replaces every protocol step's expression duration (`ExpressionStep`)
 * below `node` by its tree; whether there was one (spec_version 0.2).
 */
function treeifyDurations(node: unknown): boolean {
  if (Array.isArray(node)) {
    return node.map(treeifyDurations).some(Boolean);
  }
  if (node === null || typeof node !== "object") return false;
  const o = node as Record<string, unknown>;
  let found = false;
  if (Array.isArray(o.steps)) {
    for (const step of o.steps as Record<string, unknown>[]) {
      if (typeof step.duration === "string") {
        step.duration = tree(step.duration);
        found = true;
      }
    }
  }
  for (const v of Object.values(o)) found = treeifyDurations(v) || found;
  return found;
}

export function toAnalysisDocument(
  modelId: string,
  kind: ModelKind,
  validations: Validation[],
): object {
  // Through JSON, as a file would hold them: drops `undefined` fields.
  const analyses = JSON.parse(
    JSON.stringify(validations.map(treeify)),
  ) as unknown;
  return {
    $schema: ANALYSIS_SCHEMA_URL,
    // 0.2 only where it's needed: expression step durations
    spec_version: treeifyDurations(analyses) ? "0.2" : "0.1",
    kind: "analysis",
    model: { model_id: modelId, kind },
    analyses,
  };
}
