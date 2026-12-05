import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzePage, describeRegion } from "./imageProcessing";
import { appRouter } from "./routers";
import { drainQueue } from "./pipeline";
import { closeDb, getDb, getUserByOpenId, upsertUser } from "./db";
import { resolveStoragePath } from "./storage";

// vi.hoisted and vi.mock below run before these imports are evaluated.

// Point the app at a throwaway database and uploads folder before any module reads ENV.
const tmp = vi.hoisted(() => {
  const nodeFs = require("node:fs") as typeof import("node:fs");
  const nodeOs = require("node:os") as typeof import("node:os");
  const nodePath = require("node:path") as typeof import("node:path");
  const dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), "booklet-test-"));
  process.env.DATABASE_URL = nodePath.join(dir, "test.db");
  process.env.UPLOADS_DIR = nodePath.join(dir, "uploads");
  return { dir };
});

vi.mock("./imageProcessing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./imageProcessing")>();
  return {
    ...actual,
    analyzePage: vi.fn(),
    describeRegion: vi.fn(),
  };
});


const mockedAnalyze = vi.mocked(analyzePage);
const mockedDescribe = vi.mocked(describeRegion);

function callerFor(openId: string) {
  upsertUser({ openId, name: openId });
  const user = getUserByOpenId(openId)!;
  return appRouter.createCaller({ user, req: {} as never, res: {} as never });
}

async function pageBase64(): Promise<string> {
  const png = await sharp({ create: { width: 600, height: 800, channels: 3, background: "#ffffff" } })
    .png()
    .toBuffer();
  return png.toString("base64");
}

const twoRegions = {
  pageText: "Figure 1. A red square.",
  tokens: 100,
  regions: [
    { x: 0.1, y: 0.1, width: 0.3, height: 0.2, type: "photo" as const, caption: "Figure 1", confidence: 0.9 },
    { x: 0.5, y: 0.5, width: 0.3, height: 0.3, type: "diagram" as const, caption: "", confidence: 0.8 },
  ],
};

beforeEach(() => {
  mockedAnalyze.mockReset();
  mockedDescribe.mockReset();
});

afterAll(() => {
  closeDb();
  fs.rmSync(tmp.dir, { recursive: true, force: true });
});

