import { getAccessToken } from './auth';

/**
 * Returns a cover URL with the access_token query param appended when needed.
 *
 * Backend's /api/v1/songs/{id}/cover endpoint requires authentication.
 * <img src=...> tags can't send the Authorization header, so we fall back
 * to passing the token in the URL. The backend middleware supports both.
 *
 * If the song already has a non-empty cover_url (e.g. an absolute http URL
 * or an internal proxy path like /api/v1/songs/123/cover), we append the
 * token to the proxy path. For external http(s) URLs, the browser can
 * fetch them directly without auth.
 */
export function coverUrl(rawUrl?: string | null): string {
  if (!rawUrl) return '';
  const url = rawUrl.trim();
  if (!url) return '';
  // External URL (http/https/data): no auth needed
  if (/^(https?:|data:|blob:)/i.test(url)) return url;
  // Internal proxy path (/api/...): append access_token
  if (url.startsWith('/')) {
    const token = getAccessToken();
    if (!token) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}access_token=${encodeURIComponent(token)}`;
  }
  // Unknown scheme — return as-is
  return url;
}