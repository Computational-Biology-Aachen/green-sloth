/**
 * Compiles a model's validations to a Jupyter notebook on MxlPy, pandas, numpy
 * and matplotlib. Generated on demand; misc/mxl-e2e executes the result and holds
 * it to the same goldens as the TS engine.
 */
import {
  type KineticModelBuilder,
  SteadyStateModelBuilder,
} from "@computational-biology-aachen/mxlweb-core";
import {
  isRef,
  parse,
  refs,
  toPython,
} from "@computational-biology-aachen/mxlweb-core/analysis";
import { scanX } from "@computational-biology-aachen/mxlweb-core/analysis";
import { OPS } from "@computational-biology-aachen/mxlweb-core/analysis";
import type {
  Annotation,
  LinePlot,
  LineSeries,
  Mca,
  ModelEdit,
  PointSetup,
  Plot,
  ProtocolStep,
  ProtocolSimulation,
  Rule,
  Scan,
  Scenario,
  ScenarioValue,
  Simulation,
  Validation,
} from "@computational-biology-aachen/mxlweb-core/analysis";

const str = JSON.stringify;

/** JSON is Python, apart from `null` and non-finite numbers, which specs lack. */
const literal = (v: unknown) => (v === null ? "None" : JSON.stringify(v));

const closeTo = (a: number[], b: (i: number) => number) => {
  const scale = Math.max(...a.map(Math.abs));
  return a.every((v, i) => Math.abs(v - b(i)) <= 1e-12 * scale);
};

/** An array as numpy would generate it, or else as a list. */
function pyArray(xs: number[]): string {
  const n = xs.length;
  const [from, to] = [xs[0], xs[n - 1]];
  if (n >= 3 && from !== to) {
    const linear = (i: number) => from + (i * (to - from)) / (n - 1);
    if (closeTo(xs, linear)) return `np.linspace(${from}, ${to}, ${n})`;
    if (from > 0 && to > 0) {
      const geometric = (i: number) => from * (to / from) ** (i / (n - 1));
      if (closeTo(xs, geometric)) return `np.geomspace(${from}, ${to}, ${n})`;
    }
  }
  return `np.array(${literal(xs)})`;
}

function values(o: Record<string, ScenarioValue>): string {
  const body = Object.entries(o).map(([k, v]) => {
    if (typeof v === "number") return `${str(k)}: ${v}`;
    const expr = toPython(parse(v), ([scope, name]) =>
      scope === "param"
        ? `base.get_parameter_values()[${str(name)}]`
        : `base.get_initial_conditions()[${str(name)}]`,
    );
    return `${str(k)}: ${expr}`;
  });
  return `{${body.join(", ")}}`;
}

/** An expression over model ids, as a `lambda`, `args` pair for MxlPy. */
function rule(src: string): string {
  const expr = parse(src);
  const args = [...new Set(refs(expr).map((p) => p.join(".")))];
  const body = toPython(expr, (p) => p.join("."));
  return `lambda ${args.join(", ")}: ${body}, ${literal(args)}`;
}

/** The edit kinds of the notebook's `apply_edits`, with the code applying each. */
const EDIT_KINDS = {
  remove_reaction: ["m.remove_reaction(name)"],
  add_parameter: ["m.add_parameter(name, *args)"],
  clamp_variable: ["m.remove_variable(name)", "m.add_parameter(name, *args)"],
  set_data: ["m.update_data(name, *args)"],
  parameter_to_derived: [
    "m.remove_parameter(name)",
    "m.add_derived(name, fn=args[0], args=args[1])",
  ],
  update_derived: ["m.update_derived(name, fn=args[0], args=args[1])"],
} as const;
type EditKind = keyof typeof EDIT_KINDS;

function editKind(e: ModelEdit): EditKind {
  if ("removeReaction" in e) return "remove_reaction";
  if ("addParameter" in e) return "add_parameter";
  if ("clampVariable" in e) return "clamp_variable";
  if ("setData" in e) return "set_data";
  if ("parameterToAssignment" in e) return "parameter_to_derived";
  return "update_derived";
}

/** An edit as the tagged tuple `apply_edits` takes. */
function editSpec(e: ModelEdit): string {
  const kind = str(editKind(e));
  if ("removeReaction" in e) return `(${kind}, ${str(e.removeReaction)})`;
  if ("addParameter" in e) {
    return `(${kind}, ${str(e.addParameter)}, ${e.value})`;
  }
  if ("clampVariable" in e)
    return `(${kind}, ${str(e.clampVariable)}, ${e.to})`;
  if ("setData" in e) {
    const values = toPython(parse(e.to), ([, name]) => `data[${str(name)}]`);
    return `(${kind}, ${str(e.setData)}, pd.Series(${values}, dtype=float))`;
  }
  if ("parameterToAssignment" in e) {
    return `(${kind}, ${str(e.parameterToAssignment)}, ${rule(e.to)})`;
  }
  return `(${kind}, ${str(e.setAssignment)}, ${rule(e.to)})`;
}

const editList = (es: ModelEdit[]) => `[${es.map(editSpec).join(", ")}]`;

/** A fresh model with `edits` applied. */
const modelWith = (edits: ModelEdit[] | undefined) =>
  edits?.length
    ? `apply_edits(get_model(), ${editList(edits)})`
    : "get_model()";

