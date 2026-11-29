import { arc, pointInPolygon, rect, type Vec2 } from "../geometry.js";
import { foldPanels, verifyFold, type FoldCheck, type FoldVerification } from "../fold.js";
import { DielineError, type Dieline, type DielineSpec, type PanelSpec } from "../model.js";
import {
  CARTON_LABELS,
  resolveDimensions,
  sideFlap,
  tuckTab,
  type BoxParameters,
  type Dimension,
  type OptionSpec,
  type Template,
} from "./common.js";

/** Relief between neighbouring flaps, so the die does not cut two flaps off each other. */
const GAP = 1;
const MIN_FLAP_MM = 5;
const MAX_TAB_LENGTH_MM = 80;

const OPTIONS: readonly OptionSpec[] = [
  { key: "innerFlap", label: "Inner side flap", type: "number", min: MIN_FLAP_MM, step: 0.5, hint: "box height (full height when locking tabs are on)" },
  { key: "lidFlap", label: "Lid side flap", type: "number", min: MIN_FLAP_MM, step: 0.5, hint: "height minus board" },
  { key: "frontFlap", label: "Front flap", type: "number", min: 8, step: 0.5, hint: "84% of height" },
  { key: "cornerFlap", label: "Corner flap", type: "number", min: 8, step: 0.5, hint: "40% of width" },
  {
    key: "lockTabs",
    label: "Locking tabs",
    type: "select",
    choices: [
      { value: "2", label: "2 per side" },
      { value: "1", label: "1 per side" },
      { value: "0", label: "None" },
    ],
    default: "2",
    hint: "Tabs on the inner side flaps that lock into slots in the base.",
  },
  {
    key: "part",
    label: "Opening",
    type: "select",
    choices: [
      { value: "standard", label: "Standard" },
      { value: "thumb", label: "Thumb notch" },
      { value: "handle", label: "Finger slot" },
    ],
    default: "standard",
    hint: "A notch or slot that makes the lid easy to open.",
  },
];

interface Sizes {
  a: number;
  b: number;
  d: number;
  t: number;
  innerFlap: number;
  lidFlap: number;
  frontFlap: number;
  cornerFlap: number;
  tabs: 0 | 1 | 2;
  tabLength: number;
  tabHeight: number;
  slotWidth: number;
  part: "standard" | "thumb" | "handle";
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const round1 = (value: number): number => Math.round(value * 10) / 10;

function numberOption(parameters: BoxParameters, key: string): number | undefined {
  const value = parameters.options?.[key];
  if (value === undefined || value === "") return undefined;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new DielineError("INVALID_PARAMETER", `${key} must be a number, got "${String(value)}".`);
  }
  return parsed;
}

/** Works out every size of the mailer, filling in what the user left blank. */
export function mailerSizes(parameters: BoxParameters): Sizes {
  const { a, b, d, thickness: t } = resolveDimensions({ sizeMode: "manufacture", ...parameters }, 10);
  if (parameters.depth < 15) {
    throw new DielineError("INVALID_PARAMETER", `depth must be at least 15 mm, got ${parameters.depth}.`);
  }
  if (t > d / 3 || t > 8) {
    throw new DielineError("INVALID_PARAMETER", `thickness must be at most a third of the depth and 8 mm, got ${t}.`);
  }
  if (a < 20 || b < 20 || d < 12) {
    throw new DielineError("INVALID_PARAMETER", "The box is too small once the board thickness is taken off.");
  }

  const inside = d - t;
  const tabsRequested = String(parameters.options?.["lockTabs"] ?? "2") !== "0";
  // Locking tabs must reach the base slots, so the inner side flap runs the full wall height when they are on.
  const innerFlap = tabsRequested ? d : clamp(numberOption(parameters, "innerFlap") ?? d, MIN_FLAP_MM, d);
  const lidFlap = clamp(numberOption(parameters, "lidFlap") ?? d - t, MIN_FLAP_MM, inside);
  const frontFlap = clamp(numberOption(parameters, "frontFlap") ?? round1(d * 0.84), 8, inside);
  const cornerFlap = clamp(numberOption(parameters, "cornerFlap") ?? round1(b * 0.4), 8, b / 2 - 2 * GAP);

  const tabsOption = String(parameters.options?.["lockTabs"] ?? "2");
  if (!["0", "1", "2"].includes(tabsOption)) {
    throw new DielineError("INVALID_PARAMETER", `lockTabs must be 0, 1 or 2, got "${tabsOption}".`);
  }
  const partOption = String(parameters.options?.["part"] ?? "standard");
  if (!["standard", "thumb", "handle"].includes(partOption)) {
    throw new DielineError("INVALID_PARAMETER", `part must be standard, thumb or handle, got "${partOption}".`);
  }

  return {
    a,
    b,
    d,
    t,
    innerFlap,
    lidFlap,
    frontFlap,
    cornerFlap,
    tabs: Number(tabsOption) as 0 | 1 | 2,
    tabLength: Math.min(b * 0.2, MAX_TAB_LENGTH_MM),
    tabHeight: Math.min(8, innerFlap * 0.3),
    slotWidth: Math.max(2, t + 1),
    // A finger slot needs room in the front flap; on a tiny box it falls back to the plain lid.
    part: partOption === "handle" && frontFlap < 20 ? "standard" : (partOption as Sizes["part"]),
  };
}

