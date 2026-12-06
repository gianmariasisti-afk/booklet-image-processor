import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import {
  checkPassword,
  clearLoginFailures,
  isPasswordRequired,
  loginRetryAfter,
  recordLoginFailure,
  SESSION_TTL_MS,
} from "./_core/auth";
import { sdk } from "./_core/sdk";
import { processingRouter } from "./processingRouter";

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),

    config: publicProcedure.query(() => ({ passwordRequired: isPasswordRequired() })),

    login: publicProcedure
      .input(z.object({ password: z.string().max(1000) }))
      .mutation(async ({ ctx, input }) => {
        const clientKey = ctx.req.ip ?? "unknown";
        const wait = loginRetryAfter(clientKey);
        if (wait > 0) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: `Too many attempts. Try again in ${Math.ceil(wait / 60000)} minutes.`,
          });
        }
        if (!checkPassword(input.password)) {
          recordLoginFailure(clientKey);
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Wrong password" });
        }
        clearLoginFailures(clientKey);

        const user = sdk.signInOwner();
        const token = await sdk.createSessionToken(user.openId, { name: user.name ?? "" });
        ctx.res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(ctx.req), maxAge: SESSION_TTL_MS });
        return { success: true } as const;
      }),

    logout: publicProcedure.mutation(({ ctx }) => {
      ctx.res.clearCookie(COOKIE_NAME, { ...getSessionCookieOptions(ctx.req), maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  processing: processingRouter,
});

export type AppRouter = typeof appRouter;