const stepRows = (steps: ProtocolStep[]) =>
  `[${steps.map((s) => `(${s.duration}, ${literal(s.set)})`).join(", ")}]`;

/** A protocol's steps; the notebook export needs numeric durations. */
function numericSteps(sim: ProtocolSimulation): ProtocolStep[] {
  return sim.steps.map((step) => {
    if (typeof step.duration !== "number") {
      throw new Error(
        `The MxlPy notebook export needs numeric step durations, not "${step.duration}"`,
      );
    }
    return step as ProtocolStep;
  });
}

/**
 * The `simulate_protocol` calls of a protocol, as `(steps, points)` pairs. A
 * protocol table holds one value per step, so steps setting other parameters,
 * or sampled differently, start a new call.
 */
function protocolRuns(sim: ProtocolSimulation): string {
  const perStep = sim.pointsPerStep ?? 10;
  const signature = (s: ProtocolStep) =>
    `${s.points ?? perStep}|${Object.keys(s.set).join()}`;
  const runs: ProtocolStep[][] = [];
  const steps = numericSteps(sim);
  steps.forEach((step, i) => {
    if (i > 0 && signature(step) === signature(steps[i - 1])) {
      runs[runs.length - 1].push(step);
    } else {
      runs.push([step]);
    }
  });
  const pairs = runs.map(
    (steps) => `(${stepRows(steps)}, ${steps[0].points ?? perStep})`,
  );
  return `[${pairs.join(", ")}]`;
}

/** The kinds of the notebook's `simulate`, with the code running each. */
const SIM_KINDS = {
  steady_state: ["s.simulate_to_steady_state()"],
  time_course: ["s.simulate_time_course(args[0])"],
  protocol_time_course: [
    "s.simulate_protocol_time_course(make_protocol(args[0]), args[1])",
  ],
  protocol: [
    "for steps, points in args[0]:",
    "    s.simulate_protocol(make_protocol(steps), time_points_per_step=points)",
  ],
} as const;
type SimKind = keyof typeof SIM_KINDS;

function simKind(sim: Simulation): SimKind {
  if (sim.kind === "steadyState") return "steady_state";
  if (sim.kind === "timeCourse") return "time_course";
  return sim.tEval ? "protocol_time_course" : "protocol";
}

/** A simulation as the tuple `simulate` takes. */
function simSpec(sim: Simulation): string {
  const kind = str(simKind(sim));
  if (sim.kind === "steadyState") return `(${kind},)`;
  if (sim.kind === "timeCourse") return `(${kind}, ${pyArray(sim.tEval)})`;
  if (sim.tEval) {
    return `(${kind}, ${stepRows(numericSteps(sim))}, ${pyArray(sim.tEval)})`;
  }
  return `(${kind}, ${protocolRuns(sim)})`;
}

/**
 * The times to keep of a run's output, if any: MxlPy also returns the start and
 * each step's end.
 */
function keptTimes(sim: Simulation): number[] | undefined {
  const times =
    sim.kind === "timeCourse" || sim.kind === "protocol"
      ? sim.tEval
      : undefined;
  return times && !(sim.kind === "timeCourse" && times[0] === 0)
    ? times
    : undefined;
}

function integrator(
  tolerances: { rtol?: number; atol?: number },
  v: Validation,
): string {
  const rtol = v.exportTolerances?.rtol ?? tolerances.rtol ?? v.rtol ?? 1e-8;
  const atol = v.exportTolerances?.atol ?? tolerances.atol ?? v.atol ?? 1e-8;
  return `partial(Scipy, method=${str(v.exportMethod ?? "Radau")}, rtol=${rtol}, atol=${atol})`;
}

/** A run's simulation and the output times to keep, as spec entries. */
function runEntries(sim: Simulation): string[] {
  const times = keptTimes(sim);
  return [
    `"simulate": ${simSpec(sim)}`,
    ...(times ? [`"times": ${pyArray(times)}`] : []),
  ];
}

/** A scenario's spec, as the `"key": value` entries of its `SCENARIOS` row. */
function scenarioEntries(
  id: string,
  scenario: Scenario,
  v: Validation,
  withProtocols: boolean,
): string[] {
  if (scenario.allowFailure) {
    throw new Error(`${id}: only a scan can allow failures in an export`);
  }
  const entries: string[] = [];
  if (scenario.edits?.length) {
    entries.push(`"edits": ${editList(scenario.edits)}`);
  }
  if (scenario.parameters) {
    entries.push(`"parameters": ${values(scenario.parameters)}`);
  }
  if (scenario.initial) entries.push(`"initial": ${values(scenario.initial)}`);
  if (scenario.rtol !== undefined || scenario.atol !== undefined) {
    entries.push(`"integrator": ${integrator(scenario, v)}`);
  }
  if (v.returnRhs) entries.push(`"rhs": True`);
  if (scenario.stages) {
    const stages = scenario.stages.map((stage) => {
      const parts = runEntries(stage.simulate);
      if (stage.edits?.length)
        parts.unshift(`"edits": ${editList(stage.edits)}`);
      return `{${parts.join(", ")}}`;
    });
    entries.push(`"stages": [${stages.join(", ")}]`);
  } else {
    const sim = scenario.simulate ?? v.simulate;
    if (!sim) throw new Error(`${id}: no simulation`);
    if (scenario.pre?.length) {
      const pre = scenario.pre.map(
        ({ set, ...sim }) => `(${simSpec(sim)}, ${literal(set ?? {})})`,
      );
      entries.push(`"pre": [${pre.join(", ")}]`);
    }
    entries.push(...runEntries(sim));
    if (withProtocols && sim.kind === "protocol") {
      entries.push(`"protocol": ${stepRows(numericSteps(sim))}`);
    }
  }
  return entries;
}

