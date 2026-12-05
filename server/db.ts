import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import {
  croppedImages,
  descriptions,
  uploads,
  users,
  type InsertUser,
  type ProcessingStatus,
  type Upload,
} from "../drizzle/schema";
import { ENV } from "./_core/env";

type Db = ReturnType<typeof drizzle>;

let _sqlite: Database.Database | null = null;
let _db: Db | null = null;

export function getDb(): Db {
  if (!_db) {
    const dbPath = ENV.databaseUrl;
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    _sqlite = new Database(dbPath);
    _sqlite.pragma("journal_mode = WAL");
    _sqlite.pragma("busy_timeout = 5000");
    _sqlite.pragma("foreign_keys = ON");
    ensureSchema(_sqlite);
    _db = drizzle(_sqlite);
  }
  return _db;
}

export function closeDb() {
  _sqlite?.close();
  _sqlite = null;
  _db = null;
}

/**
 * Creates missing tables, columns and indexes. Idempotent, so it upgrades databases
 * created by earlier versions in place. Mirror any change here in drizzle/schema.ts.
 */
function ensureSchema(sqlite: Database.Database) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      openId TEXT NOT NULL UNIQUE,
      name TEXT,
      email TEXT,
      loginMethod TEXT,
      role TEXT NOT NULL DEFAULT 'user',
      createdAt INTEGER NOT NULL DEFAULT (unixepoch()),
      updatedAt INTEGER NOT NULL DEFAULT (unixepoch()),
      lastSignedIn INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS uploads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL,
      fileName TEXT NOT NULL,
      originalImageUrl TEXT NOT NULL,
      originalImageKey TEXT NOT NULL,
      mimeType TEXT NOT NULL,
      fileSize INTEGER NOT NULL,
      processingStatus TEXT NOT NULL DEFAULT 'pending',
      totalImagesDetected INTEGER DEFAULT 0,
      totalImagesProcessed INTEGER DEFAULT 0,
      errorMessage TEXT,
      createdAt INTEGER NOT NULL DEFAULT (unixepoch()),
      updatedAt INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS cropped_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uploadId INTEGER NOT NULL,
      croppedImageUrl TEXT NOT NULL,
      croppedImageKey TEXT NOT NULL,
      detectionConfidence TEXT NOT NULL,
      regionCoordinates TEXT NOT NULL,
      imageType TEXT NOT NULL,
      processingStatus TEXT NOT NULL DEFAULT 'detected',
      createdAt INTEGER NOT NULL DEFAULT (unixepoch()),
      updatedAt INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS descriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      croppedImageId INTEGER NOT NULL,
      uploadId INTEGER NOT NULL,
      description TEXT NOT NULL,
      contextSummary TEXT,
      generationModel TEXT,
      generationTokens INTEGER DEFAULT 0,
      createdAt INTEGER NOT NULL DEFAULT (unixepoch()),
      updatedAt INTEGER NOT NULL DEFAULT (unixepoch())
    );
  `);

  const addColumn = (table: string, column: string, type: string) => {
    const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!columns.some((c) => c.name === column)) {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  };
  addColumn("uploads", "previewImageUrl", "TEXT");
  addColumn("uploads", "previewImageKey", "TEXT");
  addColumn("uploads", "pageText", "TEXT");

  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS uploads_user_created_idx ON uploads (userId, createdAt);
    CREATE INDEX IF NOT EXISTS cropped_images_upload_idx ON cropped_images (uploadId);
    CREATE INDEX IF NOT EXISTS descriptions_cropped_image_idx ON descriptions (croppedImageId);
    CREATE INDEX IF NOT EXISTS descriptions_upload_idx ON descriptions (uploadId);
  `);
}

// --- users -----------------------------------------------------------------

export function upsertUser(user: InsertUser): void {
  if (!user.openId) throw new Error("User openId is required");
  const now = new Date();
  getDb()
    .insert(users)
    .values({
      openId: user.openId,
      name: user.name ?? null,
      email: user.email ?? null,
      loginMethod: user.loginMethod ?? null,
      role: user.role ?? "user",
      lastSignedIn: user.lastSignedIn ?? now,
    })
    .onConflictDoUpdate({
      target: users.openId,
      set: {
        updatedAt: now,
        lastSignedIn: user.lastSignedIn ?? now,
        ...(user.name !== undefined && { name: user.name }),
        ...(user.email !== undefined && { email: user.email }),
        ...(user.loginMethod !== undefined && { loginMethod: user.loginMethod }),
        ...(user.role !== undefined && { role: user.role }),
      },
    })
    .run();
}

export function getUserByOpenId(openId: string) {
  return getDb().select().from(users).where(eq(users.openId, openId)).get();
}

// --- uploads ---------------------------------------------------------------

export function createUpload(data: {
  userId: number;
  fileName: string;
  originalImageUrl: string;
  originalImageKey: string;
  previewImageUrl: string;
  previewImageKey: string;
  mimeType: string;
  fileSize: number;
}): number {
  const result = getDb().insert(uploads).values(data).run();
  return Number(result.lastInsertRowid);
}

export function getUploadById(uploadId: number): Upload | undefined {
  return getDb().select().from(uploads).where(eq(uploads.id, uploadId)).get();
}

