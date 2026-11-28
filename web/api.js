import { API_ORIGIN } from "./api-origin.js";

const apiRoot = API_ORIGIN + "/api/v1";

export function voiceUrl() {
  const url = new URL(apiRoot + "/voice", location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url;
}

export class ApiError extends Error {
  constructor(message, status = 0, options) {
    super(message, options);
    this.name = "ApiError";
    this.status = status;
  }
}

let reads = new AbortController();
export function cancelReads() {
  reads.abort();
  reads = new AbortController();
}

/**
 * GET is safe to retry after a transient transport or server failure. POST
 * callers own retries and must retain an action_id where the contract has one.
 * @param {string} path Relative path below /api/v1
 * @param {string|null} [token] Scoped token
 * @param {object} [body] Contract POST payload
 */
export async function api(path, token, body) {
  if (!path.startsWith("/") || path.startsWith("//"))
    throw new TypeError("Expected an API path");
  const read = body === undefined;
  const route = read && path !== "/health" ? reads.signal : null;
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = "Bearer " + token;
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(read ? 5200 : 22000);
    try {
      const res = await fetch(apiRoot + path, {
        method: read ? "GET" : "POST",
        headers,
        body: read ? undefined : JSON.stringify(body),
        cache: "no-store",
        signal: route ? AbortSignal.any([route, timeout]) : timeout,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const message =
          typeof data?.detail === "string"
            ? data.detail
            : "Request failed. Try again.";
        throw new ApiError(message, res.status);
      }
      if (data === null)
        throw new ApiError("The server returned an unreadable response.");
      return data;
    } catch (err) {
      if (route?.aborted) throw route.reason;
      if (
        read &&
        !attempt &&
        (!err.status || err.status >= 500) &&
        navigator.onLine !== false
      ) {
        await new Promise((resolve) => setTimeout(resolve, 260));
        route?.throwIfAborted();
        continue;
      }
      if (err instanceof ApiError) throw err;
      throw new ApiError(
        navigator.onLine !== false
          ? timeout.aborted
            ? "The server took too long to reply."
            : "Connection unavailable. Try again."
          : "You are offline.",
        0,
        { cause: err },
      );
    }
  }
}

export function requestError(error, scope) {
  if (error.status === 401)
    return (
      {
        staff: "Your session expired. Sign in again.",
        tracking:
          "This tracking link has expired or is invalid. Ask the caller for a fresh link.",
        caller:
          "This ticket session expired. Open a new training report to continue.",
      }[scope] || "Incorrect ID or passcode."
    );
  if ((error.status === 403 || error.status === 404) && scope === "tracking")
    return "This tracking link does not match an available case.";
  if (error.status === 409)
    return error.message + " The latest case data is being loaded.";
  return error.message;
}

export function trackingPath(value) {
  if (typeof value !== "string" || !value.startsWith("/?")) return null;
  const link = new URL(value, location.href);
  return link.origin === location.origin &&
    link.pathname === "/" &&
    link.hash === "#caller" &&
    link.searchParams.has("track") &&
    link.searchParams.has("case")
    ? link.pathname + link.search + link.hash
    : null;
}
