export type PlaylistType = 'normal' | 'radio';

export interface Playlist {
  id: number;
  type: PlaylistType;
  name: string;
  description: string;
  cover_url: string;
  labels?: string[];
  song_count: number;
  created_at: string;
  updated_at: string;
}
