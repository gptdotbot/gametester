import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { expect, it } from "vitest";
import { PlaytestService } from "../../src/runner/service.js";
import { startUiServer } from "../../src/ui/server.js";
import { removeDir, tempDir } from "../helpers.js";

it("saves separate credentials and reusable models, discovers effort, and assigns two roles", async () => {
  const dir = tempDir("gqa-studio-ui-");
  const service = new PlaytestService({ dataDir: path.join(dir, "data") });
  const lookup: Array<{ path: string | undefined; authorization: string | undefined }> = [];
  const catalog = http.createServer((req, res) => {
    lookup.push({ path: req.url, authorization: req.headers.authorization });
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data: [{
      id: "fixture-model", context_length: 4096, input_modalities: ["text", "image"],
      supported_reasoning_efforts: ["low", "high"], pricing: { prompt: "0.0000001", completion: "0.0000002" },
    }] }));
  });
  await new Promise<void>(resolve => catalog.listen(0, "127.0.0.1", resolve));
  const catalogPort = (catalog.address() as { port: number }).port;
  const server = await startUiServer({ service, port: 0 });
  const browser = await chromium.launch({ headless: true, chromiumSandbox: process.env.GAMEPLAY_QA_CHROMIUM_NO_SANDBOX !== "1" });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(server.url + "/#studio");
    const connection = page.locator("#agent-connection");
    const profile = page.locator("#agent-profile");
    const roles = page.locator("#agent-roles");
    async function addConnection(name: string, slug: string, key: string) {
      await page.locator("#connection-new").click();
      await connection.locator("[name=connectionName]").fill(name);
      await connection.locator("[name=baseUrl]").fill("http://127.0.0.1:" + catalogPort + "/" + slug);
      await connection.locator("[name=apiKey]").fill(key);
      await connection.locator("button[type=submit]").click();
      await page.locator("#connection-cards .studio-card").filter({ hasText: name }).waitFor();
      expect(await connection.locator("[name=apiKey]").inputValue()).toBe("");
    }
    await addConnection("Provider A", "a", "fixture-key-a");
    await addConnection("Provider B", "b", "fixture-key-b");
    expect(lookup).toEqual([]);

    async function addProfile(name: string, provider: string, level: "low" | "high") {
      await page.locator("#profile-new").click();
      await profile.locator("[name=profileName]").fill(name);
      await profile.locator("[name=connectionId]").selectOption({ label: provider });
      await page.locator("#fetch-models").click();
      await page.locator("#models").selectOption("fixture-model");
      const thinking = profile.locator("[name=thinkingLevel]");
      expect(await thinking.locator("option").evaluateAll(options => options.map(o => (o as HTMLOptionElement).value))).toEqual(["default", "low", "high"]);
      await thinking.selectOption(level);
      await profile.locator("button[type=submit]").click();
      await page.locator("#studio-profile-cards .studio-card").filter({ hasText: name }).waitFor();
    }
    await addProfile("Standard fixture", "Provider A", "low");
    await addProfile("Helper fixture", "Provider B", "high");
    expect(lookup).toEqual([
      { path: "/a/models", authorization: "Bearer fixture-key-a" },
      { path: "/b/models", authorization: "Bearer fixture-key-b" },
    ]);
    const primary = roles.locator("[name=primary]"), helper = roles.locator("[name=helper]");
    const [standardId] = await primary.selectOption({ label: "Standard fixture" });
    expect(await helper.locator("option").filter({ hasText: "Standard fixture" }).isDisabled()).toBe(true);
    const [helperId] = await helper.selectOption({ label: "Helper fixture" });
    await roles.locator("button[type=submit]").click();
    const config = await page.request.get(server.url + "/api/agent-config").then(r => r.json());
    await expect.poll(async () => (await page.request.get(server.url + "/api/agent-config").then(r => r.json())).helperProfileId).toBe(helperId);
    expect(JSON.stringify(config)).not.toContain("fixture-key-");
    const saved = await page.request.get(server.url + "/api/agent-config").then(r => r.json());
    expect(saved).toMatchObject({
      activeProfileId: standardId, helperProfileId: helperId,
      modelProfiles: expect.arrayContaining([
        expect.objectContaining({ id: standardId, thinkingLevel: "low", contextSize: 4096 }),
        expect.objectContaining({ id: helperId, thinkingLevel: "high", contextSize: 4096 }),
      ]),
    });
    await page.reload();
    await expect.poll(() => primary.inputValue()).toBe(standardId);
    expect(await helper.inputValue()).toBe(helperId);
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.close();
    await new Promise<void>((resolve, reject) => catalog.close(error => error ? reject(error) : resolve()));
    service.close();
    removeDir(dir);
  }
}, 45_000);
