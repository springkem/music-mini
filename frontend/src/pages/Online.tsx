import { useEffect, useState } from 'react';
import { Search, Loader2, AlertCircle, Play, Download, Settings } from 'lucide-react';
import { onlineApi } from '@/lib/api';
import type { OnlinePlatform, OnlineSong } from '@/types/online';
import { usePlayerStore } from '@/stores/player';
import { useOnlineStore } from '@/stores/online';
import { DownloadTaskRow } from '@/components/online/DownloadTaskRow';
import { DisablePlatformsModal } from '@/components/online/DisablePlatformsModal';
import { getDisabledPlatforms } from '@/lib/onlinePlatforms';
import { coverUrl } from '@/lib/cover';
import { ExternalDownloadTab } from '@/pages/Online/components/ExternalDownloadTab';

type TabType = 'search' | 'external-download';

export function OnlinePage() {
  const [activeTab, setActiveTab] = useState<TabType>('search');
  const [keyword, setKeyword] = useState('');
  const [platform, setPlatform] = useState('all');
  const [page] = useState(1);
  const [results, setResults] = useState<OnlineSong[]>([]);
  const [total, setTotal] = useState(0);
  const [platforms, setPlatforms] = useState<OnlinePlatform[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playingItem, setPlayingItem] = useState<OnlineSong | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const playOnline = usePlayerStore((s) => s.playOnline);
  const tasks = useOnlineStore((s) => s.tasks);
  const enqueueDownload = useOnlineStore((s) => s.enqueueDownload);

  useEffect(() => {
    onlineApi.listPlatforms()
      .then((r) => setPlatforms(r.data))
      .catch((e) => setError(e?.message || 'Failed to load platforms'));
  }, []);

  // Polling: TEMPORARILY DISABLED for black-screen debug
  // useEffect(() => {
  //   startPolling();
  //   return () => stopPolling();
  // }, [startPolling, stopPolling]);

  const doSearch = async () => {
    if (!keyword.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const r = await onlineApi.search({ keyword: keyword.trim(), plugin: platform, page });
      // Filter out disabled platforms (user setting)
      const disabled = getDisabledPlatforms();
      const filtered = r.data.filter(song => !disabled.includes(song.platform));
      setResults(filtered);
      setTotal(filtered.length);
    } catch (e: any) {
      setError(e?.message || 'Search failed');
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  const handlePlay = async (item: OnlineSong) => {
    setPlayingItem(item);
    try {
      const { streamUrl, expiresAt } = await onlineApi.play(item);
      playOnline({ ...item, kind: 'online', streamUrl, expiresAt });
    } catch (e: any) {
      setError(e?.message || 'Play failed');
    } finally {
      setPlayingItem(null);
    }
  };

  const handleDownload = async (item: OnlineSong) => {
    const key = `${item.platform}-${item.title}-${item.artist}`;
    setDownloadingKey(key);
    try {
      await enqueueDownload(item);
    } catch (e: any) {
      setError(e?.message || 'Download failed');
    } finally {
      setDownloadingKey(null);
    }
  };

  return (
    <div className="p-6 space-y-4">
      {/* Tab 切换 */}
      <div className="flex gap-2 border-b border-border">
        <button
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'search'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
          onClick={() => setActiveTab('search')}
        >
          在线搜索
        </button>
        <button
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'external-download'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
          onClick={() => setActiveTab('external-download')}
        >
          外网下载
        </button>
      </div>

      {activeTab === 'external-download' ? (
        <ExternalDownloadTab />
      ) : (
        <>
      <header className="flex items-center gap-2">
        <input
          className="flex-1 px-3 py-2 rounded-md border bg-card"
          placeholder="搜索歌名 / 歌手…"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && doSearch()}
        />
        <select
          className="px-3 py-2 rounded-md border bg-card"
          value={platform}
          onChange={(e) => setPlatform(e.target.value)}
        >
          <option value="all">全部平台</option>
          {platforms.filter(p => p.enabled).map(p => (
            <option key={p.key} value={p.key}>{p.label}</option>
          ))}
        </select>
        <button
          className="px-4 py-2 rounded-md bg-primary text-primary-foreground"
          onClick={doSearch}
          disabled={loading || !keyword.trim()}
        >
          {loading ? <Loader2 className="animate-spin" /> : <Search />}
          搜索
        </button>
        <button
          className="px-3 py-2 rounded-md border bg-card hover:bg-muted"
          onClick={() => setModalOpen(true)}
          title="管理平台"
          aria-label="管理平台"
        >
          <Settings className="w-4 h-4" />
        </button>
      </header>

      {error && (
        <div className="flex items-center gap-2 text-destructive bg-destructive/10 p-3 rounded-md">
          <AlertCircle className="w-5 h-5" />
          <span>{error}</span>
          <span className="text-xs ml-2">（如 xiaomusic-online 不可用请在 Music Pro .env 配置 XIAOMUSIC_ONLINE_URL）</span>
        </div>
      )}

      <div className="text-sm text-muted-foreground">
        共 {total} 条结果
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {results.map((r) => {
          const key = `${r.platform}-${r.title}-${r.artist}`;
          const isDownloading = downloadingKey === key;
          return (
            <div key={key} className="border border-border rounded-lg p-3 flex gap-3">
              <img
                src={coverUrl(r.artwork)}
                referrerPolicy="no-referrer"
                alt={r.title}
                className="w-16 h-16 rounded bg-muted object-cover"
              />
              <div className="flex-1 min-w-0">
                <div className="font-medium truncate">{r.title}</div>
                <div className="text-sm text-muted-foreground truncate">{r.artist}</div>
                <div className="text-xs text-muted-foreground truncate">
                  {[r.album, r.duration && `${Math.floor(r.duration / 60)}:${String(r.duration % 60).padStart(2, '0')}`, r.quality].filter(Boolean).join(' • ')}
                </div>
                <div className="flex gap-2 mt-2">
                  <button
                    className="text-xs px-2 py-1 rounded bg-primary text-primary-foreground"
                    onClick={() => handlePlay(r)}
                    disabled={playingItem === r}
                  >
                    <Play className="inline w-3 h-3 mr-1" />即播
                  </button>
                  <button
                    className="text-xs px-2 py-1 rounded border"
                    onClick={() => handleDownload(r)}
                    disabled={isDownloading}
                  >
                    {isDownloading ? (
                      <Loader2 className="inline w-3 h-3 mr-1 animate-spin" />
                    ) : (
                      <Download className="inline w-3 h-3 mr-1" />
                    )}
                    下载
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {results.length === 0 && !loading && !error && (
        <div className="text-center text-muted-foreground py-12">输入关键词开始搜索</div>
      )}

      {/* Download task panel */}
      {tasks.length > 0 && (
        <div className="mt-6 space-y-2">
          <h3 className="text-sm font-medium">下载任务</h3>
          {tasks.map(t => (
            <DownloadTaskRow key={t.task_id} task={t} />
          ))}
        </div>
      )}

      {/* 管理平台 Modal */}
      <DisablePlatformsModal
        open={modalOpen}
        platforms={platforms}
        onClose={() => setModalOpen(false)}
      />
        </>
      )}
    </div>
  );
}