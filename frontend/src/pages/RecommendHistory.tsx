import { useEffect, useState } from 'react';
import { Calendar, ArrowLeft } from 'lucide-react';
import { recommendApi } from '@/lib/recommendApi';

interface HistoryData {
  history: Record<string, { total: number; source_mix: { local: number; online: number } }>;
}

export function RecommendHistoryPage() {
  const [data, setData] = useState<HistoryData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    recommendApi.getHistory(30)
      .then((res) => setData(res as any))
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="p-8 text-center">加载历史中...</div>;

  const entries = Object.entries(data?.history || {}).sort((a, b) => b[0].localeCompare(a[0]));

  return (
    <div className="container mx-auto p-6 space-y-6">
      <div className="flex items-center gap-4">
        <button onClick={() => window.history.back()} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> 返回
        </button>
        <h1 className="flex items-center gap-3 text-2xl font-bold">
          <Calendar className="h-7 w-7 text-primary" /> 推荐历史
        </h1>
      </div>

      {entries.length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">
          暂无历史记录
        </p>
      ) : (
        <div className="space-y-3">
          {entries.map(([date, info]) => (
            <div key={date} className="flex items-center justify-between rounded-lg border p-4 hover:bg-accent">
              <div>
                <div className="font-medium">{date}</div>
                <div className="text-xs text-muted-foreground">
                  {info.total} 首 · {info.source_mix?.local || 0} 本地 + {info.source_mix?.online || 0} 在线
                </div>
              </div>
              <Calendar className="h-5 w-5 text-muted-foreground" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}