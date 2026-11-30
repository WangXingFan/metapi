import {
  BasePlatformAdapter,
  type BalanceInfo,
  type CheckinResult,
  type UserInfo,
} from './base.js';
import { detectPlatformByUrlHint } from '../../../shared/platformIdentity.js';
import { stripTrailingSlashes } from '../urlNormalization.js';

const DEFAULT_TIMEOUT_MS = 30_000;

type PipiUser = {
  id?: number | string;
  nickname?: string;
};

type PipiResponse = {
  detail?: unknown;
  message?: string;
};

type PipiMeResponse = PipiResponse & {
  user?: PipiUser;
  points?: number;
  quota?: { points?: number };
};

type PipiLoginResponse = PipiResponse & {
  token?: string;
  user?: PipiUser;
};

type PipiCheckinResponse = PipiResponse & {
  ok?: boolean;
  already?: boolean;
  checkedIn?: boolean;
  grantedPoints?: number;
  checkinPoints?: number;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function responseMessage(response: PipiResponse, fallback: string): string {
  if (typeof response.detail === 'string' && response.detail.trim()) return response.detail.trim();
  if (response.detail && typeof response.detail === 'object') {
    const detail = response.detail as { message?: unknown; error?: unknown };
    if (typeof detail.message === 'string' && detail.message.trim()) return detail.message.trim();
    if (typeof detail.error === 'string' && detail.error.trim()) return detail.error.trim();
  }
  return response.message?.trim() || fallback;
}

function normalizeSessionToken(value: string): string {
  let token = String(value || '').trim();
  token = token.replace(/^authorization\s*:\s*/i, '').trim();
  token = token.replace(/^bearer\s+/i, '').trim();
  token = token.replace(/^(?:cookie|set-cookie)\s*:\s*/i, '').trim();

  const cookieMatch = token.match(/(?:^|;\s*)pipi_pc_token=([^;]+)/i);
  if (cookieMatch) {
    token = cookieMatch[1].trim();
    if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
      token = token.slice(1, -1);
    }
  }

  return token;
}

function finiteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`皮皮智绘返回无效的 ${field}`);
  }
  return value;
}

export class PipiAdapter extends BasePlatformAdapter {
  readonly platformName = 'pipi';

  async detect(url: string): Promise<boolean> {
    return detectPlatformByUrlHint(url) === this.platformName;
  }

  override async login(baseUrl: string, username: string, password: string) {
    try {
      const response = await this.fetchJson<PipiLoginResponse>(
        `${stripTrailingSlashes(baseUrl)}/api/v1/auth/account-login`,
        {
          method: 'POST',
          body: JSON.stringify({ username: username.trim(), password }),
          signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
        },
      );
      const token = response.token?.trim();
      if (!token) return { success: false, message: responseMessage(response, '皮皮智绘登录失败') };
      return { success: true, accessToken: token, username: username.trim() };
    } catch (error) {
      return { success: false, message: errorMessage(error) };
    }
  }

  override async getUserInfo(baseUrl: string, accessToken: string): Promise<UserInfo | null> {
    try {
      const profile = await this.getProfile(baseUrl, accessToken);
      const username = profile.user?.nickname?.trim()
        || (profile.user?.id != null ? `pipi-${profile.user.id}` : '');
      if (!username) return null;
      return { username, displayName: profile.user?.nickname?.trim() || username };
    } catch {
      return null;
    }
  }

  async getBalance(baseUrl: string, accessToken: string): Promise<BalanceInfo> {
    const profile = await this.getProfile(baseUrl, accessToken);
    const balance = finiteNumber(profile.points ?? profile.quota?.points, '积分');
    return { balance, used: 0, quota: balance };
  }

  async checkin(baseUrl: string, accessToken: string): Promise<CheckinResult> {
    try {
      const response = await this.fetchJson<PipiCheckinResponse>(
        `${stripTrailingSlashes(baseUrl)}/api/v1/pc/checkin`,
        {
          method: 'POST',
          body: '{}',
          headers: this.authHeaders(accessToken),
          signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
        },
      );
      const message = responseMessage(response, '皮皮智绘签到失败');

      if (response.already === true || /今日已签到|今天已经签到/.test(message)) {
        return { success: true, message: '今天已经签到' };
      }

      if (response.ok === true || response.checkedIn === true || /签到成功/.test(message)) {
        const rawReward = response.grantedPoints ?? response.checkinPoints;
        if (typeof rawReward === 'number' && Number.isFinite(rawReward) && rawReward >= 0) {
          return {
            success: true,
            message: `签到成功，获得 ${rawReward} 积分`,
            reward: `${rawReward} 积分`,
          };
        }
        return { success: true, message: message === '皮皮智绘签到失败' ? '签到成功' : message };
      }

      return { success: false, message };
    } catch (error) {
      return { success: false, message: errorMessage(error) };
    }
  }

  async getModels(): Promise<string[]> {
    return [];
  }

  private async getProfile(baseUrl: string, accessToken: string): Promise<PipiMeResponse> {
    const response = await this.fetchJson<PipiMeResponse>(
      `${stripTrailingSlashes(baseUrl)}/api/v1/pc/me`,
      {
        headers: this.authHeaders(accessToken),
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      },
    );
    if (!response.user) throw new Error(responseMessage(response, '皮皮智绘账户信息响应无效'));
    return response;
  }

  private authHeaders(accessToken: string): Record<string, string> {
    const token = normalizeSessionToken(accessToken);
    if (!token) throw new Error('皮皮智绘 Token / Cookie 不能为空');
    return { Authorization: `Bearer ${token}` };
  }
}