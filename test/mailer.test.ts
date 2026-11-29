import { describe, expect, it } from "vitest";
import { generate, stackLayers, templates } from "../src/index.js";

const mailer = templates.find((t) => t.id === "mailer")!;

describe("rollover mailer", () => {
  it("builds the Pacdora reference size and folds correctly", () => {
    const { dieline, verification } = generate(mailer, { length: 315, width: 202, depth: 62, thickness: 1.5, sizeMode: "manufacture" });
    expect(verification.passed, JSON.stringify(verification.checks.filter((c) => !c.passed))).toBe(true);
    expect(dieline.thickness).toBe(1.5);
  });

  it("works for any size, thickness, size mode and opening", () => {
    const sizes = [[60, 40, 20], [40, 40, 15], [100, 100, 100], [150, 90, 35], [250, 180, 50], [400, 300, 120], [500, 120, 30], [90, 400, 80]];
    for (const [length, width, depth] of sizes)
      for (const thickness of [1, 1.5, 2.5])
        for (const sizeMode of ["inside", "outside", "manufacture"] as const)
          for (const part of ["standard", "thumb", "handle"])
            for (const lockTabs of ["0", "1", "2"]) {
              const { verification } = generate(mailer, { length: length!, width: width!, depth: depth!, thickness, sizeMode, options: { part, lockTabs } });
              expect(verification.passed, `${length}x${width}x${depth} t${thickness} ${sizeMode} ${part} ${lockTabs}: ` + JSON.stringify(verification.checks.filter((c) => !c.passed))).toBe(true);
            }
  });

  it("accepts custom flap sizes and rejects bad input", () => {
    const { verification } = generate(mailer, { length: 200, width: 150, depth: 50, thickness: 1.5, options: { innerFlap: 40, lockTabs: "0", frontFlap: 30, cornerFlap: 50 } });
    expect(verification.passed, JSON.stringify(verification.checks.filter((c) => !c.passed))).toBe(true);
    expect(() => generate(mailer, { length: 200, width: 150, depth: 5, thickness: 1.5 })).toThrow();
    expect(() => generate(mailer, { length: 200, width: 150, depth: 50, thickness: 1.5, options: { part: "x" } })).toThrow();
  });

  it("stacks flaps on top of the walls", () => {
    const { dieline } = generate(mailer, { length: 200, width: 150, depth: 50, thickness: 1.5 });
    const layers = stackLayers(dieline);
    expect(layers.get("west")).toBe(0);
    expect(layers.get("inner-west")!).toBeGreaterThan(0);
  });
});