/** The y range of each locking tab along the side wall, from the back edge. */
function tabSpans(sizes: Sizes): [number, number][] {
  const centres = sizes.tabs === 2 ? [0.3, 0.7] : sizes.tabs === 1 ? [0.5] : [];
  return centres.map((share) => [share * sizes.b - sizes.tabLength / 2, share * sizes.b + sizes.tabLength / 2]);
}

function stadium(cx: number, cy: number, width: number, height: number): Vec2[] {
  const radius = height / 2;
  const reach = width / 2 - radius;
  return [...arc([cx + reach, cy], radius, -90, 90, 10), ...arc([cx - reach, cy], radius, 90, 270, 10)];
}

function buildMailer(parameters: BoxParameters): DielineSpec {
  const s = mailerSizes(parameters);
  const { a, b, d, t } = s;
  const lidTop = -d - b;
  const panels: PanelSpec[] = [];
  const innerCuts: Vec2[][] = [];

  // The front wall carries the thumb notch, a half-circle cut into its free edge.
  const frontPolygon: Vec2[] =
    s.part === "thumb"
      ? (() => {
          const radius = clamp(Math.min(a * 0.06, d * 0.35), 5, 15);
          return [[0, b], [a, b], [a, b + d], ...arc([a / 2, b + d], radius, 360, 180, 12), [0, b + d]] as Vec2[];
        })()
      : rect(0, b, a, b + d);

  panels.push(
    { id: "base", label: "Base", role: "wall", polygon: rect(0, 0, a, b) },
    { id: "back", label: "Back", role: "wall", parent: "base", polygon: rect(0, -d, a, 0) },
    { id: "front", label: "Front", role: "wall", parent: "base", polygon: frontPolygon },
    { id: "west", label: "Side", role: "wall", parent: "base", polygon: rect(-d, 0, 0, b) },
    { id: "east", label: "Side", role: "wall", parent: "base", polygon: rect(a, 0, a + d, b) },
  );

  // Each side wall rolls over into a second layer. Locking tabs on its free edge go through slots in the base.
  const spans = tabSpans(s);
  for (const [id, parent, hingeX, direction, slotX] of [
    ["inner-west", "west", -d, -1, 0],
    ["inner-east", "east", a + d, 1, a],
  ] as const) {
    panels.push({
      id,
      label: "Inner side",
      role: "flap",
      parent,
      foldAngle: 180,
      polygon: sideFlap(hingeX, 0, b, direction, s.innerFlap, GAP, 2),
    });
    const edge = hingeX + direction * s.innerFlap;
    spans.forEach(([y0, y1], index) => {
      panels.push({
        id: `${id}-lock-${index + 1}`,
        label: "Lock",
        role: "flap",
        parent: id,
        foldAngle: 0,
        through: true,
        polygon: sideFlap(edge, y0, y1, direction, s.tabHeight, 0, 1.5),
      });
      innerCuts.push(rect(slotX - s.slotWidth / 2, y0 - 0.5, slotX + s.slotWidth / 2, y1 + 0.5));
    });
  }

  // Corner flaps fold in against the side walls and hold the corners square.
  for (const [wall, y0, y1] of [["back", -d, 0], ["front", b, b + d]] as const) {
    panels.push(
      { id: `${wall}-corner-west`, label: "Corner", role: "flap", parent: wall, polygon: sideFlap(0, y0, y1, -1, s.cornerFlap, GAP, 2) },
      { id: `${wall}-corner-east`, label: "Corner", role: "flap", parent: wall, polygon: sideFlap(a, y0, y1, 1, s.cornerFlap, GAP, 2) },
    );
  }

  // The lid hinges on the back wall. Its side flaps hang inside the box, its front flap tucks in behind the front wall.
  const radius = clamp(Math.min(s.frontFlap * 0.85, a * 0.18), 1, s.frontFlap);
  panels.push(
    { id: "lid", label: "Lid", role: "wall", parent: "back", polygon: rect(0, lidTop, a, -d) },
    { id: "lid-front", label: "Tuck", role: "flap", parent: "lid", polygon: tuckTab(0, a, lidTop, -1, s.frontFlap, GAP, radius) },
    { id: "lid-flap-west", label: "Lid side", role: "flap", parent: "lid", polygon: sideFlap(0, lidTop, -d, -1, s.lidFlap, GAP, Math.min(s.lidFlap * 0.27, b * 0.4)) },
    { id: "lid-flap-east", label: "Lid side", role: "flap", parent: "lid", polygon: sideFlap(a, lidTop, -d, 1, s.lidFlap, GAP, Math.min(s.lidFlap * 0.27, b * 0.4)) },
  );

  if (s.part === "handle") {
    const height = clamp(s.frontFlap * 0.28, 6, 14);
    innerCuts.push(stadium(a / 2, lidTop - s.frontFlap * 0.5, clamp(a * 0.3, 20, 80), height));
  }

  return { template: "mailer", panels, foldedSize: [a, b, d], openFaces: 0, innerCuts };
}

