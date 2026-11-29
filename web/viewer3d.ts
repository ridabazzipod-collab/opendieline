import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { foldPanels, stackLayers, type Dieline, type Template } from "../src/index.js";
import type { Art } from "./mockup.js";

export type Finish = "gloss" | "matte";
export type Inside = "kraft" | "white";
export type ViewName = "front" | "back" | "left" | "right" | "top" | "bottom" | "three-quarter" | "three-quarter-back";

export interface ViewerModel {
  dieline: Dieline;
  template: Template;
  art: Art;
  inside: Inside;
  finish: Finish;
}

const SCALE = 0.01; // millimetres to scene units
const MAX_TEXTURE = 4096;
const BOARD_EDGE = "#d8c29a";

/** True when this browser can draw WebGL. The playground falls back to its flat renderer otherwise. */
export function webglSupported(): boolean {
  try {
    const probe = document.createElement("canvas");
    return !!(probe.getContext("webgl2") ?? probe.getContext("webgl"));
  } catch {
    return false;
  }
}

function textureFrom(source: CanvasImageSource, width: number, height: number, renderer: THREE.WebGLRenderer): THREE.Texture {
  // Flatten onto white board, so any see-through part of the picture shows paper and not black.
  const k = Math.min(1, Math.min(MAX_TEXTURE, renderer.capabilities.maxTextureSize) / Math.max(width, height));
  const flat = document.createElement("canvas");
  flat.width = Math.max(1, Math.round(width * k));
  flat.height = Math.max(1, Math.round(height * k));
  const ctx = flat.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, flat.width, flat.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, flat.width, flat.height);
  const image: CanvasImageSource = flat;
  const texture = new THREE.Texture(image as unknown as HTMLImageElement);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * A real 3D view of a folded box. The board has thickness, the printed side shows the
 * artwork, and the inside shows kraft or white board. Orbit, zoom, pan and a lid that opens.
 */
