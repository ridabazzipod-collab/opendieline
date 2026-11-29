import { rect } from "../geometry.js";
import type { DielineSpec, PanelSpec } from "../model.js";
import { resolveDimensions, sideFlap, type Template, CARTON_LABELS } from "./common.js";

const TAB_INSET_MM = 1;

function cornerTabs(wall: string, y0: number, y1: number, a: number, width: number): PanelSpec[] {
  const taper = width * 0.3;
  return [
    {
      id: `${wall}-tab-left`,
      label: "Glue",
      role: "flap",
      parent: wall,
      polygon: sideFlap(0, y0, y1, -1, width, TAB_INSET_MM, taper),
    },
    {
      id: `${wall}-tab-right`,
      label: "Glue",
      role: "flap",
      parent: wall,
      polygon: sideFlap(a, y0, y1, 1, width, TAB_INSET_MM, taper),
    },
  ];
}

export const tray: Template = {
  id: "tray",
  kind: "carton",
  labels: CARTON_LABELS,
  upright: "z",
  frontPanel: "south",
  frontRotation: 180,
  name: "Open tray",
  description: "Four-wall display tray with glued corners.",
  defaults: { length: 180, width: 120, depth: 40, thickness: 1 },
  build(parameters): DielineSpec {
    const { a, b, depth, thickness } = resolveDimensions(parameters, 15);
    const wall = depth + thickness / 2;
    const tabWidth = Math.min(25, b * 0.4);
    return {
      template: "tray",
      foldedSize: [a, b, wall],
      openFaces: 1,
      panels: [
        { id: "base", label: "Base", role: "wall", polygon: rect(0, 0, a, b) },
        { id: "north", label: "Wall", role: "wall", parent: "base", polygon: rect(0, -wall, a, 0) },
        { id: "south", label: "Wall", role: "wall", parent: "base", polygon: rect(0, b, a, b + wall) },
        { id: "west", label: "Wall", role: "wall", parent: "base", polygon: rect(-wall, 0, 0, b) },
        { id: "east", label: "Wall", role: "wall", parent: "base", polygon: rect(a, 0, a + wall, b) },
        ...cornerTabs("north", -wall, 0, a, tabWidth),
        ...cornerTabs("south", b, b + wall, a, tabWidth),
      ],
    };
  },
};
