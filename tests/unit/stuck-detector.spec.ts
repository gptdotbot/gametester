import { describe, expect, it } from "vitest";
import { StuckDetector } from "../../src/policies/stuck-detector.js";
import { computeMaskedDHash } from "../../src/evidence/screenshots.js";

const H1 = "0000000000000000";
const H2 = "ffffffffffffffff";

describe("StuckDetector", () => {
  it("detects no visual change after the threshold and walks the recovery ladder", () => {
    const det = new StuckDetector({ noChangeThreshold: 3, loopThreshold: 10 });
    expect(det.record({ visualHash: H1 }, "tap:a", true).stuck).toBe(false);
    expect(det.record({ visualHash: H1 }, "tap:b", true).stuck).toBe(false);
    const third = det.record({ visualHash: H1 }, "tap:c", true);
    expect(third.stuck).toBe(true);
    expect(third.reason).toBe("no_visual_change");
    expect(third.recovery).toBe("alternative_input");

    // counters reset after recovery trigger; next stuck escalates to reload
    det.record({ visualHash: H1 }, "press:Enter", true);
    det.record({ visualHash: H1 }, "tap:d", true);
    const reload = det.record({ visualHash: H1 }, "tap:e", true);
    expect(reload.stuck).toBe(true);
    expect(reload.recovery).toBe("reload");

    det.record({ visualHash: H1 }, "reload", true);
    det.record({ visualHash: H1 }, "tap:f", true);
    const replan = det.record({ visualHash: H1 }, "tap:g", true);
    expect(replan.stuck).toBe(true);
    expect(replan.recovery).toBe("replan");
    det.record({ visualHash: H1 }, "tap:h", true);
    det.record({ visualHash: H1 }, "tap:i", true);
    expect(det.record({ visualHash: H1 }, "tap:j", true).recovery).toBe("replan");
  });

  it("skips reload when reload is not allowed", () => {
    const det = new StuckDetector({ noChangeThreshold: 1, loopThreshold: 10 });
    const first = det.record({ visualHash: H1 }, "tap:a", false);
    expect(first.recovery).toBe("alternative_input");
    const second = det.record({ visualHash: H1 }, "tap:b", false);
    expect(second.recovery).toBe("replan");
  });

  it("detects repeated identical action loops even when hash comparison triggers", () => {
    const det = new StuckDetector({ noChangeThreshold: 10, loopThreshold: 3 });
    det.record({ visualHash: H1 }, "tap:same", true);
    det.record({ visualHash: H1 }, "tap:same", true);
    const third = det.record({ visualHash: H1 }, "tap:same", true);
    expect(third.stuck).toBe(true);
    expect(third.reason).toBe("action_loop");
  });

  it("resets counters when the screen actually changes", () => {
    const det = new StuckDetector({ noChangeThreshold: 2, loopThreshold: 10 });
    det.record({ visualHash: H1 }, "tap:a", true);
    expect(det.record({ visualHash: H1 }, "tap:b", true).stuck).toBe(true);
    // recovery trigger reset stage; a visual change keeps it unstuck
    const changed = det.record({ visualHash: H2 }, "tap:c", true);
    expect(changed.stuck).toBe(false);
    expect(changed.noChangeCount).toBe(0);
  });

  it("uses the masked hash when provided (ignores animated header bands)", () => {
    const det = new StuckDetector({ noChangeThreshold: 2, loopThreshold: 10 });
    det.record({ visualHash: H1, visualHashMasked: H1 }, "tap:a", true);
    // global hash changed, masked hash identical -> still counts as no visual change
    const second = det.record({ visualHash: H2, visualHashMasked: H1 }, "tap:b", true);
    expect(second.stuck).toBe(true);
  });
});

describe("viewport-masked dHash", () => {
  it("ignores changes confined to top/bottom bands and detects center changes", () => {
    const w = 90;
    const h = 80;
    const base = new Uint8Array(w * h).fill(40);
    for (let y = 20; y < 60; y++) {
      for (let x = 10; x < 80; x++) base[y * w + x] = x < 45 ? 20 : 220;
    }
    const topChanged = new Uint8Array(base);
    for (let y = 0; y < 8; y++) topChanged.fill(250, y * w, (y + 1) * w);
    const bottomChanged = new Uint8Array(base);
    for (let y = 75; y < 80; y++) bottomChanged.fill(250, y * w, (y + 1) * w);
    const centerChanged = new Uint8Array(base);
    for (let y = 25; y < 55; y++) {
      for (let x = 15; x < 75; x++) centerChanged[y * w + x] = 200 - centerChanged[y * w + x]!;
    }

    const h0 = computeMaskedDHash(base, w, h);
    expect(computeMaskedDHash(topChanged, w, h)).toBe(h0);
    expect(computeMaskedDHash(bottomChanged, w, h)).toBe(h0);
    expect(computeMaskedDHash(centerChanged, w, h)).not.toBe(h0);
  });
});
