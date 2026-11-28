/**
 * Single contract-aligned HTTP API client for Imdad (/api/v1).
 * Supports same-origin and split hosting, timeouts, abort on navigation,
 * safe-request (GET) retry with exponential backoff, and structured error mapping.
 */

import { uuid } from "./utils.js";
import { HTTP_API_ORIGIN } from "../../api-origin.js";

export class ApiError extends Error {
  constructor(message, { status = 0, detail = "", code = "NETWORK" } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail || message;
    this.code = code;
  }
}

export function createApiClient({ fetchImpl = globalThis.fetch?.bind(globalThis), basePath = `${HTTP_API_ORIGIN}/api/v1`, defaultTimeoutMs = 10000 } = {}) {
  let navController = new AbortController();

  function abortPendingNavigation() {
    try {
      navController.abort();
    } catch {
      // ignore
    }
    navController = new AbortController();
  }

  async function request(path, { method = "GET", token = "", body = undefined, timeoutMs = defaultTimeoutMs, signal = null, retries = undefined, binary = false } = {}) {
    const isSafe = method === "GET" || method === "HEAD";
    const navigation = navController.signal;
    const maxRetries = retries !== undefined ? retries : isSafe ? 2 : 0;
    let attempt = 0;

    while (true) {
      attempt += 1;
      const reqController = new AbortController();
      const onNavAbort = () => reqController.abort();
      const onExternalAbort = () => reqController.abort();

      if (navigation.aborted) {
        reqController.abort();
      } else {
        navigation.addEventListener("abort", onNavAbort, { once: true });
      }
      if (signal) {
        if (signal.aborted) reqController.abort();
        else signal.addEventListener("abort", onExternalAbort, { once: true });
      }

      const timer = setTimeout(() => reqController.abort("timeout"), timeoutMs);
      const startedAt = performance.now();

      try {
        const headers = {};
        if (token) headers["Authorization"] = `Bearer ${token}`;
        const audioBody = body instanceof Blob;
        if (body !== undefined) headers["Content-Type"] = audioBody ? body.type : "application/json";

        const res = await fetchImpl(`${basePath}${path}`, {
          method,
          headers,
          body: body === undefined || audioBody ? body : JSON.stringify(body),
          signal: reqController.signal,
        });

        const latencyMs = Math.round(performance.now() - startedAt);
        if (res.ok && binary && !res.headers.get("content-type")?.includes("application/json")) {
          return { data: await res.blob(), latencyMs };
        }
        let payload = null;
        try {
          payload = await res.json();
        } catch {
          payload = { detail: `HTTP ${res.status}` };
        }

        if (!res.ok) {
          const detail = payload?.detail || `HTTP ${res.status}`;
          const code =
            res.status === 401
              ? "UNAUTHORIZED"
              : res.status === 403
              ? "FORBIDDEN"
              : res.status === 404
              ? "NOT_FOUND"
              : res.status === 409
              ? "CONFLICT"
              : res.status === 422
              ? "VALIDATION"
              : "SERVER";

          // Only retry safe GET requests on 5xx transient server errors
          if (isSafe && res.status >= 500 && attempt <= maxRetries) {
            await sleep(250 * Math.pow(2, attempt - 1));
            continue;
          }
          throw new ApiError(detail, { status: res.status, detail, code });
        }

        return { data: payload, latencyMs };
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof ApiError) throw err;

        const isAbort = err?.name === "AbortError" || reqController.signal.aborted;
        const isTimeout = reqController.signal.reason === "timeout";

        if (isAbort && !isTimeout) {
          throw new ApiError("Request cancelled", { status: 0, detail: "Request cancelled", code: "ABORTED" });
        }

        if (isSafe && attempt <= maxRetries) {
          await sleep(250 * Math.pow(2, attempt - 1));
          continue;
        }

        throw new ApiError(isTimeout ? "Request timed out" : "Unable to reach server", {
          status: 0,
          detail: isTimeout ? "Request timed out. Check connection and retry." : "Server unreachable. Check connection and retry.",
          code: isTimeout ? "TIMEOUT" : "NETWORK",
        });
      } finally {
        clearTimeout(timer);
        navigation.removeEventListener("abort", onNavAbort);
        if (signal) signal.removeEventListener("abort", onExternalAbort);
      }
    }
  }

  return {
    abortPendingNavigation,

    async health(opts) {
      return request("/health", { ...opts, method: "GET" });
    },

    async signIn({ role, id, passcode }, opts) {
      return request("/session", {
        ...opts,
        method: "POST",
        body: { role, id, passcode },
      });
    },

    async createCase({ desk, pin = null, witness_pin = null, text = null, request_call = false }, opts) {
      return request("/cases", {
        ...opts,
        method: "POST",
        body: { desk, pin, witness_pin, text, ...(request_call && { request_call }) },
      });
    },

    async listCases(token, opts) {
      return request("/cases", { ...opts, method: "GET", token });
    },

    async handover(token, opts) {
      return request("/handover", { ...opts, method: "GET", token });
    },

    async getCase(caseId, token, opts) {
      return request(`/cases/${encodeURIComponent(caseId)}`, { ...opts, method: "GET", token });
    },

    async shareLocation(path, token, point, metadata = {}) {
      return request(path, { method: "POST", token, body: { point, ...metadata } });
    },

    async addPhoto(caseId, token, image) {
      return request("/cases/" + encodeURIComponent(caseId) + "/photos", { method: "POST", token, body: {image} });
    },

    async addVoiceNote(caseId, token, id, clip, opts) {
      return request("/cases/" + encodeURIComponent(caseId) + "/voice-notes/" + encodeURIComponent(id),
        { timeoutMs: 18000, ...opts, method: "POST", token, body: clip });
    },

    async caseMedia(caseId, token, kind, id, { binary = false, ...opts } = {}) {
      const path = "/cases/" + encodeURIComponent(caseId) + "/media/" + encodeURIComponent(kind) + "/" + encodeURIComponent(id);
      return request(path + (binary ? "?raw=1" : ""), { ...opts, token, binary });
    },

    async transferCase(caseId, token, desk, reason) {
      return request("/cases/" + encodeURIComponent(caseId) + "/transfer", { method: "POST", token, body: {desk, reason} });
    },

    async readbackAudio(caseId, id, token) {
      return request("/cases/" + encodeURIComponent(caseId) + "/readback/" + encodeURIComponent(id), { token });
    },

    async caseAction(caseId, token, { action, action_id = uuid(), ...fields }, opts) {
      return request(`/cases/${encodeURIComponent(caseId)}/actions`, {
        ...opts,
        method: "POST",
        token,
        body: { action, action_id, ...fields },
      });
    },

    async listUnits(token) { return request("/units", { token }); },
    async saveUnit(token, body) { return request("/units", { token, method: "POST", body }); },

    async listCrewAssignments(token, opts) {
      return request("/crew/assignments", { ...opts, method: "GET", token });
    },

    async crewAction(assignmentId, token, { action, action_id = uuid() }, opts) {
      return request(`/crew/assignments/${encodeURIComponent(assignmentId)}/actions`, {
        ...opts,
        method: "POST",
        token,
        body: { action, action_id },
      });
    },
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const api = createApiClient();
