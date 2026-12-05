import type { Express, NextFunction, Request, Response } from "express";
import fs from "node:fs";
import { isFileUrlOwnedBy } from "../db";
import { resolveStoragePath, UPLOADS_URL_PREFIX } from "../storage";
import { sdk } from "./sdk";

/**
 * Serves stored images to their owner only. New files live under `<userId>/...`;
 * files from earlier versions are matched against the database instead.
 */
export function registerStorageProxy(app: Express) {
  app.get(`${UPLOADS_URL_PREFIX}*`, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) return res.status(401).end();

      const key = decodeURIComponent(req.path.slice(UPLOADS_URL_PREFIX.length));
      let filePath: string;
      try {
        filePath = resolveStoragePath(key);
      } catch {
        return res.status(404).end();
      }

      const ownedByPath = key.split("/")[0] === String(user.id);
      if (!ownedByPath && !isFileUrlOwnedBy(user.id, `${UPLOADS_URL_PREFIX}${key}`)) {
        return res.status(404).end();
      }
      if (!fs.existsSync(filePath)) return res.status(404).end();

      res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.sendFile(filePath);
    } catch (error) {
      next(error);
    }
  });
}
