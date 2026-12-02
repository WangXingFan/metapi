import { fetchWithTimeout } from "../shared/fetchWithTimeout.js";
import { clearAuthSession, getAuthToken } from "./authSession.js";
import type { AccountTokenGroup } from "../shared/accountTokenGroupTypes.js";

type RequestOptions = RequestInit & {
  timeoutMs?: number;
};

function requireAuthToken(): string {
  const token = getAuthToken(localStorage);
  if (!token) {
    const hadToken = !!localStorage.getItem("auth_token");
    clearAuthSession(localStorage);
    if (
      hadToken &&
      typeof window !== "undefined" &&
      typeof window.location?.reload === "function"
    ) {
      window.location.reload();
    }
    throw new Error("Session expired");
  }
  return token;
}

async function extractResponseErrorMessage(res: Response): Promise<string> {
  let message = `HTTP ${res.status}`;
  try {
    const text = await res.text();
    if (text) {
      try {
        const json = JSON.parse(text);
        if (json?.message && typeof json.message === "string") {
          message = json.message;
        } else if (json?.error && typeof json.error === "string") {
          message = json.error;
        } else if (
          json?.error?.message &&
          typeof json.error.message === "string"
        ) {
          message = json.error.message;
        } else {
          message = `${message}: ${text.slice(0, 120)}`;
        }
      } catch {
        message = `${message}: ${text.slice(0, 120)}`;
      }
    }
  } catch {}
  return message;
}

async function fetchAuthenticatedResponse(
  url: string,
  options: RequestOptions = {},
): Promise<Response> {
  const {
    timeoutMs = 30_000,
    signal: externalSignal,
    ...fetchOptions
  } = options;
  const token = requireAuthToken();
  const headers = new Headers(fetchOptions.headers ?? {});
  headers.set("Authorization", `Bearer ${token}`);
  if (fetchOptions.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  try {
    const res = await fetchWithTimeout(url, {
      ...fetchOptions,
      signal: externalSignal,
      headers,
    }, { timeoutMs, timeoutMessage: `请求超时（${Math.max(1, Math.round(timeoutMs / 1000))}s）` });
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel();
      const hadToken = !!getAuthToken(localStorage);
      clearAuthSession(localStorage);
      if (
        hadToken &&
        typeof window !== "undefined" &&
        typeof window.location?.reload === "function"
      ) {
        window.location.reload();
      }
      throw new Error("Session expired");
    }
    return res;
  } catch (error: any) {
    if (error?.name === "AbortError") {
      if (externalSignal?.aborted) throw error;
      throw new Error(
        `请求超时（${Math.max(1, Math.round(timeoutMs / 1000))}s）`,
      );
    }
    throw error;
  }
}

async function request<T = any>(
  url: string,
  options: RequestOptions = {},
): Promise<T> {
  const res = await fetchAuthenticatedResponse(url, options);
  if (!res.ok) {
    throw new Error(await extractResponseErrorMessage(res));
  }
  return res.json() as Promise<T>;
}

function buildQueryString(
  params?: Record<string, string | number | boolean | null | undefined>,
) {
  if (!params) return "";
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    searchParams.set(key, String(value));
  }
  const serialized = searchParams.toString();
  return serialized ? `?${serialized}` : "";
}

type CheckinSettings = {
  checkinCron: string;
  checkinScheduleMode: "spread";
  checkinSpreadIntervalMinutes: number;
};