export function getUserUploads(userId: number) {
  return getDb()
    .select({
      id: uploads.id,
      fileName: uploads.fileName,
      previewImageUrl: uploads.previewImageUrl,
      originalImageUrl: uploads.originalImageUrl,
      processingStatus: uploads.processingStatus,
      totalImagesDetected: uploads.totalImagesDetected,
      totalImagesProcessed: uploads.totalImagesProcessed,
      errorMessage: uploads.errorMessage,
      createdAt: uploads.createdAt,
    })
    .from(uploads)
    .where(eq(uploads.userId, userId))
    .orderBy(desc(uploads.createdAt), desc(uploads.id))
    .all();
}

export function getUploadIdsByStatus(statuses: ProcessingStatus[]): number[] {
  return getDb()
    .select({ id: uploads.id })
    .from(uploads)
    .where(inArray(uploads.processingStatus, statuses))
    .orderBy(asc(uploads.id))
    .all()
    .map((row) => row.id);
}

export function updateUpload(
  uploadId: number,
  updates: Partial<
    Pick<
      Upload,
      "processingStatus" | "totalImagesDetected" | "totalImagesProcessed" | "errorMessage" | "pageText"
    >
  >
) {
  getDb()
    .update(uploads)
    .set({ ...updates, updatedAt: new Date() })
    .where(eq(uploads.id, uploadId))
    .run();
}

export function incrementImagesProcessed(uploadId: number) {
  getDb()
    .update(uploads)
    .set({
      totalImagesProcessed: sql`coalesce(${uploads.totalImagesProcessed}, 0) + 1`,
      updatedAt: new Date(),
    })
    .where(eq(uploads.id, uploadId))
    .run();
}

// --- crops and descriptions --------------------------------------------------

export function createCroppedImage(data: {
  uploadId: number;
  croppedImageUrl: string;
  croppedImageKey: string;
  detectionConfidence: string;
  regionCoordinates: { x: number; y: number; width: number; height: number };
  imageType: string;
}): number {
  const result = getDb()
    .insert(croppedImages)
    .values({ ...data, processingStatus: "cropped" })
    .run();
  return Number(result.lastInsertRowid);
}

export function updateCroppedImageStatus(
  croppedImageId: number,
  status: "detected" | "cropped" | "described" | "failed"
) {
  getDb()
    .update(croppedImages)
    .set({ processingStatus: status, updatedAt: new Date() })
    .where(eq(croppedImages.id, croppedImageId))
    .run();
}

export function createDescription(data: {
  croppedImageId: number;
  uploadId: number;
  description: string;
  contextSummary?: string | null;
  generationModel?: string;
  generationTokens?: number;
}): number {
  const result = getDb().insert(descriptions).values(data).run();
  return Number(result.lastInsertRowid);
}

/** Crops of an upload with their description, in one query. */
export function getCroppedImagesWithDescriptions(uploadId: number) {
  const rows = getDb()
    .select({ image: croppedImages, description: descriptions })
    .from(croppedImages)
    .leftJoin(descriptions, eq(descriptions.croppedImageId, croppedImages.id))
    .where(eq(croppedImages.uploadId, uploadId))
    .orderBy(asc(croppedImages.id), asc(descriptions.id))
    .all();

  // Keep the first description per crop (older data could hold more than one).
  const byId = new Map<number, (typeof rows)[number]["image"] & { description: (typeof rows)[number]["description"] }>();
  for (const row of rows) {
    if (!byId.has(row.image.id)) byId.set(row.image.id, { ...row.image, description: row.description });
  }
  return Array.from(byId.values());
}

/** Removes an upload's crops and descriptions; returns the storage keys of the removed crops. */
export function deleteUploadResults(uploadId: number): string[] {
  const db = getDb();
  return db.transaction((tx) => {
    const keys = tx
      .select({ key: croppedImages.croppedImageKey })
      .from(croppedImages)
      .where(eq(croppedImages.uploadId, uploadId))
      .all()
      .map((r) => r.key);
    tx.delete(descriptions).where(eq(descriptions.uploadId, uploadId)).run();
    tx.delete(croppedImages).where(eq(croppedImages.uploadId, uploadId)).run();
    return keys;
  });
}

/** Removes an upload and everything derived from it; returns every storage key to delete. */
export function deleteUpload(uploadId: number): string[] {
  const upload = getUploadById(uploadId);
  if (!upload) return [];
  const cropKeys = deleteUploadResults(uploadId);
  getDb().delete(uploads).where(eq(uploads.id, uploadId)).run();
  return [upload.originalImageKey, upload.previewImageKey, ...cropKeys].filter(
    (k): k is string => Boolean(k)
  );
}

/** Whether a stored file URL belongs to one of the user's uploads (for files saved before per-user folders). */
export function isFileUrlOwnedBy(userId: number, url: string): boolean {
  const viaUpload = getDb()
    .select({ id: uploads.id })
    .from(uploads)
    .where(
      and(
        eq(uploads.userId, userId),
        or(eq(uploads.originalImageUrl, url), eq(uploads.previewImageUrl, url))
      )
    )
    .get();
  if (viaUpload) return true;

  const viaCrop = getDb()
    .select({ id: croppedImages.id })
    .from(croppedImages)
    .innerJoin(uploads, eq(uploads.id, croppedImages.uploadId))
    .where(and(eq(uploads.userId, userId), eq(croppedImages.croppedImageUrl, url)))
    .get();
  return Boolean(viaCrop);
}
