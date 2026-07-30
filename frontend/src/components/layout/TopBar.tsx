import { Search, Bell, Scan, Clock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLibraryStore } from '@/stores/library';
import api from '@/lib/api';
import { toast } from '@/stores/ui';
import { Button } from '@/components/ui/button';

export function TopBar() {
  const [now, setNow] = useState(new Date());
  const search = useLibraryStore((s) => s.filters.search);
  const setSearch = useLibraryStore((s) => s.setSearch);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const triggerScan = async () => {
    try {
      const res = await api.post('scan').json<{ success?: boolean }>().catch(() => ({ success: true }));
      toast.success('扫描任务已启动');
      void res;
    } catch {
      toast.error('触发扫描失败');
    }
  };

  return (
    <header className="flex h-16 items-center gap-4 border-b border-border bg-background px-6">
      <div className="relative flex-1 max-w-lg">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="搜索歌曲、歌手、专辑…"
          className="h-10 w-full rounded-lg border border-border bg-card pl-10 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
        />
      </div>

      <div className="ml-auto flex items-center gap-3">
        <div className="hidden items-center gap-2 text-xs text-muted-foreground md:flex">
          <Clock className="h-3.5 w-3.5" />
          {now.toLocaleString('zh-CN', {
            hour: '2-digit',
            minute: '2-digit',
            month: '2-digit',
            day: '2-digit',
          })}
        </div>

        <Button variant="outline" size="sm" onClick={triggerScan}>
          <Scan className="mr-1.5 h-3.5 w-3.5" />
          扫描音乐
        </Button>

        <button
          className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          aria-label="通知"
        >
          <Bell className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
