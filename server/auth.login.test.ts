import fs from "node:fs";
import { afterAll, describe, expect, it, vi } from "vitest";

const tmp = vi.hoisted(() => {
  const nodeFs = require("node:fs") as typeof import("node:fs");
  const nodeOs = require("node:os") as typeof import("node:os");
  const nodePath = require("node:path") as typeof import("node:path");
  const dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), "booklet-auth-"));
  process.env.DATABASE_URL = nodePath.join(dir, "test.db");
  process.env.UPLOADS_DIR = nodePath.join(dir, "uploads");
  process.env.APP_PASSWORD = "correct horse battery";
  return { dir };
});

import { appRouter } from "./routers";
import { ENV } from "./_core/env";
import { sdk } from "./_core/sdk";
import { closeDb } from "./db";
import { COOKIE_NAME } from "../shared/const";

afterAll(() => {
  closeDb();
  fs.rmSync(tmp.dir, { recursive: true, force: true });
});

function caller(ip: string) {
  const cookies: Record<string, string> = {};
  const ctx = {
    user: null,
    req: { ip, protocol: "https", headers: {} } as never,
    res: { cookie: (name: string, value: string) => (cookies[name] = value) } as never,
  };
  return { api: appRouter.createCaller(ctx), cookies };
}

describe("password login", () => {
  it("reports that a password is required", async () => {
    expect(await caller("1.1.1.1").api.auth.config()).toEqual({ passwordRequired: true });
  });

  it("rejects a wrong password without setting a cookie", async () => {
    const { api, cookies } = caller("1.1.1.2");
    await expect(api.auth.login({ password: "nope" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(cookies[COOKIE_NAME]).toBeUndefined();
  });

  it("signs in with the right password and issues a valid session", async () => {
    const { api, cookies } = caller("1.1.1.3");
    await api.auth.login({ password: "correct horse battery" });
    const token = cookies[COOKIE_NAME];
    expect(token).toBeTruthy();
    expect(await sdk.verifySession(token)).toMatchObject({ openId: "dev-user-local" });
  });

  it("signs out existing sessions when the password changes", async () => {
    const { api, cookies } = caller("1.1.1.4");
    await api.auth.login({ password: "correct horse battery" });
    const token = cookies[COOKIE_NAME];
    const original = ENV.appPassword;
    ENV.appPassword = "a different password";
    try {
      expect(await sdk.verifySession(token)).toBeNull();
    } finally {
      ENV.appPassword = original;
    }
  });

  it("locks a client out after repeated failures", async () => {
    const { api } = caller("1.1.1.5");
    for (let i = 0; i < 10; i++) {
      await expect(api.auth.login({ password: "wrong" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    }
    await expect(api.auth.login({ password: "correct horse battery" })).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });
    // Other clients are unaffected.
    await expect(caller("1.1.1.6").api.auth.login({ password: "correct horse battery" })).resolves.toEqual({
      success: true,
    });
  });
});
