// Thin client for the local Python backend. The browser never talks to the
// ESP32: every hardware action is a request to this API.

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const BASE_KEY = "ecodc.apiBase";

export function apiBase(): string {
  if (typeof window === "undefined") return "";
  try {
    return (window.localStorage.getItem(BASE_KEY) ?? "").replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export function wsUrl(path: string): string {
  const base = apiBase() || window.location.origin;
  return base.replace(/^http/, "ws") + path;
}

export async function api<T>(
  path: string,
  init: { method?: string; json?: unknown; body?: FormData; timeoutMs?: number } = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 20000);
  const request: RequestInit = { method: init.method ?? "GET", signal: controller.signal };
  if (init.json !== undefined) {
    request.headers = { "Content-Type": "application/json" };
    request.body = JSON.stringify(init.json);
  } else if (init.body) {
    request.body = init.body;
  }
  let response: Response;
  try {
    response = await fetch(apiBase() + path, request);
  } catch {
    throw new ApiError(0, "server_unavailable", "The ECO-DC backend is not reachable.");
  } finally {
    clearTimeout(timer);
  }
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) {
    if (response.ok && type.includes("text/csv")) return (await response.text()) as T;
    throw new ApiError(response.status, "server_unavailable", "The ECO-DC backend is not reachable.");
  }
  const data: unknown = await response.json();
  if (!response.ok) {
    const err = (data as { error?: { code?: string; message?: string } }).error;
    throw new ApiError(
      response.status,
      err?.code ?? "error",
      err?.message ?? `Request failed (${response.status}).`,
    );
  }
  return data as T;
}
