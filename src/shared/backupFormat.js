export const BACKUP_VERSION = '2.1';

export function nativeBackupSectionError(data) {
  // Older native files also stored sections at the root or under "data".
  const envelope = data.data && typeof data.data === 'object' ? data.data : data;
  const accounts = Array.isArray(envelope.sites) ? envelope : envelope.accounts;
  const preferences = Array.isArray(envelope.settings) ? envelope : envelope.preferences;
  const legacyRows = accounts?.accounts;
  const externalBackup = Array.isArray(legacyRows) && !('sites' in accounts)
    && (legacyRows.some((row) => row?.site_url || row?.account_info) || 'bookmarks' in accounts);
  if (externalBackup && data.type !== 'all') return null;
  const full = data.type === 'all' || (data.version === BACKUP_VERSION && !data.type);
  const nativeAccounts = accounts && typeof accounts === 'object' && ('sites' in accounts || 'accountTokens' in accounts);
  if (!full && data.version !== BACKUP_VERSION && !nativeAccounts) return null;

  if ((full || data.type === 'accounts' || (data.type !== 'preferences' && nativeAccounts))
    && !['sites', 'accounts', 'accountTokens', 'tokenRoutes', 'routeChannels'].every((key) => Array.isArray(accounts?.[key]))) {
    return '导入数据格式错误：账号分区缺失或格式不正确';
  }
  if ((full || data.type === 'preferences' || (data.type !== 'accounts' && 'preferences' in envelope))
    && !Array.isArray(preferences?.settings)) {
    return '导入数据格式错误：设置分区缺失或格式不正确';
  }
  return null;
}
