import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { ACCEPTED_MIME_TYPES, MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from "@shared/const";
import { protectedProcedure, router } from "./_core/trpc";
import {
  createUpload,
  deleteUpload,
  getCroppedImagesWithDescriptions,
  getUploadById,
  getUserUploads,
  updateUpload,
} from "./db";
import { prepareImage } from "./imageProcessing";
import { enqueueUpload, isUploadInFlight } from "./pipeline";
import { sanitizeFileName, storageDelete, storagePut } from "./storage";

// Base64 is 4 characters per 3 bytes.
const MAX_BASE64_LENGTH = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4;

function getOwnedUpload(userId: number, uploadId: number) {
  const upload = getUploadById(uploadId);
  // Same error for "missing" and "not yours", so ids of other users' uploads are not revealed.
  if (!upload || upload.userId !== userId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Upload not found" });
  }
  return upload;
}

function startProcessing(uploadId: number) {
  enqueueUpload(uploadId).catch((err) => console.error(`[Processing] Job ${uploadId} crashed:`, err));
}

export const processingRouter = router({
  uploadBooklet: protectedProcedure
    .input(
      z.object({
        fileName: z.string().trim().min(1).max(255),
        imageBase64: z.string().min(1).max(MAX_BASE64_LENGTH, `File must be under ${MAX_UPLOAD_MB} MB`),
        mimeType: z.enum(ACCEPTED_MIME_TYPES),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const imageBuffer = Buffer.from(input.imageBase64, "base64");
      if (imageBuffer.length === 0 || imageBuffer.length > MAX_UPLOAD_BYTES) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `File must be under ${MAX_UPLOAD_MB} MB` });
      }

      let prepared;
      try {
        prepared = await prepareImage(imageBuffer);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : "Unreadable image",
        });
      }

      const fileName = sanitizeFileName(input.fileName);
      const userDir = `${ctx.user.id}/originals`;
      const original = await storagePut(userDir, fileName, imageBuffer);
      const preview = await storagePut(userDir, `${fileName}.preview.jpg`, prepared.analysis);

      const uploadId = createUpload({
        userId: ctx.user.id,
        fileName: input.fileName,
        originalImageUrl: original.url,
        originalImageKey: original.key,
        previewImageUrl: preview.url,
        previewImageKey: preview.key,
        mimeType: input.mimeType,
        fileSize: imageBuffer.length,
      });

      startProcessing(uploadId);
      return { uploadId };
    }),

  getUpload: protectedProcedure
    .input(z.object({ uploadId: z.number().int().positive() }))
    .query(({ ctx, input }) => {
      const upload = getOwnedUpload(ctx.user.id, input.uploadId);
      return { ...upload, croppedImages: getCroppedImagesWithDescriptions(upload.id) };
    }),

  listUploads: protectedProcedure.query(({ ctx }) => getUserUploads(ctx.user.id)),

  retryUpload: protectedProcedure
    .input(z.object({ uploadId: z.number().int().positive() }))
    .mutation(({ ctx, input }) => {
      const upload = getOwnedUpload(ctx.user.id, input.uploadId);
      if (isUploadInFlight(upload.id)) {
        throw new TRPCError({ code: "CONFLICT", message: "This upload is already being processed" });
      }
      updateUpload(upload.id, { processingStatus: "pending", errorMessage: null });
      startProcessing(upload.id);
      return { uploadId: upload.id };
    }),

  deleteUpload: protectedProcedure
    .input(z.object({ uploadId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const upload = getOwnedUpload(ctx.user.id, input.uploadId);
      if (isUploadInFlight(upload.id)) {
        throw new TRPCError({ code: "CONFLICT", message: "Wait for processing to finish before deleting" });
      }
      await storageDelete(deleteUpload(upload.id));
      return { success: true } as const;
    }),
});
