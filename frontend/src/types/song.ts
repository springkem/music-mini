export type SongType = 'local' | 'remote' | 'radio';

export interface Song {
  id: number;
  type: SongType;
  title: string;
  artist: string;
  album: string;
  year: number;
  genre: string;
  duration: number; // seconds (float)
  file_path: string;
  url?: string;
  cover_url?: string;
  lyric_remote_url?: string;
  lyric_url?: string;
  file_size: number;
  format: string;
  bit_rate: number;
  sample_rate: number;
  track_number: number;
  disc_number: number;
  play_count?: number;
  skip_count?: number;
  last_played_at?: string;
  created_at: string;
  updated_at: string;
  is_valid?: boolean;
}