/**
 * The `SCENARIOS` table. A long spec value that several scenarios share, such
 * as a protocol, is written once as a constant before it.
 */
function scenarioTable(rows: Array<[string, string[]]>): string[] {
  const split = (entry: string) => {
    const at = entry.indexOf(": ");
    return [entry.slice(0, at), entry.slice(at + 2)] as const;
  };
  const counts = new Map<string, number>();
  for (const [, entries] of rows) {
    for (const entry of new Set(entries)) {
      counts.set(entry, (counts.get(entry) ?? 0) + 1);
    }
  }
  const constants = new Map<string, string>();
  const perKey = new Map<string, number>();
  const lines: string[] = [];
  for (const [entry, n] of counts) {
    const [key, value] = split(entry);
    if (n < 2 || value.length < 60) continue;
    const i = (perKey.get(key) ?? 0) + 1;
    perKey.set(key, i);
    const name = `${JSON.parse(key).toUpperCase()}_${i}`;
    constants.set(entry, `${key}: ${name}`);
    lines.push(`${name} = ${value}`);
  }
  return [
    ...lines,
    "SCENARIOS = {",
    ...rows.map(
      ([id, entries]) =>
        `    ${str(id)}: {${entries.map((e) => constants.get(e) ?? e).join(", ")}},`,
    ),
    "}",
  ];
}

/** What a notebook's validations need from the shared runner cell. */
interface RunnerNeeds {
  edits: Set<EditKind>;
  sims: Set<SimKind>;
  scenarios: boolean;
  pre: boolean;
  stages: boolean;
  rhs: boolean;
}

function runnerNeeds(validations: Validation[]): RunnerNeeds {
  const needs: RunnerNeeds = {
    edits: new Set(),
    sims: new Set(),
    scenarios: false,
    pre: false,
    stages: false,
    rhs: false,
  };
  const addEdits = (es: ModelEdit[] | undefined) =>
    es?.forEach((e) => needs.edits.add(editKind(e)));
  for (const v of validations) {
    for (const s of Object.values(v.scenarios ?? {})) {
      needs.scenarios = true;
      needs.rhs ||= Boolean(v.returnRhs);
      addEdits(s.edits);
      for (const stage of s.stages ?? []) {
        needs.stages = true;
        addEdits(stage.edits);
        needs.sims.add(simKind(stage.simulate));
      }
      for (const pre of s.pre ?? []) {
        needs.pre = true;
        needs.sims.add(simKind(pre));
      }
      const sim = s.simulate ?? v.simulate;
      if (!s.stages && sim) needs.sims.add(simKind(sim));
    }
    Object.values(v.scans ?? {}).forEach((scan) => addEdits(scan.edits));
    Object.values(v.mca ?? {}).forEach((m) => addEdits(m.edits));
    Object.values(v.stability ?? {}).forEach((p) => addEdits(p.edits));
  }
  return needs;
}

/** An if/elif chain over `kind`, one branch per used kind. */
function dispatch(
  kinds: Iterable<string>,
  code: Record<string, readonly string[]>,
): string[] {
  return [...kinds].flatMap((kind, i) => [
    `    ${i === 0 ? "if" : "elif"} kind == ${str(kind)}:`,
    ...code[kind].map((l) => `        ${l}`),
  ]);
}

/**
 * The helpers every validation's scenarios run through, written once: model
 * edits, simulations and the scenario runner, with only the parts in use.
 */