/** Folds the blank, then proves the lid, the corner flaps and every locking tab are where they should be. */
function verifyMailer(dieline: Dieline): FoldVerification {
  const base = verifyFold(dieline);
  const folded = foldPanels(dieline, 1);
  const tabs = dieline.panels.filter((panel) => panel.through);
  const slots = dieline.innerCuts.filter((cut) => cut.length === 4);

  const misplaced: string[] = [];
  for (const tab of tabs) {
    const hinge = tab.hinge!;
    const placed = folded.find((panel) => panel.id === tab.id)!.points;
    const ends = [hinge.from, hinge.to].map((end) => {
      const index = tab.polygon.findIndex((point) => Math.hypot(point[0] - end[0], point[1] - end[1]) < 1e-6);
      return placed[index]!;
    });
    const inSlot = ends.every((end) => slots.some((slot) => pointInPolygon([end[0], end[1]], slot)));
    const atFloor = ends.every((end) => Math.abs(end[2]) < 1e-3);
    const dropsThrough = placed.some((point) => point[2] < -1e-3);
    if (!inSlot || !atFloor || !dropsThrough) misplaced.push(tab.id);
  }
  const locks: FoldCheck = {
    name: "locks",
    passed: misplaced.length === 0 && slots.length === tabs.length,
    detail: misplaced.length
      ? `not through a slot: ${misplaced.join(", ")}`
      : `${tabs.length} locking tab${tabs.length === 1 ? "" : "s"} through ${slots.length} slot${slots.length === 1 ? "" : "s"}`,
  };

  // Corner flaps on one side wall must not run into each other.
  const spanOf = (id: string): [number, number] => {
    const ys = folded.find((panel) => panel.id === id)!.points.map((point) => point[1]);
    return [Math.min(...ys), Math.max(...ys)];
  };
  const [, backEnd] = spanOf("back-corner-west");
  const [frontStart] = spanOf("front-corner-west");
  const corners: FoldCheck = {
    name: "corner flaps",
    passed: backEnd < frontStart,
    detail: `${(frontStart - backEnd).toFixed(1)} mm between the front and back corner flaps`,
  };

  return { passed: base.passed && locks.passed && corners.passed, measuredSize: base.measuredSize, checks: [...base.checks, corners, locks] };
}

const format = (value: number): string => String(Math.round(value * 10) / 10);

export const mailer: Template = {
  id: "mailer",
  kind: "carton",
  labels: { ...CARTON_LABELS, depth: "Height" },
  upright: "z",
  frontPanel: "lid",
  frontRotation: 180,
  name: "Mailer box",
  description:
    "Roll-over hinged lid mailer with double side walls, corner flaps, a front tuck and locking tabs. Any size, checked by folding it in 3D.",
  defaults: { length: 315, width: 202, depth: 62, thickness: 1.5, sizeMode: "inside" },
  options: OPTIONS,
  lid: { panel: "lid", openDegrees: 130 },
  build: buildMailer,
  verify: verifyMailer,
  dimensions(_dieline, parameters): Dimension[] {
    const { a, b, d } = mailerSizes(parameters);
    return [
      { from: [0, b * 0.9], to: [a, b * 0.9], label: format(a) },
      { from: [a * 0.78, 0], to: [a * 0.78, b], label: format(b) },
      { from: [a * 0.12, -d], to: [a * 0.12, 0], label: format(d) },
    ];
  },
};
