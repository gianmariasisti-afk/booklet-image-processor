import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { cropImageRegion, fitForVision, normalizeRegions, prepareImage } from "./imageProcessing";

const box = (left: number, top: number, right: number, bottom: number, extra: Partial<{ confidence: number; type: "photo"; caption: string }> = {}) => ({
  left,
  top,
  right,
  bottom,
  type: "photo" as const,
  caption: "",
  confidence: 0.9,
  ...extra,
});

describe("fitForVision", () => {
  it("keeps images that already fit", () => {
    expect(fitForVision(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it("matches the API's documented resize results", () => {
    expect(fitForVision(1920, 1080)).toEqual({ width: 1456, height: 819 });
    expect(fitForVision(1075, 1520)).toEqual({ width: 924, height: 1307 });
  });

  it("never exceeds the token budget", () => {
    const { width, height } = fitForVision(5000, 7000);
    expect(Math.ceil(width / 28) * Math.ceil(height / 28)).toBeLessThanOrEqual(1568);
    expect(Math.max(width, height)).toBeLessThanOrEqual(1568);
  });
});

describe("normalizeRegions", () => {
  it("converts pixels to page fractions", () => {
    const [r] = normalizeRegions([box(100, 200, 300, 600)], 1000, 1000);
    expect(r).toMatchObject({ x: 0.1, y: 0.2, width: 0.2, height: 0.4, type: "photo" });
  });

  it("clamps boxes to the image and fixes swapped edges", () => {
    const [r] = normalizeRegions([box(900, 1200, -50, 500)], 1000, 1000);
    expect(r.x).toBe(0);
    expect(r.x + r.width).toBe(0.9);
    expect(r.y + r.height).toBe(1);
  });

  it("drops slivers, low-confidence and non-finite boxes", () => {
    const regions = normalizeRegions(
      [
        box(0, 0, 5, 500),
        box(0, 0, 500, 500, { confidence: 0.1 }),
        box(Number.NaN, 0, 500, 500),
        box(0, 0, 500, 500),
      ],
      1000,
      1000
    );
    expect(regions).toHaveLength(1);
  });

  it("sorts in reading order and applies the cap", () => {
    const regions = normalizeRegions(
      [box(600, 500, 900, 700), box(100, 510, 400, 700), box(100, 50, 900, 300)],
      1000,
      1000,
      2
    );
    expect(regions.map((r) => [r.x, r.y])).toEqual([
      [0.1, 0.05],
      [0.1, 0.51],
    ]);
  });
});

async function makePage(): Promise<Buffer> {
  // 1000x1400 white page with a 200x300 red block at (100, 400).
  const block = await sharp({ create: { width: 200, height: 300, channels: 3, background: "#ff0000" } }).png().toBuffer();
  return sharp({ create: { width: 1000, height: 1400, channels: 3, background: "#ffffff" } })
    .composite([{ input: block, left: 100, top: 400 }])
    .png()
    .toBuffer();
}

describe("prepareImage", () => {
  it("builds an analysis copy within vision limits", async () => {
    const prepared = await prepareImage(await makePage());
    expect(prepared.originalWidth).toBe(1000);
    expect(prepared.originalHeight).toBe(1400);
    const meta = await sharp(prepared.analysis).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(prepared.analysisWidth);
    expect(Math.ceil(prepared.analysisWidth / 28) * Math.ceil(prepared.analysisHeight / 28)).toBeLessThanOrEqual(1568);
  });

  it("rejects files that are not images", async () => {
    await expect(prepareImage(Buffer.from("not an image"))).rejects.toThrow(/not a readable/);
  });
});

describe("cropImageRegion", () => {
  it("crops the region from the full-resolution page with a little padding", async () => {
    const prepared = await prepareImage(await makePage());
    const crop = await cropImageRegion(prepared.original, 1000, 1400, {
      x: 0.1,
      y: 400 / 1400,
      width: 0.2,
      height: 300 / 1400,
    });
    const meta = await sharp(crop).metadata();
    expect(meta.width).toBeGreaterThanOrEqual(200);
    expect(meta.width).toBeLessThanOrEqual(215);
    expect(meta.height).toBeGreaterThanOrEqual(300);
    expect(meta.height).toBeLessThanOrEqual(320);
    const stats = await sharp(crop).stats();
    expect(stats.dominant.r).toBeGreaterThan(200);
    expect(stats.dominant.g).toBeLessThan(60);
  });

  it("clamps crops at the page edge", async () => {
    const prepared = await prepareImage(await makePage());
    const crop = await cropImageRegion(prepared.original, 1000, 1400, { x: 0.9, y: 0.9, width: 0.2, height: 0.2 });
    const meta = await sharp(crop).metadata();
    expect(meta.width).toBeLessThanOrEqual(110);
  });
});
