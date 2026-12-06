import { useState, type FormEvent } from "react";
import { useLocation, useSearch } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/AppShell";

/** Only allow redirects to paths inside this app. */
function safeNext(raw: string | null): string {
  return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/upload";
}

export default function Login() {
  const [, setLocation] = useLocation();
  const next = safeNext(new URLSearchParams(useSearch()).get("next"));
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const utils = trpc.useUtils();
  const config = trpc.auth.config.useQuery();
  const login = trpc.auth.login.useMutation({
    onSuccess: async () => {
      await utils.auth.me.invalidate();
      setLocation(next);
    },
    onError: (err) => {
      setError(err.message);
      setPassword("");
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    login.mutate({ password });
  };

  const passwordRequired = config.data?.passwordRequired ?? true;

  return (
    <AppShell>
      <div className="container py-24">
        <form onSubmit={submit} className="max-w-sm mx-auto border-2 border-black p-8">
          <div className="inline-block w-4 h-10 bg-red-600 mb-6" aria-hidden />
          <h1 className="text-3xl font-bold text-black mb-6">Sign in</h1>
          <label htmlFor="password" className="block text-sm font-bold text-black mb-2 uppercase">
            Password
          </label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            autoFocus
            required={passwordRequired}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full border-2 border-black px-3 py-2 mb-4 focus:outline-none focus:border-red-600"
          />
          {!passwordRequired && (
            <p className="text-sm text-gray-600 mb-4">
              No APP_PASSWORD is set, so any password works. Set one before putting the app online.
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-600 font-bold mb-4">
              {error}
            </p>
          )}
          <Button
            type="submit"
            disabled={login.isPending}
            className="w-full bg-black text-white border border-black hover:bg-gray-900 py-3 font-bold"
          >
            {login.isPending ? "Signing in..." : "Sign In"}
          </Button>
        </form>
      </div>
    </AppShell>
  );
}
