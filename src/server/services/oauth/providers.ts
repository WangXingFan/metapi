import { codexOauthProvider } from './codexProvider.js';
import { claudeOauthProvider } from './claudeProvider.js';
import { geminiCliOauthProvider } from './geminiCliProvider.js';
import { antigravityOauthProvider } from './antigravityProvider.js';

export type OAuthProviderId = 'codex' | 'claude' | 'gemini-cli' | 'antigravity';

export type OAuthProviderRefreshResult = {
  accessToken: string;
  refreshToken?: string;
  tokenExpiresAt?: number;
  email?: string;
  accountKey?: string;
  accountId?: string;
  planType?: string;
  projectId?: string;
  idToken?: string;
  providerData?: Record<string, unknown>;
};

export interface OAuthProviderDefinition {
  provider: OAuthProviderId;
  refreshAccessToken(input: {
    refreshToken: string;
    oauth?: {
      projectId?: string;
      providerData?: Record<string, unknown>;
    };
    proxyUrl?: string | null;
  }): Promise<OAuthProviderRefreshResult>;
}

const PROVIDERS: OAuthProviderDefinition[] = [
  codexOauthProvider,
  claudeOauthProvider,
  geminiCliOauthProvider,
  antigravityOauthProvider,
];

const PROVIDER_BY_ID = new Map(PROVIDERS.map((provider) => [provider.provider, provider] as const));

export function getOAuthProviderDefinition(provider: string): OAuthProviderDefinition | undefined {
  return PROVIDER_BY_ID.get(provider as OAuthProviderId);
}