function runnerCell(needs: RunnerNeeds): string[] {
  const lines: string[] = [];
  if (needs.edits.size > 0) {
    lines.push(
      "def apply_edits(m, edits):",
      '    """Apply structural edits, each a `(kind, name, *args)` tuple, to `m`."""',
      "    for kind, name, *args in edits:",
      ...dispatch(needs.edits, EDIT_KINDS).map((l) => `    ${l}`),
      "    return m",
    );
  }
  if (!needs.scenarios) return lines;
  if (lines.length > 0) lines.push("", "");
  const combined = needs.rhs
    ? [
        "    df = r.get_combined()",
        "    if rhs:",
        '        df = pd.concat([df, r.get_right_hand_side().add_prefix("ddt.")], axis=1)',
      ]
    : ["    df = r.get_combined()"];
  lines.push(
    "def simulate(m, sim, integrator):",
    '    """Run `sim`, a `(kind, *args)` tuple, on model `m`."""',
    "    s = Simulator(m, integrator=integrator)",
    "    kind, *args = sim",
    ...dispatch(needs.sims, SIM_KINDS),
    "    return s.get_result().unwrap_or_err()",
    "",
    "",
    `def to_frame(r, times=None${needs.rhs ? ", rhs=False" : ""}):`,
    '    """A result as one table: time, variables and derived values."""',
    ...combined,
    "    if times is not None:",
    '        df = df.reindex(times, method="nearest")',
    '    return df.rename_axis("time").reset_index()',
    "",
    "",
    "def run_scenario(spec, integrator):",
    '    """Run one entry of a `SCENARIOS` table on a fresh model."""',
    `    m = ${needs.edits.size > 0 ? 'apply_edits(get_model(), spec.get("edits", []))' : "get_model()"}`,
    '    m.update_parameters(spec.get("parameters", {}))',
    '    m.update_variables(spec.get("initial", {}))',
    '    integrator = spec.get("integrator", integrator)',
  );
  const rhs = needs.rhs ? ', spec.get("rhs", False)' : "";
  if (needs.pre) {
    lines.push(
      '    for sim, values in spec.get("pre", []):',
      "        pre = copy.deepcopy(m)",
      "        pre.update_parameters(values)",
      "        m.update_variables(simulate(pre, sim, integrator).get_new_y0())",
    );
  }
  if (needs.stages) {
    lines.push(
      '    if "stages" in spec:',
      "        frames, y, offset = [], None, 0.0",
      '        for stage in spec["stages"]:',
      `            sm = ${needs.edits.size > 0 ? 'apply_edits(copy.deepcopy(m), stage.get("edits", []))' : "copy.deepcopy(m)"}`,
      "            if y is not None:",
      "                sm.update_variables({k: v for k, v in y.items() if k in sm.get_variable_names()})",
      '            r = simulate(sm, stage["simulate"], integrator)',
      "            y = r.get_new_y0()",
      `            f = to_frame(r, stage.get("times")${rhs})`,
      '            f["time"] += offset',
      '            offset = f["time"].iloc[-1]',
      "            frames.append(f if not frames else f.iloc[1:])",
      "        return pd.concat(frames, ignore_index=True)",
    );
  }
  lines.push(
    '    r = simulate(m, spec["simulate"], integrator)',
    `    return to_frame(r, spec.get("times")${rhs})`,
  );
  return lines;
}

function toScan(scan: Scan): string {
  const column = (xs: number[]) =>
    xs.length === 1 ? String(xs[0]) : pyArray(xs);
  const over = Object.entries(scan.over).map(
    ([id, xs]) => `${str(id)}: ${scan.grid ? pyArray(xs) : column(xs)}`,
  );
  const scale = Object.entries(scan.scale ?? {}).map(
    ([id, xs]) =>
      `${str(id)}: base.get_parameter_values()[${str(id)}] * ${column(xs)}`,
  );
  const body = `{${[...over, ...scale].join(", ")}}`;
  if (scan.grid) return `cartesian_product(${body})`;
  // All scalars (a one-point scan): pandas then needs the index spelled out
  const single = [
    ...Object.values(scan.over),
    ...Object.values(scan.scale ?? {}),
  ].every((xs) => xs.length === 1);
  return single ? `pd.DataFrame(${body}, index=[0])` : `pd.DataFrame(${body})`;
}

/**
 * A scan cell. A steady-state model has nothing to integrate: MxlPy scans it
 * with its default runner, which evaluates it.
 */
function scanCell(
  name: string,
  scan: Scan,
  v: Validation,
  evaluated: boolean,
): string[] {
  const sim = scan.simulate ?? v.simulate;
  if (sim?.kind !== "steadyState" && sim?.kind !== "timeCourse") {
    throw new Error(`${name}: a scan runs a steady state or a time course`);
  }
  const steady = sim.kind === "steadyState";
  if (evaluated && !steady) {
    throw new Error(`${name}: a steady-state model has no time course`);
  }
  const lines = [`# Scan ${name}`];
  lines.push(
    `to_scan = ${toScan(scan)}`,
    `result = scan.${steady ? "steady_state" : "time_course"}(`,
    `    ${modelWith(scan.edits)},`,
    "    to_scan=to_scan,",
    ...(steady ? [] : [`    time_points=${pyArray(sim.tEval)},`]),
    ...(evaluated
      ? []
      : [`    runner=KineticRunner(integrator=${integrator({}, v)}),`]),
    ")",
    steady
      ? "frame = result.combined"
      : `frame = result.combined.groupby(level="n").last()`,
  );
  if (!scan.allowFailure) {
    lines.push(
      `assert not frame[${literal(scan.columns)}].isna().any(axis=None)`,
    );
  }
  const firstColumn = Object.entries(scan.over).find(([, xs]) => xs.length > 1);
  const x =
    !scan.x && !scan.grid && firstColumn
      ? `to_scan[${str(firstColumn[0])}].to_numpy()`
      : pyArray(scanX(scan));
  const usesIndex = Object.values(v.golden ?? {}).some(
    (g) => g.x === `${name}.index`,
  );
  const columns = scan.columns.map(
    (c) => `    ${str(c)}: frame[${str(c)}].to_numpy(),`,
  );
  lines.push(
    `tables[${str(name)}] = {`,
    `    "x": ${x},`,
    ...(usesIndex ? ['    "index": np.arange(len(to_scan)),'] : []),
    ...columns,
    "}",
  );
  return lines;
}

/** A point analysis' model: a fresh one with its changes applied. */
function pointModel(setup: PointSetup): string[] {
  return [
    `m = ${modelWith(setup.edits)}`,
    ...(setup.set ? [`m.update_parameters(${values(setup.set)})`] : []),
    ...(setup.initial ? [`m.update_variables(${values(setup.initial)})`] : []),
  ];
}

