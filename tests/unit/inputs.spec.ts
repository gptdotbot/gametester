import type { CDPSession, Page } from "playwright";
import { describe, expect, it } from "vitest";
import { DesktopInput } from "../../src/drivers/chromium/input-desktop.js";
import { TouchCdpInput } from "../../src/drivers/chromium/input-touch-cdp.js";

interface FakePage {
  page: Page;
  mouseCalls: string[];
  keyCalls: string[];
  tapCalls: Array<{ x: number; y: number }>;
}

function fakePage(): FakePage {
  const mouseCalls: string[] = [];
  const keyCalls: string[] = [];
  const tapCalls: Array<{ x: number; y: number }> = [];
  const page = {
    mouse: {
      move: async (x: number, y: number) => {
        mouseCalls.push(`move:${Math.round(x)},${Math.round(y)}`);
      },
      down: async () => {
        mouseCalls.push("down");
      },
      up: async () => {
        mouseCalls.push("up");
      },
    },
    keyboard: {
      down: async (key: string) => {
        keyCalls.push(`down:${key}`);
      },
      up: async (key: string) => {
        keyCalls.push(`up:${key}`);
      },
    },
    touchscreen: {
      tap: async (x: number, y: number) => {
        tapCalls.push({ x, y });
      },
    },
  } as unknown as Page;
  return { page, mouseCalls, keyCalls, tapCalls };
}

function fakeCdp(): { cdp: CDPSession; calls: Array<{ type: string; points: Array<{ x: number; y: number }> }> } {
  const calls: Array<{ type: string; points: Array<{ x: number; y: number }> }> = [];
  const cdp = {
    send: async (method: string, params: Record<string, unknown>) => {
      if (method !== "Input.dispatchTouchEvent") throw new Error(`unexpected CDP method ${method}`);
      const points = (params["touchPoints"] as Array<{ x: number; y: number }>) ?? [];
      calls.push({
        type: String(params["type"]),
        points: points.map((p) => ({ x: p.x, y: p.y })),
      });
    },
  } as unknown as CDPSession;
  return { cdp, calls };
}

describe("DesktopInput release guarantees", () => {
  it("releases held keys when a press is aborted", async () => {
    const fake = fakePage();
    const input = new DesktopInput(fake.page);
    const controller = new AbortController();
    const promise = input.press("ArrowRight", 1000, controller.signal);
    setTimeout(() => controller.abort(), 40);
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(fake.keyCalls[0]).toBe("down:ArrowRight");
    expect(fake.keyCalls[fake.keyCalls.length - 1]).toBe("up:ArrowRight");
    await input.release();
  });

  it("releases the mouse button when a drag is aborted", async () => {
    const fake = fakePage();
    const input = new DesktopInput(fake.page);
    const controller = new AbortController();
    const promise = input.drag({ x: 10, y: 10 }, { x: 200, y: 200 }, 2000, controller.signal);
    setTimeout(() => controller.abort(), 50);
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(fake.mouseCalls[0]).toContain("move:");
    expect(fake.mouseCalls).toContain("down");
    expect(fake.mouseCalls[fake.mouseCalls.length - 1]).toBe("up");
  });

  it("maps whitelisted keys to Playwright key names", async () => {
    const fake = fakePage();
    const input = new DesktopInput(fake.page);
    await input.press("KeyW", 20);
    expect(fake.keyCalls).toEqual(["down:w", "up:w"]);
    await input.press("Digit1", 20);
    expect(fake.keyCalls).toEqual(["down:w", "up:w", "down:1", "up:1"]);
  });
});

