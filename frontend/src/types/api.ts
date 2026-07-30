/**
 * Common API response wrappers (backend uses `{ ... }` directly, no `{data: ...}` envelope).
 */
export interface ListResponse<T> {
  items?: T[];
  songs?: T[];
  playlists?: T[];
  tokens?: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface ApiError {
  detail?: string;
  error?: string;
}