function steadyStateLines(v: Validation): string[] {
  return [
    `s = Simulator(m, integrator=${integrator({}, v)})`,
    "s.simulate_to_steady_state()",
    "y = s.get_result().unwrap_or_err().get_new_y0()",
  ];
}

function mcaCell(name: string, spec: Mca, v: Validation): string[] {
  const options = [
    ...(spec.normalized !== undefined
      ? [`    normalized=${spec.normalized ? "True" : "False"},`]
      : []),
    ...(spec.displacement !== undefined
      ? [`    displacement=${spec.displacement},`]
      : []),
  ];
  const lines = [`# MCA ${name}`, ...pointModel(spec)];
  if (spec.type === "responseCoefficients") {
    lines.push(
      "coefs = mca.response_coefficients(",
      "    m,",
      `    to_scan=${literal(spec.wrt)},`,
      ...options,
      `    runner=KineticRunner(integrator=${integrator({}, v)}),`,
      ").combined.T",
    );
  } else {
    const steady = spec.at === "steadyState";
    if (steady) lines.push(...steadyStateLines(v));
    const fn =
      spec.type === "variableElasticities"
        ? "variable_elasticities"
        : "parameter_elasticities";
    lines.push(
      `coefs = mca.${fn}(`,
      "    m,",
      `    to_scan=${literal(spec.wrt)},`,
      ...(steady ? ["    variables=y,"] : []),
      ...options,
      ").T",
    );
  }
  const columns = spec.outputs.map(
    (c) => `    ${str(c)}: coefs[${str(c)}].to_numpy(),`,
  );
  lines.push(
    `tables[${str(name)}] = {`,
    '    "x": np.arange(len(coefs)),',
    ...columns,
    "}",
  );
  return lines;
}

function stabilityCell(
  name: string,
  setup: PointSetup,
  v: Validation,
): string[] {
  return [
    `# Stability ${name}`,
    ...pointModel(setup),
    ...steadyStateLines(v),
    "eig = np.sort_complex(mca.steady_state_stability(m, y).eigenvalues)",
    `tables[${str(name)}] = {"x": np.arange(len(eig)), "real": eig.real, "imag": eig.imag}`,
  ];
}

function refMapper(v: Validation, scope?: string) {
  const ids = new Set(Object.keys(v.scenarios ?? {}));
  const tables = new Set([
    ...Object.keys(v.collect ?? {}),
    ...Object.keys(v.scans ?? {}),
    ...Object.keys(v.mca ?? {}),
    ...Object.keys(v.stability ?? {}),
  ]);
  const opNames = new Set(
    (v.ops ?? []).filter((o) => !o.into && o.op !== "column").map((o) => o.as),
  );
  const inScenario = (id: string, path: string[]) => {
    const key = str(id);
    const [a, b] = path;
    if (a === "data") return `data[${str(b)}]`;
    if (a === "param") return `base.get_parameter_values()[${str(b)}]`;
    if (a === "init") return `base.get_initial_conditions()[${str(b)}]`;
    if (opNames.has(a)) {
      return `ops[${key}][${str(a)}][${str(b ?? "value")}].to_numpy()`;
    }
    return `res[${key}][${str(path.join("."))}].to_numpy()`;
  };
  return (path: string[]): string => {
    if (scope) return inScenario(scope, path);
    if (ids.has(path[0])) return inScenario(path[0], path.slice(1));
    if (tables.has(path[0])) return `tables[${str(path[0])}][${str(path[1])}]`;
    if (path[0] === "data" || path[0] === "param" || path[0] === "init") {
      return inScenario("", path);
    }
    return `derived[${str(path[0])}]`;
  };
}

const LINESTYLES = {
  solid: "-",
  dashed: "--",
  dotted: ":",
  dashdot: "-.",
} as const;

/** A series' style as matplotlib keyword arguments, each with a leading comma. */
function styleKwargs(s: LineSeries): string {
  const kw: string[] = [];
  if (s.color) kw.push(`color=${str(s.color)}`);
  if (s.style === "markers") kw.push(`ls="none"`);
  else if (Array.isArray(s.dash)) kw.push(`ls=(0, ${literal(s.dash)})`);
  else if (s.dash) kw.push(`ls=${str(LINESTYLES[s.dash])}`);
  if (s.lineWidth !== undefined) kw.push(`lw=${s.lineWidth}`);
  const marker = s.marker ?? (s.style === "markers" ? "o" : undefined);
  if (marker) kw.push(`marker=${str(marker)}`);
  if (s.markerSize !== undefined) kw.push(`markersize=${s.markerSize}`);
  if (s.markerFace) kw.push(`markerfacecolor=${str(s.markerFace)}`);
  if (s.markerEdge) kw.push(`markeredgecolor=${str(s.markerEdge)}`);
  if (s.markEvery !== undefined) kw.push(`markevery=${s.markEvery}`);
  return kw.map((k) => `, ${k}`).join("");
}

/** `ax.legend(...)`; `"right"` puts it outside the plot area, as the site does. */
function legendLine(ax: string, plot: LinePlot): string {
  const kw =
    plot.legendPosition === "right"
      ? `loc="upper left", bbox_to_anchor=(1.02, 1), fontsize="small"`
      : "";
  return `${ax}.legend(${kw})`;
}

