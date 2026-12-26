import {
  BasePlatformAdapter,
  type BalanceInfo,
  type CheckinResult,
  type UserInfo,
} from './base.js';
import { detectPlatformByUrlHint } from '../../../shared/platformIdentity.js';
import { stripTrailingSlashes } from '../urlNormalization.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const INVALID_CHECKIN_STATUS_MESSAGE = 'MengMa AI 签到状态响应无效';

type MengmaUser = {
  id?: number;
  name?: string;
  email?: string;
  balance?: number;
  role?: string;
  status?: string;
};

type MengmaMeResponse = {
  user?: MengmaUser;
  error?: string | { message?: string };
  message?: string;
};

type MengmaCheckinStatus = {
  enabled?: boolean;
  checked_today?: boolean;
  today_reward?: number;
  error?: string | { message?: string };
  message?: string;
};

type MengmaCheckinClaim = {
  reward?: number;
  balance?: number;
  checked_today?: boolean;
  error?: string | { message?: string };
  message?: string;
};

function normalizeBaseUrl(baseUrl: string): string {
  const normalized = stripTrailingSlashes(baseUrl || '');
  try {
    const parsed = new URL(normalized);
    if (/^\/checkin$/i.test(parsed.pathname)) return parsed.origin;
  } catch {}
  return normalized;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorPayload(error: unknown): Record<string, unknown> | null {
  const message = errorMessage(error);
  const start = message.indexOf('{');
  if (start < 0) return null;
  try {
    const parsed = JSON.parse(message.slice(start)) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function apiErrorMessage(payload: { error?: unknown; message?: unknown } | null): string {
  if (!payload) return '';
  const rawError = payload.error;
  if (typeof rawError === 'string' && rawError.trim()) return rawError.trim();
  if (rawError && typeof rawError === 'object' && !Array.isArray(rawError)) {
    const nested = (rawError as { message?: unknown }).message;
    if (typeof nested === 'string' && nested.trim()) return nested.trim();
  }
  const message = payload.message;
  return typeof message === 'string' ? message.trim() : '';
}

function balanceValue(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`MengMa AI 返回无效的${label}`);
  }
  return value;
}

function formatCurrency(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2);
}

export class MengmaAdapter extends BasePlatformAdapter {
  readonly platformName = 'mengma';

  async detect(url: string): Promise<boolean> {
    return detectPlatformByUrlHint(url) === this.platformName;
  }

  override async login(_baseUrl: string, _username: string, _password: string) {
    return {
      success: false as const,
      message: 'MengMa AI 登录需要网页完成 Cloudflare Turnstile 人机验证，请先在原站登录后导入 Bearer Token',
    };
  }

  override async getUserInfo(baseUrl: string, accessToken: string): Promise<UserInfo | null> {
    try {
      const user = await this.getProfile(baseUrl, accessToken);
      const name = typeof user.name === 'string' ? user.name.trim() : '';
      const email = typeof user.email === 'string' ? user.email.trim() : '';
      const username = name || email || (user.id != null ? `mengma-${user.id}` : '');
      if (!username) return null;
      return {
        username,
        displayName: name || username,
        ...(email ? { email } : {}),
      };
    } catch {
      return null;
    }
  }

  async getBalance(baseUrl: string, accessToken: string): Promise<BalanceInfo> {
    const user = await this.getProfile(baseUrl, accessToken);
    // MengMa AI records balance in CNY, not a New API USD quota.
    const balance = balanceValue(user.balance, '账户余额');
    return { balance, used: 0, quota: balance };
  }

  async checkin(baseUrl: string, accessToken: string): Promise<CheckinResult> {
    try {
      const status = await this.getCheckinStatus(baseUrl, accessToken);
      if (status.enabled === false) {
        return { success: false, message: 'MengMa AI 未开启每日签到' };
      }
      if (status.checked_today === true) {
        return { success: false, message: '今日已签到' };
      }
      if (status.checked_today !== false) {
        return { success: false, message: INVALID_CHECKIN_STATUS_MESSAGE };
      }

      const claimed = await this.fetchJson<MengmaCheckinClaim>(
        `${normalizeBaseUrl(baseUrl)}/api/user/checkin`,
        {
          method: 'POST',
          headers: this.authHeaders(accessToken),
          signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
        },
      );
      const reward = claimed?.reward;
      if (typeof reward !== 'number' || !Number.isFinite(reward) || reward < 0) {
        return { success: false, message: 'MengMa AI 返回无效的签到奖励' };
      }
      return {
        success: true,
        message: `签到成功，到账 ¥${formatCurrency(reward)}`,
        reward: `${reward} 元`,
      };
    } catch (error) {
      const payload = errorPayload(error);
      const message = apiErrorMessage(payload);
      const checkedToday = payload?.checked_today === true
        || /已经签到|已签到|already checked/i.test(message)
        || /\bHTTP 409\b/.test(errorMessage(error));
      if (checkedToday) {
        return { success: false, message: '今日已签到' };
      }
      return { success: false, message: message || errorMessage(error) };
    }
  }

  async getModels(): Promise<string[]> {
    return [];
  }

  private async getProfile(baseUrl: string, accessToken: string): Promise<MengmaUser> {
    const response = await this.fetchJson<MengmaMeResponse>(
      `${normalizeBaseUrl(baseUrl)}/api/auth/me`,
      {
        headers: this.authHeaders(accessToken),
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      },
    );
    if (!response?.user) {
      throw new Error(apiErrorMessage(response ?? null) || 'MengMa AI 账户信息响应无效');
    }
    return response.user;
  }

  private async getCheckinStatus(baseUrl: string, accessToken: string): Promise<MengmaCheckinStatus> {
    const response = await this.fetchJson<MengmaCheckinStatus>(
      `${normalizeBaseUrl(baseUrl)}/api/user/checkin`,
      {
        headers: this.authHeaders(accessToken),
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      },
    );
    if (!response || typeof response !== 'object') {
      throw new Error(INVALID_CHECKIN_STATUS_MESSAGE);
    }
    return response;
  }

  private authHeaders(accessToken: string): Record<string, string> {
    const token = accessToken.trim()
      .replace(/^authorization\s*:\s*/i, '')
      .replace(/^bearer\s+/i, '')
      .trim();
    if (!token) throw new Error('MengMa AI Bearer Token 不能为空');
    return { Authorization: `Bearer ${token}` };
  }
}
