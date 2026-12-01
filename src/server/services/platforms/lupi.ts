import {
  BasePlatformAdapter,
  type BalanceInfo,
  type CheckinResult,
  type UserInfo,
} from './base.js';
import { detectPlatformByUrlHint } from '../../../shared/platformIdentity.js';
import { stripTrailingSlashes } from '../urlNormalization.js';

const DEFAULT_TIMEOUT_MS = 30_000;

type LupiProfile = {
  id: string;
  username: string;
  name?: string;
  points: number;
};

type LupiCheckinResponse = {
  awarded?: boolean;
  reward?: number;
  checked_in_today?: boolean;
  message?: string;
  detail?: string;
};

function pointsValue(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`噜皮生图返回无效的${field}`);
  }
  return value;
}

export class LupiAdapter extends BasePlatformAdapter {
  readonly platformName = 'lupi';

  async detect(url: string): Promise<boolean> {
    return detectPlatformByUrlHint(url) === this.platformName;
  }

  override async login(_baseUrl: string, _username: string, _password: string) {
    return {
      success: false as const,
      message: '请先在噜皮生图使用 Linux DO 或站内账号登录，再导入 Session / Cookie',
    };
  }

  override async getUserInfo(baseUrl: string, accessToken: string): Promise<UserInfo> {
    const user = await this.getProfile(baseUrl, accessToken);
    return { username: user.username, displayName: user.name?.trim() || user.username };
  }

  async getBalance(baseUrl: string, accessToken: string): Promise<BalanceInfo> {
    const user = await this.getProfile(baseUrl, accessToken);
    const balance = pointsValue(user.points, '积分余额');
    return { balance, used: 0, quota: balance };
  }

  async checkin(baseUrl: string, accessToken: string): Promise<CheckinResult> {
    try {
      const response = await this.fetchJson<LupiCheckinResponse>(`${stripTrailingSlashes(baseUrl)}/api/me/checkin`, {
        method: 'POST',
        headers: this.authHeaders(baseUrl, accessToken),
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      });
      if (response.checked_in_today !== true || typeof response.awarded !== 'boolean') {
        return { success: false, message: response.message || response.detail || '噜皮生图签到响应无效' };
      }
      if (!response.awarded) {
        // Repeated claims are successful upstream, but must not count as a new reward.
        return { success: false, message: '今日已签到' };
      }
      const reward = pointsValue(response.reward, '签到奖励');
      return { success: true, message: `签到成功，获得 ${reward} 积分`, reward: `${reward} 积分` };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  async getModels(): Promise<string[]> {
    return [];
  }

  private async getProfile(baseUrl: string, accessToken: string): Promise<LupiProfile> {
    const user = await this.fetchJson<LupiProfile>(`${stripTrailingSlashes(baseUrl)}/api/me`, {
      headers: this.authHeaders(baseUrl, accessToken),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (!user?.id || typeof user.username !== 'string' || !user.username.trim()) {
      throw new Error('噜皮生图账户信息响应无效');
    }
    return user;
  }

  private authHeaders(baseUrl: string, accessToken: string): Record<string, string> {
    const token = accessToken.trim().replace(/^cookie\s*:\s*/i, '').trim();
    if (!token) throw new Error('噜皮生图 Session / Cookie 不能为空');
    return {
      Cookie: token.includes('=') ? token : `chatgpt2api_session=${token}`,
      Origin: new URL(baseUrl).origin,
      Referer: `${stripTrailingSlashes(baseUrl)}/`,
    };
  }
}