function ruleLine(ax: string, fn: string, r: Rule): string {
  const kw = [
    r.color && `color=${str(r.color)}`,
    r.dash &&
      (Array.isArray(r.dash)
        ? `ls=(0, ${literal(r.dash)})`
        : `ls=${str(LINESTYLES[r.dash])}`),
    r.lineWidth !== undefined && `lw=${r.lineWidth}`,
  ].filter(Boolean);
  return `${ax}.${fn}(${[r.value, ...kw].join(", ")})`;
}

function annotationLine(
  ax: string,
  a: Annotation,
  py: (src: string) => string,
): string {
  const at = (p: number | string) => (typeof p === "number" ? p : py(p));
  const kw = [
    a.coords === "axes" && `transform=${ax}.transAxes`,
    a.color && `color=${str(a.color)}`,
    a.size !== undefined && `fontsize=${a.size}`,
    a.bold && `fontweight="bold"`,
    a.align && `ha=${str(a.align)}`,
  ].filter(Boolean);
  return `${ax}.text(${[at(a.x), at(a.y), str(a.text), ...kw].join(", ")})`;
}

function plotLines(plot: Plot, ax: string, v: Validation): string[] {
  const py = (src: string) => {
    const expr = parse(src);
    const code = toPython(expr, refMapper(v));
    // matplotlib takes a bare column as it is.
    return isRef(expr) ? code.replace(/\.to_numpy\(\)$/, "") : code;
  };
  const lines: string[] = [];
  for (const a of plot.annotations ?? []) {
    lines.push(annotationLine(ax, a, py));
  }
  if (plot.title) lines.push(`${ax}.set_title(${str(plot.title)})`);
  if (plot.type === "line") {
    const right = plot.y.some((s) => s.axis === "right");
    if (right) lines.push(`${ax}_right = ${ax}.twinx()`);
    for (const s of plot.y) {
      const target = s.axis === "right" ? `${ax}_right` : ax;
      const label = s.label ? `, label=${str(s.label)}` : "";
      const x = py(s.x ?? plot.x);
      const y = py(s.of);
      if (s.err) {
        const bars = [
          s.errLineWidth !== undefined && `, elinewidth=${s.errLineWidth}`,
          s.capSize !== undefined && `, capsize=${s.capSize}`,
        ].filter(Boolean);
        // A series without a line or marker of its own keeps the old "^" points
        const own = s.style === "markers" || s.marker || s.dash;
        lines.push(
          `${target}.errorbar(${x}, ${y}, yerr=${py(s.err)}${own ? "" : `, fmt="^"`}${styleKwargs(s)}${bars.join("")}${label})`,
        );
      } else {
        lines.push(`${target}.plot(${x}, ${y}${styleKwargs(s)}${label})`);
      }
      if (s.endLabel) {
        // Just right of the last point, as the site's direct labels
        const last = (e: string) => `np.asarray(${e})[-1]`;
        lines.push(
          `${target}.annotate(${str(s.endLabel)}, (${last(x)}, ${last(y)}), xytext=(3, 0), textcoords="offset points", va="center", fontsize=8, annotation_clip=False)`,
        );
      }
    }
    if (plot.logX) lines.push(`${ax}.set_xscale("log")`);
    if (plot.xLabel) lines.push(`${ax}.set_xlabel(${str(plot.xLabel)})`);
    if (plot.yLabel) lines.push(`${ax}.set_ylabel(${str(plot.yLabel)})`);
    if (plot.xLim) lines.push(`${ax}.set_xlim(${plot.xLim.join(", ")})`);
    if (plot.yLim) lines.push(`${ax}.set_ylim(${plot.yLim.join(", ")})`);
    if (plot.xTicks) {
      const labels = plot.xTickLabels ? `, ${literal(plot.xTickLabels)}` : "";
      lines.push(`${ax}.set_xticks(${literal(plot.xTicks)}${labels})`);
    }
    if (plot.yTicks) lines.push(`${ax}.set_yticks(${literal(plot.yTicks)})`);
    if (right && plot.yRightLabel) {
      lines.push(`${ax}_right.set_ylabel(${str(plot.yRightLabel)})`);
    }
    if (right && plot.yRightLim) {
      lines.push(`${ax}_right.set_ylim(${plot.yRightLim.join(", ")})`);
    }
    for (const r of plot.hLines ?? []) lines.push(ruleLine(ax, "axhline", r));
    for (const r of plot.vLines ?? []) lines.push(ruleLine(ax, "axvline", r));
    for (const p of plot.phases ?? []) {
      lines.push(`${ax}.axvspan(${p.from}, ${p.to}, color="gray", alpha=0.3)`);
    }
    if (plot.y.some((s) => s.label)) lines.push(legendLine(ax, plot));
  } else if (plot.type === "scatter") {
    for (const s of plot.series) {
      const label = s.label ? `, label=${str(s.label)}` : "";
      lines.push(`${ax}.scatter(${py(s.x)}, ${py(s.y)}${label})`);
    }
    if (plot.identity && plot.lim) {
      const lim = `[${plot.lim.join(", ")}]`;
      lines.push(`${ax}.plot(${lim}, ${lim}, color="black")`);
    }
    if (plot.lim) {
      lines.push(
        `${ax}.set_xlim(${plot.lim.join(", ")})`,
        `${ax}.set_ylim(${plot.lim.join(", ")})`,
      );
    }
    if (plot.xLabel) lines.push(`${ax}.set_xlabel(${str(plot.xLabel)})`);
    if (plot.yLabel) lines.push(`${ax}.set_ylabel(${str(plot.yLabel)})`);
  } else if (plot.type === "stackedBar") {
    lines.push(`bottom = np.zeros(${plot.categories.length})`);
    for (const stack of plot.stacks) {
      const heights = `[${stack.of.map(py).join(", ")}]`;
      lines.push(
        `${ax}.bar(${literal(plot.categories)}, ${heights}, bottom=bottom, label=${str(stack.label)})`,
        `bottom += np.array(${heights})`,
      );
    }
    if (plot.yLabel) lines.push(`${ax}.set_ylabel(${str(plot.yLabel)})`);
    if (plot.yLim) lines.push(`${ax}.set_ylim(${plot.yLim.join(", ")})`);
    lines.push(`${ax}.legend()`);
  } else {
    const z = plot.z.map((row) => `[${row.map(py).join(", ")}]`).join(", ");
    lines.push(
      `${ax}.imshow(np.array([${z}]), aspect="auto")`,
      `${ax}.set_yticks(range(${plot.rows.length}), ${literal(plot.rows)})`,
      `${ax}.set_xticks(range(${plot.columns.length}), ${literal(plot.columns)}, rotation=90)`,
    );
  }
  return lines;
}

