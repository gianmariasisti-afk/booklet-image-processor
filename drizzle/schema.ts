import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { relations, sql } from "drizzle-orm";

// The runtime creates and migrates these tables in server/db.ts (ensureSchema).
// Keep both in step; server/db.test.ts fails when they drift.

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  openId: text("openId").notNull().unique(),
  name: text("name"),
  email: text("email"),
  loginMethod: text("loginMethod"),
  role: text("role", { enum: ["user", "admin"] }).default("user").notNull(),
  createdAt: integer("createdAt", { mode: "timestamp" }).default(sql`(unixepoch())`).notNull(),
  updatedAt: integer("updatedAt", { mode: "timestamp" }).default(sql`(unixepoch())`).notNull(),
  lastSignedIn: integer("lastSignedIn", { mode: "timestamp" }).default(sql`(unixepoch())`).notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

export const PROCESSING_STATUSES = ["pending", "processing", "completed", "failed"] as const;
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];

export const uploads = sqliteTable(
  "uploads",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("userId").notNull(),
    fileName: text("fileName").notNull(),
    originalImageUrl: text("originalImageUrl").notNull(),
    originalImageKey: text("originalImageKey").notNull(),
    previewImageUrl: text("previewImageUrl"),
    previewImageKey: text("previewImageKey"),
    mimeType: text("mimeType").notNull(),
    fileSize: integer("fileSize").notNull(),
    processingStatus: text("processingStatus", { enum: PROCESSING_STATUSES }).default("pending").notNull(),
    totalImagesDetected: integer("totalImagesDetected").default(0),
    totalImagesProcessed: integer("totalImagesProcessed").default(0),
    pageText: text("pageText"),
    errorMessage: text("errorMessage"),
    createdAt: integer("createdAt", { mode: "timestamp" }).default(sql`(unixepoch())`).notNull(),
    updatedAt: integer("updatedAt", { mode: "timestamp" }).default(sql`(unixepoch())`).notNull(),
  },
  (t) => [index("uploads_user_created_idx").on(t.userId, t.createdAt)]
);

export type Upload = typeof uploads.$inferSelect;
export type InsertUpload = typeof uploads.$inferInsert;

export const CROP_STATUSES = ["detected", "cropped", "described", "failed"] as const;

export const croppedImages = sqliteTable(
  "cropped_images",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    uploadId: integer("uploadId").notNull(),
    croppedImageUrl: text("croppedImageUrl").notNull(),
    croppedImageKey: text("croppedImageKey").notNull(),
    detectionConfidence: text("detectionConfidence").notNull(),
    regionCoordinates: text("regionCoordinates", { mode: "json" })
      .$type<{ x: number; y: number; width: number; height: number }>()
      .notNull(),
    imageType: text("imageType").notNull(),
    processingStatus: text("processingStatus", { enum: CROP_STATUSES }).default("detected").notNull(),
    createdAt: integer("createdAt", { mode: "timestamp" }).default(sql`(unixepoch())`).notNull(),
    updatedAt: integer("updatedAt", { mode: "timestamp" }).default(sql`(unixepoch())`).notNull(),
  },
  (t) => [index("cropped_images_upload_idx").on(t.uploadId)]
);

export type CroppedImage = typeof croppedImages.$inferSelect;
export type InsertCroppedImage = typeof croppedImages.$inferInsert;

export const descriptions = sqliteTable(
  "descriptions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    croppedImageId: integer("croppedImageId").notNull(),
    uploadId: integer("uploadId").notNull(),
    description: text("description").notNull(),
    /** The caption printed next to the visual on the page, when there is one. */
    contextSummary: text("contextSummary"),
    generationModel: text("generationModel"),
    generationTokens: integer("generationTokens").default(0),
    createdAt: integer("createdAt", { mode: "timestamp" }).default(sql`(unixepoch())`).notNull(),
    updatedAt: integer("updatedAt", { mode: "timestamp" }).default(sql`(unixepoch())`).notNull(),
  },
  (t) => [
    index("descriptions_cropped_image_idx").on(t.croppedImageId),
    index("descriptions_upload_idx").on(t.uploadId),
  ]
);

export type Description = typeof descriptions.$inferSelect;
export type InsertDescription = typeof descriptions.$inferInsert;

export const uploadsRelations = relations(uploads, ({ many }) => ({
  croppedImages: many(croppedImages),
  descriptions: many(descriptions),
}));

export const croppedImagesRelations = relations(croppedImages, ({ one, many }) => ({
  upload: one(uploads, { fields: [croppedImages.uploadId], references: [uploads.id] }),
  description: many(descriptions),
}));

export const descriptionsRelations = relations(descriptions, ({ one }) => ({
  upload: one(uploads, { fields: [descriptions.uploadId], references: [uploads.id] }),
  croppedImage: one(croppedImages, {
    fields: [descriptions.croppedImageId],
    references: [croppedImages.id],
  }),
}));
