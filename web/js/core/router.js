/**
 * Hash-based router for Nida-Grid role views and legal/credit pages.
 * Routes: "", "caller", "dispatcher", "crew", "credits", "privacy", "terms"
 * Supports query parameters for scoped caller tracking links: /?track=...&case=...#caller
 */

const VALID_ROUTES = new Set(["", "caller", "dispatcher", "crew", "credits", "privacy", "terms"]);

export function parseRoute(loc = window.location) {
  const rawHash = (loc.hash || "").replace(/^#\/?/, "").split("?")[0].trim().toLowerCase();
  const params = new URLSearchParams(loc.search || "");
  const track = params.get("track");
  const caseId = params.get("case");

  // If a tracking query is present without a hash, route directly to #caller
  if (!rawHash && track && caseId) {
    return { route: "caller", track, caseId };
  }
  const route = VALID_ROUTES.has(rawHash) ? rawHash : "";
  return { route, track, caseId };
}

export function navigate(route, { replace = false } = {}) {
  const clean = route ? `#${route}` : "#";
  if (replace) {
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${clean}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    window.location.hash = clean;
  }
}

export function onRouteChange(handler) {
  const listener = () => handler(parseRoute());
  window.addEventListener("hashchange", listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener("hashchange", listener);
    window.removeEventListener("popstate", listener);
  };
}
