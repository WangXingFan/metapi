import {
  BasePlatformAdapter,
  type BalanceInfo,
  type CheckinResult,
  type UserInfo,
} from './base.js';
import { detectPlatformByUrlHint } from '../../../shared/platformIdentity.js';
import { stripTrailingSlashes } from '../urlNormalization.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const SESSION_EXPIRED_MESSAGE = 'CatVideo Session Token 无效或已过期，请重新登录站点并更新 Cookie';

type CatVideoResponse = {
  authenticated?: boolean;
  success?: boolean;
  error?: string;
  detail?: string;
  message?: string;
};

type CatVideoProfile = CatVideoResponse & {
  user?: {
    id?: number;
    username?: string;
    display_name?: string;
    credits?: number;
  };
};

type CatVideoCheckinResponse = CatVideoResponse & {
  signed_today?: boolean;
  merchant?: boolean;
  credits?: number;
};

function responseMessage(response: CatVideoResponse, fallback: string): string {
  return response.error?.trim() || response.detail?.trim() || response.message?.trim() || fallback;
}

export class CatVideoAdapter extends BasePlatformAdapter {
  readonly platformName = 'catvideo';

  async detect(url: string): Promise<boolean> {
    return detectPlatformByUrlHint(url) === this.platformName;
  }

  override async login(_baseUrl: string, _username: string, _password: string) {
    return {
      success: false as const,
      message: 'CatVideo 签到账户需先通过 Linux DO 网页登录，请导入 Session / Cookie',
    };
  }

  override async getUserInfo(baseUrl: string, accessToken: string): Promise<UserInfo | null> {
    try {
      const user = await this.getProfile(baseUrl, accessToken);
      const username = user.username?.trim() || user.display_name?.trim()
        || (user.id != null ? `catvideo-${user.id}` : '');
      if (!username) return null;
      return { username, displayName: user.display_name?.trim() || username };
    } catch {
      return null;
    }
  }

  async getBalance(baseUrl: string, accessToken: string): Promise<BalanceInfo> {
    const user = await this.getProfile(baseUrl, accessToken);
    const balance = user.credits;
    if (typeof balance !== 'number' || !Number.isFinite(balance) || balance < 0) {
      throw new Error('CatVideo 返回无效的积分余额');
    }
    return { balance, used: 0, quota: balance };
  }

  async checkin(baseUrl: string, accessToken: string): Promise<CheckinResult> {
    try {
      const checkinUrl = `${stripTrailingSlashes(baseUrl)}/api/sign-in`;
      const headers = this.authHeaders(accessToken);
      const current = await this.fetchJson<CatVideoCheckinResponse>(`${checkinUrl}/status`, {
        headers,
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      });
      if (current.authenticated !== true) {
        return { success: false, message: SESSION_EXPIRED_MESSAGE };
      }
      if (current.merchant === true) {
        return { success: false, message: 'CatVideo 商户账号不支持签到' };
      }
      if (current.signed_today === true) {
        return { success: false, message: '今日已签到' };
      }

      const response = await this.fetchJson<CatVideoCheckinResponse>(checkinUrl, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      });
      if (response.signed_today === true) {
        return { success: false, message: '今日已签到' };
      }
      if (response.success !== true) {
        return { success: false, message: responseMessage(response, 'CatVideo 签到失败') };
      }
      const reward = response.credits;
      if (typeof reward === 'number' && Number.isFinite(reward) && reward >= 0) {
        return { success: true, message: `签到成功，获得 ${reward} 积分`, reward: `${reward} 积分` };
      }
      return { success: true, message: '签到成功' };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  async getModels(): Promise<string[]> {
    return [];
  }

  private async getProfile(baseUrl: string, accessToken: string): Promise<NonNullable<CatVideoProfile['user']>> {
    const response = await this.fetchJson<CatVideoProfile>(`${stripTrailingSlashes(baseUrl)}/api/me`, {
      headers: this.authHeaders(accessToken),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (response.authenticated !== true) throw new Error(SESSION_EXPIRED_MESSAGE);
    if (!response.user) throw new Error('CatVideo 账户信息响应无效');
    return response.user;
  }

  private authHeaders(accessToken: string): Record<string, string> {
    const token = accessToken.trim().replace(/^cookie\s*:\s*/i, '').trim();
    if (!token) throw new Error('CatVideo Session / Cookie 不能为空');
    return { Cookie: token.includes('=') ? token : `session=${token}` };
  }
}
