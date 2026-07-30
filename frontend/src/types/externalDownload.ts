export interface DownloadTask {
  task_id: string;
  task_type: 'playlist' | 'single';
  name: string;
  url: string;
  dirname: string;
  total: number;
  completed: number;
  progress: number;
  status: 'pending' | 'downloading' | 'paused' | 'completed' | 'failed' | 'stopped';
  current_song: string;
  error?: string;
  created_at: number;
}