function plotCell(v: Validation): string[] {
  const n = v.plots.length;
  const columns = typeof v.columns === "number" ? v.columns : Math.min(n, 3);
  const rows = Math.ceil(n / columns);
  const lines = [
    `fig, axs = plt.subplots(nrows=${rows}, ncols=${columns}, figsize=(${5 * columns}, ${4 * rows}), squeeze=False)`,
  ];
  v.plots.forEach((plot, i) => {
    const ax = `ax${i}`;
    lines.push(
      `${ax} = axs[${Math.floor(i / columns)}, ${i % columns}]`,
      ...plotLines(plot, ax, v),
    );
  });
  lines.push("plt.tight_layout()", "plt.show()");
  return lines;
}

/**
 * A `collect` column as a numpy array. When every entry is one expression over
 * a different scenario, as a scan's final values are, it is written once, as a
 * comprehension over the scenario ids.
 */
function collectColumn(
  exprs: string[],
  ids: Set<string>,
  py: (src: string) => string,
): string {
  const parts = exprs.map((src) => {
    const used = new Set(
      refs(parse(src)).flatMap(([head]) => (ids.has(head) ? [head] : [])),
    );
    const id = used.size === 1 ? [...used][0] : undefined;
    const code = py(src);
    const template =
      id === undefined
        ? undefined
        : code
            .replaceAll(`res[${str(id)}]`, "res[i]")
            .replaceAll(`ops[${str(id)}]`, "ops[i]");
    return { id, code, template };
  });
  const template = parts[0]?.template;
  const uniform =
    parts.length > 1 &&
    template !== undefined &&
    parts.every(
      (p) => p.template === template && !template.includes(str(p.id)),
    );
  if (uniform) {
    const scenarioIds = parts.map((p) => p.id);
    return `np.array([${template} for i in ${literal(scenarioIds)}])`;
  }
  return `np.array([${parts.map((p) => p.code).join(", ")}])`;
}

function validationCells(
  v: Validation,
  goldenSeries: boolean,
  evaluated: boolean,
): string[][] {
  if (evaluated && (v.scenarios || v.mca || v.stability)) {
    throw new Error(
      `${v.id}: only scans are exported for a steady-state model`,
    );
  }
  const ids = Object.keys(v.scenarios ?? {});
  const namedOps = (v.ops ?? []).some((o) => o.op !== "column");
  const sim: string[] = [];
  if (v.data) {
    sim.push(
      `data = ${literal(v.data)}`,
      "data = {k: np.array(c) for k, c in data.items()}",
    );
  }
  if (ids.length > 0) {
    const scenarios = v.scenarios!;
    sim.push(
      `INTEGRATOR = ${integrator({}, v)}`,
      ...scenarioTable(
        ids.map((id) => [id, scenarioEntries(id, scenarios[id], v, namedOps)]),
      ),
      "res = dict(",
      "    parallelise(",
      "        partial(run_scenario, integrator=INTEGRATOR),",
      "        list(SCENARIOS.items()),",
      // One worker per scenario at most: starting idle workers costs more
      // than short runs take.
      ids.length === 1
        ? "        parallel=False,"
        : "        max_workers=min(len(SCENARIOS), os.cpu_count()),",
      "    )",
      ")",
    );
  }
  if (namedOps) {
    sim.push(
      'protocols = {k: s.get("protocol") for k, s in SCENARIOS.items()}',
    );
  }
  if (v.collect || v.scans || v.mca || v.stability) sim.push("tables = {}");
  for (const [name, scan] of Object.entries(v.scans ?? {})) {
    sim.push("", ...scanCell(name, scan, v, evaluated));
  }
  for (const [name, spec] of Object.entries(v.mca ?? {})) {
    sim.push("", ...mcaCell(name, spec, v));
  }
  for (const [name, setup] of Object.entries(v.stability ?? {})) {
    sim.push("", ...stabilityCell(name, setup, v));
  }

  const lines: string[] = [];
  if (namedOps) lines.push("ops = {id: {} for id in res}");
  if (v.derive) lines.push("derived = {}");
  const expr = (src: string, scope?: string) =>
    toPython(parse(src), refMapper(v, scope));
  for (const id of ids) {
    const frame = `res[${str(id)}]`;
    for (const [name, src] of Object.entries(v.deriveEach ?? {})) {
      lines.push(`${frame}[${str(name)}] = ${expr(src, id)}`);
    }
  }
  for (const { op, as, scenario, into, ...args } of v.ops ?? []) {
    for (const id of scenario ? [scenario] : ids) {
      const key = str(id);
      if (op === "column") {
        lines.push(
          `res[${key}][${str(as)}] = ${expr(args.expr as string, id)}`,
        );
        continue;
      }
      lines.push(
        `ops[${key}][${str(as)}] = ${OPS[op].python.name}(res[${key}], protocols[${key}], **${literal(args)})`,
      );
      if (into) {
        lines.push(
          `res[${key}][${str(as)}] = ops[${key}][${str(as)}]["value"].to_numpy()`,
        );
      }
    }
  }
  for (const [name, table] of Object.entries(v.collect ?? {})) {
    const columns = Object.entries(table.columns).map(
      ([col, exprs]) =>
        `${str(col)}: ${collectColumn(exprs, new Set(ids), (e) => expr(e))}`,
    );
    lines.push(
      `tables[${str(name)}] = {"x": ${pyArray(table.x)}, ${columns.join(", ")}}`,
    );
  }
  for (const [name, src] of Object.entries(v.derive ?? {})) {
    lines.push(`derived[${str(name)}] = ${expr(src)}`);
  }
  if (goldenSeries) {
    const golden = Object.entries(v.golden ?? {}).map(
      ([name, g]) => `    ${str(name)}: (${expr(g.x)}, ${expr(g.y)}),`,
    );
    lines.push(`validation_series[${str(v.id)}] = {`, ...golden, "}");
  }
  return [sim, lines, plotCell(v)].filter((cell) => cell.length > 0);
}