export class PackViewer {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 500);
  private readonly controls: OrbitControls;
  private readonly group = new THREE.Group();
  private readonly floor: THREE.Mesh;
  private readonly sun: THREE.DirectionalLight;
  private model: ViewerModel | null = null;
  private printed: { source: CanvasImageSource; texture: THREE.Texture } | null = null;
  private fold = 1;
  private open = 0;
  private shadows = true;
  private needsRender = true;
  private touched = false;
  private running = true;
  private radius = 3;
  private center = new THREE.Vector3();
  private frontAzimuth = 0;
  private layerOffsets: Map<string, number> | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor(0x000000, 0);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;

    this.sun = new THREE.DirectionalLight(0xffffff, 2.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 5;
    this.scene.add(this.sun, this.sun.target);

    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.26 }));
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor, this.group);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.screenSpacePanning = true;
    this.controls.maxPolarAngle = Math.PI; // allow looking from underneath
    this.controls.addEventListener("change", () => (this.needsRender = true));
    this.controls.addEventListener("start", () => (this.touched = true));

    new ResizeObserver(() => this.resize()).observe(canvas);
    const loop = (): void => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      const moving = this.controls.update();
      if ((moving || this.needsRender) && canvas.isConnected && canvas.clientWidth > 0) {
        this.needsRender = false;
        this.renderer.render(this.scene, this.camera);
      }
    };
    loop();
  }

  dispose(): void {
    this.running = false;
    this.clear();
    this.printed?.texture.dispose();
    this.renderer.dispose();
  }

  private resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // Until the user moves the camera, keep the pack framed as the pane changes shape.
    if (this.model && !this.touched) this.view("three-quarter", false);
    this.needsRender = true;
  }

  private clear(): void {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        for (const m of Array.isArray(child.material) ? child.material : [child.material]) m.dispose();
      }
    }
  }

  /** Loads a new box, or the same box with new artwork or finish. Keeps the camera where the user put it. */
  setModel(model: ViewerModel, keepCamera = false): void {
    const first = this.model === null || !keepCamera;
    this.model = model;
    this.layerOffsets = null;
    this.resize();
    this.rebuild();
    if (first) {
      this.touched = false;
      this.view("three-quarter", false);
    }
  }

  private upright(p: readonly number[]): THREE.Vector3 {
    const [x, y, z] = p as [number, number, number];
    return (this.model!.template.upright === "z" ? new THREE.Vector3(-x, z, y) : new THREE.Vector3(-x, -y, z)).multiplyScalar(SCALE);
  }

  private progressOf(): (panel: { id: string }) => number {
    const lid = this.model!.template.lid;
    const fold = this.fold;
    const open = this.open;
    return (panel) => (lid && panel.id === lid.panel ? (fold * (90 - lid.openDegrees * open)) / 90 : fold);
  }

  /** Rebuilds all geometry. Cheap enough to run on every slider move. */
  private rebuild(): void {
    const model = this.model;
    if (!model) return;
    const { dieline, template, art } = model;
    this.clear();

    const thickness = (dieline.thickness && dieline.thickness > 0 ? dieline.thickness : 1) * SCALE;
    const layers = (this.layerOffsets ??= stackLayers(dieline));

    // Fix the placement from the closed box, so opening the lid never moves the base.
    const closed = foldPanels(dieline, 1);
    const closedPoints = closed.flatMap((panel) => panel.points.map((p) => this.upright(p)));
    const box = new THREE.Box3().setFromPoints(closedPoints);
    const centre = box.getCenter(new THREE.Vector3());
    const shift = new THREE.Vector3(-centre.x, -box.min.y, -centre.z);

    // Size the frame for the lid fully open, so nothing leaves the picture.
    const bigger = foldPanels(dieline, this.openProgress(1)).flatMap((panel) => panel.points.map((p) => this.upright(p)));
    const reach = new THREE.Box3().setFromPoints([...closedPoints, ...bigger]);
    const sphere = reach.getBoundingSphere(new THREE.Sphere());
    const shut = new THREE.Box3().setFromPoints(closedPoints).getBoundingSphere(new THREE.Sphere());
    // Frame the closed box snugly; a fully open lid may reach past the edge, and the user can zoom out.
    this.radius = Math.max(shut.radius, sphere.radius * 0.8);
    this.center.copy(shut.center).add(shift);


    const posed = foldPanels(dieline, this.progressOf());
    const closedById = new Map(closed.map((panel) => [panel.id, panel]));

    // The picture is uploaded once, not on every slider move.
    if (this.printed?.source !== art.source) {
      this.printed?.texture.dispose();
      this.printed = { source: art.source, texture: textureFrom(art.source, art.width, art.height, this.renderer) };
    }
    const printed = this.printed.texture;
    const gloss = model.finish === "gloss";
    const faceMaterial = new THREE.MeshPhysicalMaterial({
      map: printed,
      roughness: gloss ? 0.38 : 0.8,
      metalness: 0,
      clearcoat: gloss ? 0.4 : 0,
      clearcoatRoughness: 0.2,
      side: THREE.FrontSide,
    });
    const backMaterial = new THREE.MeshStandardMaterial({
      color: model.inside === "kraft" ? "#b58a58" : "#f3efe6",
      roughness: 0.92,
      side: THREE.FrontSide,
    });
    const edgeMaterial = new THREE.MeshStandardMaterial({ color: BOARD_EDGE, roughness: 1 });
    const materials = [faceMaterial, backMaterial, edgeMaterial];

    for (const spec of dieline.panels) {
      if (spec.through) continue;
      const panel = posed.find((p) => p.id === spec.id)!;
      const reference = closedById.get(spec.id)!;
      const pts = panel.points.map((p) => this.upright(p));
      const refPts = reference.points.map((p) => this.upright(p));

      // The printed side's normal, from the most open corner of the polygon.
      const flat = spec.polygon;
      let best = 0;
      let bestCross = 0;
      for (let i = 0; i < flat.length; i++) {
        const a = flat[i]!;
        const b = flat[(i + 1) % flat.length]!;
        const c = flat[(i + 2) % flat.length]!;
        const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
        if (Math.abs(cross) > Math.abs(bestCross)) {
          bestCross = cross;
          best = i;
        }
      }
      const normalOf = (points: THREE.Vector3[]): THREE.Vector3 => {
        const a = points[best]!;
        const b = points[(best + 1) % points.length]!;
        const c = points[(best + 2) % points.length]!;
        const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(b)).normalize();
        // upright is a rotation, and the printed face is -z in the blank, so flip by the flat winding.
        return n.multiplyScalar(-Math.sign(bestCross));
      };
      const normal = normalOf(pts);
      const closedNormal = normalOf(refPts);

      // Each layer of board takes its own thickness-wide slot, counted inward from the outer surface.
      // A slab grows away from its printed face, so a panel whose printed side faces inward sits one board further in.
      const layer = layers.get(spec.id) ?? 0;
      const mid = refPts.reduce((sum, p) => sum.add(p), new THREE.Vector3()).multiplyScalar(1 / refPts.length);
      const facesIn = new THREE.Vector3().subVectors(centre, mid).dot(closedNormal) > 0;
      const depth = (layer + (facesIn ? 1 : 0)) * thickness;
      if (depth > 0) {
        const move = normal.clone().multiplyScalar(facesIn ? depth : -depth);
        for (const p of pts) p.add(move);
      }

      const geometry = this.slab(spec.polygon, pts, normal, thickness, art);
      const mesh = new THREE.Mesh(geometry, materials);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.copy(shift);
      this.group.add(mesh);
    }

    this.sun.castShadow = this.shadows;
    this.floor.visible = this.shadows;
    this.floor.position.y = -0.0005;
    this.aimLight();
    this.needsRender = true;
  }

  /** Fold progress that puts the lid at `open` (0 closed, 1 fully open). */
  private openProgress(open: number): (panel: { id: string }) => number {
    const lid = this.model!.template.lid;
    return (panel) => (lid && panel.id === lid.panel ? (90 - lid.openDegrees * open) / 90 : 1);
  }

  private slab(polygon: readonly (readonly number[])[], pts: THREE.Vector3[], normal: THREE.Vector3, t: number, art: Art): THREE.BufferGeometry {
    const contour = polygon.map(([x, y]) => new THREE.Vector2(x, y));
    const triangles = THREE.ShapeUtils.triangulateShape(contour, []);
    const down = normal.clone().multiplyScalar(-t);
    const bottom = pts.map((p) => p.clone().add(down));

    const position: number[] = [];
    const normals: number[] = [];
    const uv: number[] = [];
    const push = (p: THREE.Vector3, n: THREE.Vector3, u = 0, v = 0): void => {
      position.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
      uv.push(u, v);
    };
    const uvOf = (i: number): [number, number] => [(polygon[i]![0]! - art.ox) / art.mmW, 1 - (polygon[i]![1]! - art.oy) / art.mmH];

    const faceTriangle = (ids: [number, number, number], source: THREE.Vector3[], n: THREE.Vector3): void => {
      const [i, j, k] = ids;
      const cross = new THREE.Vector3().crossVectors(source[j]!.clone().sub(source[i]!), source[k]!.clone().sub(source[i]!));
      const final = cross.dot(n) >= 0 ? [i, j, k] : [i, k, j];
      for (const id of final) {
        const [u, v] = uvOf(id);
        push(source[id]!, n, u, v);
      }
    };

    for (const tri of triangles) faceTriangle(tri as [number, number, number], pts, normal);
    const topCount = position.length / 3;
    const back = normal.clone().negate();
    for (const tri of triangles) faceTriangle(tri as [number, number, number], bottom, back);
    const backCount = position.length / 3 - topCount;

    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      const a = pts[i]!;
      const b = pts[j]!;
      const edgeNormal = new THREE.Vector3().crossVectors(b.clone().sub(a), normal).normalize();
      // Point the edge away from the panel's middle.
      const mid = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
      if (edgeNormal.dot(a.clone().sub(mid)) < 0) edgeNormal.negate();
      const quad = [a, b, bottom[j]!, bottom[i]!];
      for (const [x, y, z] of [[0, 1, 2], [0, 2, 3]] as const) {
        const cross = new THREE.Vector3().crossVectors(quad[y]!.clone().sub(quad[x]!), quad[z]!.clone().sub(quad[x]!));
        for (const k of cross.dot(edgeNormal) >= 0 ? [x, y, z] : [x, z, y]) push(quad[k]!, edgeNormal);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geometry.addGroup(0, topCount, 0);
    geometry.addGroup(topCount, backCount, 1);
    geometry.addGroup(topCount + backCount, position.length / 3 - topCount - backCount, 2);
    return geometry;
  }

  private aimLight(): void {
    const r = this.radius;
    this.sun.position.set(this.center.x + r * 1.6, r * 3, this.center.z + r * 1.1);
    this.sun.target.position.set(this.center.x, 0, this.center.z);
    const cam = this.sun.shadow.camera;
    cam.left = -r * 1.8;
    cam.right = r * 1.8;
    cam.top = r * 1.8;
    cam.bottom = -r * 1.8;
    cam.near = 0.1;
    cam.far = r * 8;
    cam.updateProjectionMatrix();
    this.controls.minDistance = r * 0.6;
    this.controls.maxDistance = r * 12;
  }

  /** Moves the camera to a named viewpoint, keeping the current distance unless `frame` is set. */
  view(name: ViewName, animate = true): void {
    const az: Record<ViewName, [number, number]> = {
      front: [0, 14],
      back: [180, 14],
      left: [-90, 14],
      right: [90, 14],
      top: [0, 89],
      bottom: [0, -89],
      "three-quarter": [-38, 28],
      "three-quarter-back": [142, 28],
    };
    const [azimuth, elevation] = az[name];
    this.goTo(((azimuth + this.frontAzimuth) * Math.PI) / 180, (elevation * Math.PI) / 180, animate);
  }

  private goTo(azimuth: number, elevation: number, animate: boolean): void {
    const direction = new THREE.Vector3(
      Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      Math.cos(azimuth) * Math.cos(elevation),
    );
    const { target, distance } = this.frame(direction, this.camera.aspect, 0.86);
    const end = direction.multiplyScalar(distance).add(target);
    const start = this.camera.position.clone();
    const startTarget = this.controls.target.clone();
    const finish = (): void => {
      this.camera.position.copy(end);
      this.controls.target.copy(target);
      this.camera.lookAt(target);
      this.controls.update();
      this.needsRender = true;
    };
    if (!animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches || this.model === null) return finish();
    const begin = performance.now();
    const step = (now: number): void => {
      const k = Math.min(1, (now - begin) / 450);
      const e = k * k * (3 - 2 * k);
      // Swing around the target: blend directions, not positions, so the camera never cuts through the box.
      const a = start.clone().sub(startTarget);
      const b = end.clone().sub(target);
      const dir = a.clone().normalize().lerp(b.clone().normalize(), e).normalize();
      const len = a.length() + (b.length() - a.length()) * e;
      this.controls.target.lerpVectors(startTarget, target, e);
      this.camera.position.copy(this.controls.target).add(dir.multiplyScalar(len));
      this.camera.lookAt(this.controls.target);
      this.needsRender = true;
      if (k < 1) requestAnimationFrame(step);
      else finish();
    };
    requestAnimationFrame(step);
  }

  /** Every corner of the pack as it stands now, in scene space. */
  private vertices(): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    this.group.updateMatrixWorld(true);
    for (const child of this.group.children) {
      if (!(child instanceof THREE.Mesh)) continue;
      const position = child.geometry.getAttribute("position");
      for (let i = 0; i < position.count; i += 1) out.push(new THREE.Vector3().fromBufferAttribute(position, i).add(child.position));
    }
    return out;
  }

  /** Where to put the camera so the pack fills the frame, whatever the angle: centred and as large as fits. */
  private frame(direction: THREE.Vector3, aspect: number, fill = 0.9): { target: THREE.Vector3; distance: number } {
    const points = this.vertices();
    const target = this.center.clone();
    let distance = this.fitDistance(aspect);
    const probe = this.camera.clone();
    probe.aspect = aspect;
    probe.updateProjectionMatrix();
    const dir = direction.clone().normalize();
    for (let pass = 0; pass < 5; pass++) {
      probe.position.copy(target).addScaledVector(dir, distance);
      probe.lookAt(target);
      probe.updateMatrixWorld(true);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of points) {
        const q = p.clone().project(probe);
        minX = Math.min(minX, q.x);
        maxX = Math.max(maxX, q.x);
        minY = Math.min(minY, q.y);
        maxY = Math.max(maxY, q.y);
      }
      const halfH = Math.tan((probe.fov * Math.PI) / 360) * distance;
      const right = new THREE.Vector3().setFromMatrixColumn(probe.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(probe.matrixWorld, 1);
      target.addScaledVector(right, ((minX + maxX) / 2) * halfH * aspect).addScaledVector(up, ((minY + maxY) / 2) * halfH);
      const need = Math.max((maxX - minX) / 2, (maxY - minY) / 2) / fill;
      distance *= Math.max(0.2, need);
    }
    return { target, distance };
  }

  private fitDistance(aspect = this.camera.aspect): number {
    const vertical = (this.camera.fov * Math.PI) / 180;
    const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * aspect);
    return (this.radius / Math.sin(Math.min(vertical, horizontal) / 2)) * 0.98;
  }

  /** Where the front of the pack faces, in degrees round the vertical axis. */
  setFrontAzimuth(degrees: number): void {
    this.frontAzimuth = degrees;
  }

  setFold(value: number): void {
    this.fold = Math.min(1, Math.max(0, value));
    this.rebuild();
  }

  /** 0 closes the lid, 1 opens it fully. */
  setLidOpen(value: number): void {
    this.open = Math.min(1, Math.max(0, value));
    this.rebuild();
  }

  setShadows(on: boolean): void {
    this.shadows = on;
    this.sun.castShadow = on;
    this.floor.visible = on;
    this.needsRender = true;
  }

  setTurntable(on: boolean): void {
    this.controls.autoRotate = on;
    this.controls.autoRotateSpeed = 2.2;
    this.needsRender = true;
  }

  /** Draws the picture shown on screen into a square image of `size` pixels, framed to fit. */
  snapshot(size: number, background: "clear" | "white"): Promise<Blob | null> {
    const previousSize = new THREE.Vector2();
    this.renderer.getSize(previousSize);
    const previousRatio = this.renderer.getPixelRatio();
    const aspect = this.camera.aspect;
    const position = this.camera.position.clone();
    const target = this.controls.target.clone();

    // Keep the viewing direction, but pull back until the whole pack fits the square.
    this.camera.aspect = 1;
    this.camera.updateProjectionMatrix();
    const direction = position.clone().sub(target).normalize();
    const framed = this.frame(direction, 1, 0.9);
    this.camera.position.copy(framed.target).addScaledVector(direction, framed.distance);
    this.camera.lookAt(framed.target);

    this.renderer.setPixelRatio(1);
    this.renderer.setSize(size, size, false);
    this.renderer.setClearColor(background === "white" ? 0xffffff : 0x000000, background === "white" ? 1 : 0);
    this.renderer.render(this.scene, this.camera);
    const blob = new Promise<Blob | null>((resolve) => this.canvas.toBlob(resolve, "image/png"));

    return blob.finally(() => {
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.setPixelRatio(previousRatio);
      this.renderer.setSize(previousSize.x, previousSize.y, false);
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.camera.lookAt(target);
      this.needsRender = true;
    });
  }
}
