export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

/** The sign-in page, returning to the current page afterwards. */
export const getLoginUrl = (next?: string) => {
  const target =
    next ?? (typeof window !== "undefined" ? window.location.pathname + window.location.search : "/upload");
  return target && target !== "/" && !target.startsWith("/login")
    ? `/login?next=${encodeURIComponent(target)}`
    : "/login";
};
