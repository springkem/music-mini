export interface OnlinePlatform {
  key: string;
  label: string;
  enabled: boolean;
}

export interface OnlineSong {
  platform: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  quality: string;
  artwork: string;
  /**
   * 2026-07-20 Step 3: Optional LRC lyric URL for online songs. Backend
   * (handleGetDailyStream) will populate this from plugin metadata in
   * Step 5. Frontend types extended first so the page code can compile
   * and gracefully degrade to "暂无歌词" when the field is absent.
   */
  lyricUrl?: string;
  id?: string;
  source: Record<string, unknown>;  // raw xmo item
}

export type OnlineTaskStatus =
  | 'pending'
  | 'searching_source'
  | 'downloading'
  | 'writing_id3'
  | 'scanning'
  | 'done'
  | 'failed'
  | 'cancelled';

export interface OnlineTask {
  task_id: string;
  item: OnlineSong;
  status: OnlineTaskStatus;
  progress: number;
  error?: string;
  song_id?: number;
  retry_count: number;
  created_at: string;
}

export interface OnlinePlayResponse {
  streamUrl: string;
  expiresAt: number;  // unix seconds
}