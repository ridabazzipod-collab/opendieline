import { foldPanels } from "./fold.js";
import type { Dieline } from "./model.js";

/**
 * Works out which layer of board each panel sits on when the box is closed.
 * Walls are layer 0. A flap that lies in the same plane as, and overlaps, panels already placed
 * goes one layer further in. A viewer uses this to offset each layer by one board thickness,
 * so layered panels do not fight over the same space.
 */
export function stackLayers(dieline: Dieline): Map<string, number> {
  const folded = foldPanels(dieline, 1);
  const layers = new Map<string, number>();
  const placed: { plane: string; box: [number, number, number, number]; layer: number }[] = [];
  const order = [...folded].sort((p, q) => Number(dieline.panels.find((x) => x.id === p.id)?.role === "flap") - Number(dieline.panels.find((x) => x.id === q.id)?.role === "flap"));
  for (const panel of order) {
    const pts = panel.points;
    const spread = [0, 1, 2].map((axis) => {
      const v = pts.map((p) => p[axis]!);
      return Math.max(...v) - Math.min(...v);
    });
    const flat = spread.indexOf(Math.min(...spread));
    const level = Math.round(pts.reduce((s, p) => s + p[flat]!, 0) / pts.length);
    const axes = [0, 1, 2].filter((a) => a !== flat) as [number, number];
    const xs = pts.map((p) => p[axes[0]]!);
    const ys = pts.map((p) => p[axes[1]]!);
    const box: [number, number, number, number] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const plane = `${flat}:${level}`;
    let layer = 0;
    for (const other of placed) {
      if (other.plane !== plane) continue;
      const w = Math.min(box[2], other.box[2]) - Math.max(box[0], other.box[0]);
      const h = Math.min(box[3], other.box[3]) - Math.max(box[1], other.box[1]);
      if (w > 0 && h > 0 && w * h > 0.5) layer = Math.max(layer, other.layer + 1);
    }
    placed.push({ plane, box, layer });
    layers.set(panel.id, layer);
  }
  return layers;
}
