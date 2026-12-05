import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer } from "http";
import net from "net";
import { sql } from "drizzle-orm";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { MAX_UPLOAD_BYTES } from "@shared/const";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { assertProductionConfig, ENV } from "./env";
import { closeDb, getDb } from "../db";
import { drainQueue, resumeInterruptedUploads } from "../pipeline";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(port, () => server.close(() => resolve(true)));
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) return port;
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  assertProductionConfig();
  getDb(); // open and migrate the database before taking traffic

  const app = express();
  const server = createServer(app);

  app.disable("x-powered-by");
  // Behind a reverse proxy, trust X-Forwarded-* so secure cookies work.
  app.set("trust proxy", "loopback, linklocal, uniquelocal");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  });

  // Uploads arrive as base64 inside JSON: allow the encoded size plus headroom.
  const jsonLimit = Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 1024 * 1024;
  app.use(express.json({ limit: jsonLimit }));

  app.get("/api/health", (_req, res) => {
    try {
      getDb().run(sql`select 1`);
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  registerStorageProxy(app);
  registerOAuthRoutes(app);
  app.use("/api/trpc", createExpressMiddleware({ router: appRouter, createContext }));

  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number }).status ?? 500;
    if (status >= 500) console.error("[Server] Unhandled error:", err);
    res.status(status).json({ error: status === 413 ? "Upload too large" : "Request failed" });
  });

  // In development, step past a busy port; in production, fail loudly instead.
  const port = ENV.isProduction ? ENV.port : await findAvailablePort(ENV.port);
  if (port !== ENV.port) console.log(`Port ${ENV.port} is busy, using port ${port} instead`);

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
    const resumed = resumeInterruptedUploads();
    if (resumed) console.log(`[Processing] Resumed ${resumed} interrupted upload(s)`);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down`);
    server.close();
    // Give running jobs a moment; anything unfinished resumes on next start.
    await Promise.race([drainQueue(), new Promise((r) => setTimeout(r, 10_000))]);
    closeDb();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

startServer().catch((error) => {
  console.error(error);
  process.exit(1);
});
