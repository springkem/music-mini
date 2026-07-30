// 本地存储 helper — 管理禁用嘅在线搜索平台
const KEY = 'online.disabled_platforms';

export function getDisabledPlatforms(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    return [];
  }
}

export function setDisabledPlatforms(keys: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(keys));
  } catch {
    // localStorage 不可用 (私密浏览模式), 静默失败
  }
}

export function isPlatformDisabled(key: string): boolean {
  return getDisabledPlatforms().includes(key);
}

export function togglePlatform(key: string): void {
  const current = getDisabledPlatforms();
  if (current.includes(key)) {
    setDisabledPlatforms(current.filter(k => k !== key));
  } else {
    setDisabledPlatforms([...current, key]);
  }
}