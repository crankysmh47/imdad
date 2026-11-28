/**
 * Hash-based router for Nida-Grid role views and legal/credit pages.
 * Routes: "", "caller" (alias "civilian"), "dispatcher" (alias "rescue"), "crew", "credits", "privacy", "terms"
 * Supports query parameters for scoped caller tracking links: /?track=...&case=...#caller
 */

const VALID_ROUTES = new Set(["", "caller", "dispatcher", "crew", "credits", "privacy", "terms"]);

const ALIASES = {
  civilian: "caller",
  report: "caller",
  ticket: "caller",
  rescue: "dispatcher",
  staff: "dispatcher",
  queue: "dispatcher",
  desk: "dispatcher",
};

export function parseRoute(loc = window.location) {
  const rawHash = (loc.hash || "").replace(/^#\/?/, "").split("?")[0].trim().toLowerCase();
  const legacyRoute = rawHash.split("/")[0];
  const normalized = ALIASES[legacyRoute] || rawHash;
  const params = new URLSearchParams(loc.search || "");
  const track = params.get("track");
  const caseId = params.get("case");

  if (!normalized && track && caseId) {
    return { route: "caller", track, caseId };
  }
  const route = VALID_ROUTES.has(normalized) ? normalized : "";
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