export const api = {
  // Sites
  getSites: () => request("/api/sites"),
  addSite: (data: any) =>
    request("/api/sites", { method: "POST", body: JSON.stringify(data) }),
  updateSite: (id: number, data: any) =>
    request(`/api/sites/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteSite: (id: number) => request(`/api/sites/${id}`, { method: "DELETE" }),
  detectSite: (url: string) =>
    request("/api/sites/detect", {
      method: "POST",
      body: JSON.stringify({ url }),
    }),

  // Accounts
  getAccountCredentials: (id: number) => request(`/api/accounts/${id}/credentials`) as Promise<{
    id: number;
    accessToken: string;
    apiToken: string | null;
    platformUserId: number | null;
  }>,
  getAccountsSnapshot: (options?: { refresh?: boolean }) =>
    request(
      `/api/accounts${buildQueryString(options?.refresh ? { refresh: 1 } : undefined)}`,
    ) as Promise<{
      generatedAt: string;
      accounts: any[];
      sites: any[];
    }>,
  addAccount: (data: any) =>
    request("/api/accounts", { method: "POST", body: JSON.stringify(data) }),
  loginAccount: (data: {
    siteId: number;
    username: string;
    password: string;
  }) =>
    request("/api/accounts/login", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  rebindAccountSession: (
    id: number,
    data: {
      accessToken: string;
      platformUserId?: number;
      refreshToken?: string;
      tokenExpiresAt?: number;
    },
  ) =>
    request(`/api/accounts/${id}/rebind-session`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateAccount: (id: number, data: any) =>
    request(`/api/accounts/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteAccount: (id: number) =>
    request(`/api/accounts/${id}`, { method: "DELETE" }),
  refreshBalance: (id: number) =>
    request(`/api/accounts/${id}/balance`, { method: "POST" }),
  getAccountUsage24h: (id: number, options?: { refresh?: boolean }) =>
    request(
      `/api/accounts/${id}/usage-24h${buildQueryString(options?.refresh ? { refresh: 1 } : undefined)}`,
    ) as Promise<{
      supported: boolean;
      spend: number | null;
      startAt: string | null;
      endAt: string | null;
      fetchedAt: string | null;
      cached?: boolean;
      reason?: string;
    }>,

  // Account tokens
  getAccountTokens: (accountId?: number) =>
    request(`/api/account-tokens${accountId ? `?accountId=${accountId}` : ""}`),
  addAccountToken: (data: any) =>
    request("/api/account-tokens", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateAccountToken: (id: number, data: any) =>
    request(`/api/account-tokens/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteAccountToken: (id: number, options?: { localOnly?: boolean }) =>
    request(
      `/api/account-tokens/${id}${options?.localOnly ? "?localOnly=1" : ""}`,
      { method: "DELETE" },
    ),
  getAccountTokenGroups: (accountId: number) =>
    request<{
      success: boolean;
      groups: string[];
      groupDetails?: AccountTokenGroup[];
      capabilities: { create: boolean; update: boolean; delete: boolean };
    }>(`/api/account-tokens/groups/${accountId}`),
  getAccountTokenValue: (id: number) =>
    request(`/api/account-tokens/${id}/value`),
  syncAccountTokens: (accountId: number) =>
    request(`/api/account-tokens/sync/${accountId}`, {
      method: "POST",
      timeoutMs: 45_000,
    }),

  // Check-in
  triggerSpreadCheckin: () => request("/api/checkin/trigger", { method: "POST" }),
  stopSpreadCheckin: () => request("/api/checkin/stop", { method: "POST" }),
  getCheckinStatus: () => request("/api/checkin/status"),
  triggerCheckin: (id: number) =>
    request(`/api/checkin/trigger/${id}`, { method: "POST" }),
  getCheckinLogs: (params?: string) =>
    request(`/api/checkin/logs${params ? "?" + params : ""}`),

  // Settings
  getRuntimeSettings: () => request("/api/settings/runtime"),
  updateRuntimeSettings: (data: CheckinSettings) =>
    request("/api/settings/runtime", {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  // Backups
  exportBackup: (type: "all" | "accounts" | "preferences" = "all") =>
    request(`/api/settings/backup/export?type=${encodeURIComponent(type)}`),
  importBackup: (data: any) =>
    request("/api/settings/backup/import", {
      method: "POST",
      body: JSON.stringify({ data }),
    }),
  getBackupWebdavConfig: () => request("/api/settings/backup/webdav"),
  saveBackupWebdavConfig: (data: {
    enabled: boolean;
    fileUrl: string;
    username: string;
    password?: string;
    clearPassword?: boolean;
    exportType: "all" | "accounts" | "preferences";
    autoSyncEnabled: boolean;
    autoSyncCron: string;
  }) =>
    request("/api/settings/backup/webdav", {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  exportBackupToWebdav: (type?: "all" | "accounts" | "preferences") =>
    request("/api/settings/backup/webdav/export", {
      method: "POST",
      body: JSON.stringify(type ? { type } : {}),
      timeoutMs: 60_000,
    }),
  importBackupFromWebdav: () =>
    request("/api/settings/backup/webdav/import", {
      method: "POST",
      body: JSON.stringify({}),
      timeoutMs: 60_000,
    }),
};