describe("TouchCdpInput sequences", () => {
  it("taps through page.touchscreen", async () => {
    const fake = fakePage();
    const { cdp } = fakeCdp();
    const input = new TouchCdpInput(fake.page, cdp);
    await input.tap({ x: 100, y: 200 });
    expect(fake.tapCalls).toEqual([{ x: 100, y: 200 }]);
  });

  it("dispatches touchStart -> interpolated touchMove -> touchEnd", async () => {
    const fake = fakePage();
    const { cdp, calls } = fakeCdp();
    const input = new TouchCdpInput(fake.page, cdp);
    await input.drag({ x: 0, y: 0 }, { x: 100, y: 0 }, 80);
    expect(calls[0]!.type).toBe("touchStart");
    expect(calls[0]!.points).toHaveLength(1);
    expect(calls[calls.length - 1]!.type).toBe("touchEnd");
    expect(calls[calls.length - 1]!.points).toHaveLength(0);
    const moves = calls.filter((c) => c.type === "touchMove");
    expect(moves.length).toBeGreaterThanOrEqual(4);
    const xs = moves.map((m) => m.points[0]!.x);
    for (let i = 1; i < xs.length; i++) expect(xs[i]!).toBeGreaterThanOrEqual(xs[i - 1]!);
    expect(xs[xs.length - 1]).toBeCloseTo(100, 5);
  });

  it("dispatches touchCancel when a drag is aborted", async () => {
    const fake = fakePage();
    const { cdp, calls } = fakeCdp();
    const input = new TouchCdpInput(fake.page, cdp);
    const controller = new AbortController();
    const promise = input.drag({ x: 0, y: 0 }, { x: 300, y: 300 }, 2000, controller.signal);
    setTimeout(() => controller.abort(), 60);
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(calls[0]!.type).toBe("touchStart");
    expect(calls[calls.length - 1]!.type).toBe("touchCancel");
    expect(calls[calls.length - 1]!.points).toEqual([]);
    expect(calls.some((c) => c.type === "touchEnd")).toBe(false);
  });

  it("cancels the touch sequence when a touchMove dispatch fails (no stuck touch)", async () => {
    const fake = fakePage();
    const calls: string[] = [];
    let moveCount = 0;
    const cdp = {
      send: async (_method: string, params: Record<string, unknown>) => {
        const type = String(params["type"]);
        calls.push(type);
        if (type === "touchMove" && ++moveCount === 2) throw new Error("CDP disconnected");
      },
    } as unknown as CDPSession;
    const input = new TouchCdpInput(fake.page, cdp);
    await expect(input.drag({ x: 0, y: 0 }, { x: 100, y: 0 }, 80)).rejects.toThrow("CDP disconnected");
    expect(calls[0]).toBe("touchStart");
    expect(calls[calls.length - 1]).toBe("touchCancel");
    expect(calls).not.toContain("touchEnd");
    // Already cancelled in the failure path: release() must not dispatch again.
    const before = calls.length;
    await input.release();
    expect(calls.length).toBe(before);
  });

  it("cancels the touch sequence when touchEnd fails", async () => {
    const fake = fakePage();
    const calls: string[] = [];
    const cdp = {
      send: async (_method: string, params: Record<string, unknown>) => {
        const type = String(params["type"]);
        calls.push(type);
        if (type === "touchEnd") throw new Error("touchEnd failed");
      },
    } as unknown as CDPSession;
    const input = new TouchCdpInput(fake.page, cdp);
    await expect(input.drag({ x: 0, y: 0 }, { x: 10, y: 0 }, 40)).rejects.toThrow("touchEnd failed");
    expect(calls[calls.length - 1]).toBe("touchCancel");
  });

  it("cancels touch state when page.touchscreen.tap fails", async () => {
    const fake = fakePage();
    fake.page.touchscreen.tap = async () => {
      throw new Error("tap failed");
    };
    const { cdp, calls } = fakeCdp();
    const input = new TouchCdpInput(fake.page, cdp);
    await expect(input.tap({ x: 10, y: 10 })).rejects.toThrow("tap failed");
    expect(calls.map((c) => c.type)).toEqual(["touchCancel"]);
  });

  it("starts a clean sequence after a failed drag", async () => {
    const fake = fakePage();
    const calls: string[] = [];
    let failMove = true;
    const cdp = {
      send: async (_method: string, params: Record<string, unknown>) => {
        const type = String(params["type"]);
        calls.push(type);
        if (type === "touchMove" && failMove) {
          failMove = false;
          throw new Error("transient failure");
        }
      },
    } as unknown as CDPSession;
    const input = new TouchCdpInput(fake.page, cdp);
    await expect(input.drag({ x: 0, y: 0 }, { x: 50, y: 0 }, 40)).rejects.toThrow("transient failure");
    calls.length = 0;
    await input.drag({ x: 0, y: 0 }, { x: 50, y: 0 }, 40);
    expect(calls[0]).toBe("touchStart");
    expect(calls[calls.length - 1]).toBe("touchEnd");
  });
});