describe("processing pipeline", () => {
  it("uploads, detects, crops and describes every region", async () => {
    mockedAnalyze.mockResolvedValue(twoRegions);
    mockedDescribe.mockImplementation(async (_page, _text, _crop, region) => ({
      description: `A ${region.type}.`,
      model: "test-model",
      tokens: 42,
    }));

    const caller = callerFor("alice");
    const { uploadId } = await caller.processing.uploadBooklet({
      fileName: "../../page one.png",
      imageBase64: await pageBase64(),
      mimeType: "image/png",
    });
    await drainQueue();

    const upload = await caller.processing.getUpload({ uploadId });
    expect(upload.processingStatus).toBe("completed");
    expect(upload.totalImagesDetected).toBe(2);
    expect(upload.totalImagesProcessed).toBe(2);
    expect(upload.pageText).toBe("Figure 1. A red square.");
    expect(upload.errorMessage).toBeNull();
    expect(upload.croppedImages).toHaveLength(2);
    expect(upload.croppedImages[0].description?.description).toBe("A photo.");
    expect(upload.croppedImages[0].description?.contextSummary).toBe("Figure 1");
    expect(upload.croppedImages[0].description?.generationModel).toBe("test-model");
    expect(upload.croppedImages[0].processingStatus).toBe("described");

    // Files land in the owner's folder; the uploaded name cannot escape it.
    const userId = getUserByOpenId("alice")!.id;
    expect(upload.originalImageKey.startsWith(`${userId}/originals/`)).toBe(true);
    expect(upload.originalImageKey).not.toContain("..");
    for (const img of upload.croppedImages) {
      expect(fs.existsSync(resolveStoragePath(img.croppedImageKey))).toBe(true);
    }
  });

  it("keeps crops whose description failed and reports partial success", async () => {
    mockedAnalyze.mockResolvedValue(twoRegions);
    mockedDescribe
      .mockResolvedValueOnce({ description: "ok", model: "m", tokens: 1 })
      .mockRejectedValueOnce(new Error("rate limited"));

    const caller = callerFor("bob");
    const { uploadId } = await caller.processing.uploadBooklet({
      fileName: "p.png",
      imageBase64: await pageBase64(),
      mimeType: "image/png",
    });
    await drainQueue();

    const upload = await caller.processing.getUpload({ uploadId });
    expect(upload.processingStatus).toBe("completed");
    expect(upload.croppedImages).toHaveLength(2);
    expect(upload.croppedImages.filter((c) => c.processingStatus === "failed")).toHaveLength(1);
    expect(upload.errorMessage).toMatch(/1 of 2/);
  });

  it("marks the upload failed when page analysis fails, and retry recovers it", async () => {
    mockedAnalyze.mockRejectedValueOnce(new Error("overloaded"));
    const caller = callerFor("carol");
    const { uploadId } = await caller.processing.uploadBooklet({
      fileName: "p.png",
      imageBase64: await pageBase64(),
      mimeType: "image/png",
    });
    await drainQueue();
    expect((await caller.processing.getUpload({ uploadId })).processingStatus).toBe("failed");

    mockedAnalyze.mockResolvedValueOnce({ ...twoRegions, regions: twoRegions.regions.slice(0, 1) });
    mockedDescribe.mockResolvedValue({ description: "ok", model: "m", tokens: 1 });
    await caller.processing.retryUpload({ uploadId });
    await drainQueue();

    const upload = await caller.processing.getUpload({ uploadId });
    expect(upload.processingStatus).toBe("completed");
    expect(upload.croppedImages).toHaveLength(1);
  });

  it("rejects files that are not images", async () => {
    const caller = callerFor("dave");
    await expect(
      caller.processing.uploadBooklet({
        fileName: "fake.png",
        imageBase64: Buffer.from("hello").toString("base64"),
        mimeType: "image/png",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mockedAnalyze).not.toHaveBeenCalled();
  });
});

describe("access control", () => {
  it("hides other users' uploads and lets owners delete theirs", async () => {
    mockedAnalyze.mockResolvedValue(twoRegions);
    mockedDescribe.mockResolvedValue({ description: "ok", model: "m", tokens: 1 });

    const owner = callerFor("erin");
    const other = callerFor("frank");
    const { uploadId } = await owner.processing.uploadBooklet({
      fileName: "p.png",
      imageBase64: await pageBase64(),
      mimeType: "image/png",
    });
    await drainQueue();

    await expect(other.processing.getUpload({ uploadId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(other.processing.deleteUpload({ uploadId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await other.processing.listUploads()).toHaveLength(0);

    const upload = await owner.processing.getUpload({ uploadId });
    const keys = [upload.originalImageKey, ...upload.croppedImages.map((c) => c.croppedImageKey)];

    await owner.processing.deleteUpload({ uploadId });
    await expect(owner.processing.getUpload({ uploadId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    for (const key of keys) expect(fs.existsSync(resolveStoragePath(key))).toBe(false);
  });

  it("refuses unauthenticated calls", async () => {
    const anon = appRouter.createCaller({ user: null, req: {} as never, res: {} as never });
    await expect(anon.processing.listUploads()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

describe("schema", () => {
  it("creates every column the Drizzle schema declares", async () => {
    getDb();
    const { uploads, croppedImages, descriptions, users } = await import("../drizzle/schema");
    const { getTableConfig } = await import("drizzle-orm/sqlite-core");
    const Database = (await import("better-sqlite3")).default;
    const sqlite = new Database(path.join(tmp.dir, "test.db"), { readonly: true });
    for (const table of [users, uploads, croppedImages, descriptions]) {
      const config = getTableConfig(table);
      const actual = (sqlite.prepare(`PRAGMA table_info(${config.name})`).all() as { name: string }[]).map(
        (c) => c.name
      );
      expect(actual.sort()).toEqual(config.columns.map((c) => c.name).sort());
    }
    sqlite.close();
  });
});
