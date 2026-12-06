import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { getLoginUrl } from "@/const";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/upload", label: "Upload" },
  { href: "/history", label: "Archive" },
];

export function PageSpinner({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="flex items-center justify-center py-32" role="status">
      <div className="text-center">
        <div className="inline-block w-12 h-12 border-2 border-black border-t-red-600 rounded-full animate-spin mb-4" />
        <p className="text-lg text-black font-bold">{label}</p>
      </div>
    </div>
  );
}

export function SignInPrompt({ message = "Sign in to continue" }: { message?: string }) {
  return (
    <div className="container py-32 text-center">
      <h1 className="text-4xl font-bold text-black mb-4">{message}</h1>
      <a href={getLoginUrl()}>
        <Button className="bg-black text-white border border-black hover:bg-gray-900 px-8 py-3 font-bold">
          Sign In
        </Button>
      </a>
    </div>
  );
}

/**
 * Page frame with the top navigation. With `requireAuth`, it shows a spinner while the
 * session loads and a sign-in prompt instead of the page when there is no session.
 */
export function AppShell({ children, requireAuth = false }: { children: ReactNode; requireAuth?: boolean }) {
  const { isAuthenticated, loading, logout, user } = useAuth();
  const [location, setLocation] = useLocation();

  let body = children;
  if (requireAuth && loading) body = <PageSpinner />;
  else if (requireAuth && !isAuthenticated) body = <SignInPrompt />;

  return (
    <div className="min-h-screen bg-white flex flex-col">
      <header className="border-b border-black">
        <div className="container py-4 flex items-center justify-between gap-4">
          <Link href="/" className="text-xl font-bold text-black flex items-center gap-3">
            <span className="inline-block w-3 h-6 bg-red-600" aria-hidden />
            Booklet Processor
          </Link>
          <nav className="flex items-center gap-1 sm:gap-4">
            {isAuthenticated &&
              NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "px-2 py-1 text-sm font-bold border-b-2",
                    location.startsWith(item.href) ? "border-red-600 text-black" : "border-transparent text-gray-700 hover:text-black"
                  )}
                >
                  {item.label}
                </Link>
              ))}
            {isAuthenticated ? (
              <button
                onClick={async () => {
                  await logout();
                  setLocation("/");
                }}
                className="px-2 py-1 text-sm text-gray-600 hover:text-black"
                title={user?.name ?? undefined}
              >
                Sign out
              </button>
            ) : (
              !loading &&
              !location.startsWith("/login") && (
                <a href={getLoginUrl()}>
                  <Button className="bg-black text-white border border-black hover:bg-gray-900 px-5 py-2 font-bold">
                    Sign In
                  </Button>
                </a>
              )
            )}
          </nav>
        </div>
      </header>
      <main className="flex-1">{body}</main>
    </div>
  );
}

export function PageTitle({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="border-b border-black">
      <div className="container py-10 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-4xl sm:text-5xl font-bold text-black mb-2">{title}</h1>
          {subtitle && <div className="text-lg text-gray-700 break-words">{subtitle}</div>}
        </div>
        {actions && <div className="flex gap-3">{actions}</div>}
      </div>
    </div>
  );
}