/** The imports a notebook's code uses. */
function importLines(source: string): string[] {
  const uses = (name: string) =>
    new RegExp(`(?<![\\w."])${name}\\b`).test(source);
  const mxlpy = ["Scipy", "Simulator", "cartesian_product", "make_protocol"]
    .filter(uses)
    .concat(/\bscan\.(steady_state|time_course)\(/.test(source) ? ["scan"] : [])
    .concat(/\bmca\.\w+\(/.test(source) ? ["mca"] : [])
    .sort();
  const scipySignal = ["find_peaks", "peak_prominences"].filter(uses);
  const third = [
    uses("plt") && "import matplotlib.pyplot as plt",
    uses("np") && "import numpy as np",
    uses("pd") && "import pandas as pd",
    mxlpy.length > 0 && `from mxlpy import ${mxlpy.join(", ")}`,
    uses("parallelise") && "from mxlpy.parallel import parallelise",
    uses("KineticRunner") && "from mxlpy.runners import KineticRunner",
    uses("cumulative_trapezoid") &&
      "from scipy.integrate import cumulative_trapezoid",
    uses("gaussian_filter1d") && "from scipy.ndimage import gaussian_filter1d",
    scipySignal.length > 0 &&
      `from scipy.signal import ${scipySignal.join(", ")}`,
  ].filter((l): l is string => Boolean(l));
  const std = [
    uses("copy") && "import copy",
    uses("os") && "import os",
    uses("partial") && "from functools import partial",
  ].filter((l): l is string => Boolean(l));
  return [...std, ...(std.length > 0 ? [""] : []), ...third];
}

/** A notebook as a plain .ipynb object. */
export function toMxlpyNotebook(
  title: string,
  model: KineticModelBuilder | SteadyStateModelBuilder,
  validations: Validation[],
  { goldenSeries = false }: { goldenSeries?: boolean } = {},
): object {
  const code = (lines: string[]) => ({
    cell_type: "code",
    execution_count: null,
    metadata: {},
    outputs: [],
    source: lines.join("\n"),
  });
  const markdown = (text: string) => ({
    cell_type: "markdown",
    metadata: {},
    source: text,
  });
  const used = new Set(
    validations.flatMap((v) =>
      (v.ops ?? []).map((o) => o.op).filter((op) => op !== "column"),
    ),
  );
  const opCells =
    used.size > 0 ? [[...used].map((op) => OPS[op].python.source)] : [];
  const runner = runnerCell(runnerNeeds(validations));
  const helperCells = [...opCells, ...(runner.length > 0 ? [runner] : [])];
  const figures = validations.map((v) => ({
    title: v.title,
    cells: validationCells(
      v,
      goldenSeries,
      model instanceof SteadyStateModelBuilder,
    ),
  }));
  const body = [...helperCells, ...figures.flatMap((f) => f.cells)]
    .flat()
    .join("\n");
  const usesBase = /\bbase\./.test(body);
  const setup = [
    ...(usesBase ? ["", "base = get_model()"] : []),
    ...(goldenSeries ? ["validation_series = {}"] : []),
  ];
  return {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: { language_info: { name: "python" } },
    cells: [
      markdown(
        `# ${title}\n\nGenerated by GreenSloth from this model's validations.`,
      ),
      code(importLines(body)),
      code([model.buildMxlpy(), ...setup]),
      ...helperCells.map(code),
      ...figures.flatMap((f) => [
        markdown(`## ${f.title}`),
        ...f.cells.map(code),
      ]),
    ],
  };
}
