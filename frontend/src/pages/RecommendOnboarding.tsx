import { useState } from 'react';
import { Check } from 'lucide-react';
import { recommendApi } from '@/lib/recommendApi';
import { cn } from '@/lib/utils';

const LANGS = [
  { code: 'zh', label: '华语', flag: '🇨🇳' },
  { code: 'en', label: '欧美', flag: '🇺🇸' },
  { code: 'ja', label: '日语', flag: '🇯🇵' },
  { code: 'ko', label: '韩语', flag: '🇰🇷' },
];

const SCENES = [
  { code: 'commute', label: '🚇 通勤', desc: '节奏轻快' },
  { code: 'work', label: '💼 工作', desc: '专注提神' },
  { code: 'relax', label: '☕ 休闲', desc: '轻松舒适' },
  { code: 'sleep', label: '🌙 睡前', desc: '舒缓放松' },
];

interface Props {
  open: boolean;
  onComplete: () => void;
}

export function RecommendOnboarding({ open, onComplete }: Props) {
  const [langs, setLangs] = useState<string[]>([]);
  const [scenes, setScenes] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const toggle = <T extends string>(list: T[], item: T): T[] =>
    list.includes(item) ? list.filter(x => x !== item) : [...list, item];

  const handleSubmit = async () => {
    if (langs.length === 0) {
      // 提示用户先选至少一种语言
      const first = document.querySelector('[data-onboarding-lang-first]') as HTMLElement | null;
      first?.focus();
      first?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setSubmitting(true);
    try {
      // 保存偏好到 localStorage（推荐插件恢复时读取）
      try {
        localStorage.setItem('recommend_prefs', JSON.stringify({ langs, scenes, ts: Date.now() }));
      } catch {}
      // 尝试调用 backend API（可能尚未实现，降级处理）
      try {
        await recommendApi.completeOnboarding({ langs, scenes });
      } catch (apiErr) {
        // 后端 endpoint 可能尚未实现 — 不阻塞用户
        console.warn('onboarding API skipped (may not be implemented yet):', apiErr);
      }
      onComplete();
    } catch (e) {
      console.error('onboarding failed:', e);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-2xl bg-card text-card-foreground p-6 shadow-xl border border-border">
        <h2 className="text-2xl font-bold mb-2 text-card-foreground">欢迎来到推荐 🎵</h2>
        <p className="text-sm text-muted-foreground mb-6">
          几秒钟设置后，呢度会更精准
        </p>

        <div className="space-y-6">
          <div>
            <label className="text-sm font-medium">边种语言？（可多选）</label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {LANGS.map(l => (
                <button
                  key={l.code}
                  data-onboarding-lang-first={l.code}
                  onClick={() => setLangs(toggle(langs, l.code))}
                  className={cn(
                    "flex items-center justify-between rounded-lg border p-3 text-sm transition text-card-foreground",
                    langs.includes(l.code) ? "border-primary bg-primary/10" : "border-border hover:bg-accent"
                  )}
                >
                  <span>{l.flag} {l.label}</span>
                  {langs.includes(l.code) && <Check className="h-4 w-4 text-primary" />}
                </button>
              ))}
            </div>
            {langs.length === 0 && (
              <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                请至少选择一种语言先可以开始使用
              </p>
            )}
          </div>

          <div>
            <label className="text-sm font-medium">听歌场景？（可多选）</label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {SCENES.map(s => (
                <button
                  key={s.code}
                  onClick={() => setScenes(toggle(scenes, s.code))}
                  className={cn(
                    "rounded-lg border p-3 text-left text-sm transition text-card-foreground",
                    scenes.includes(s.code) ? "border-primary bg-primary/10" : "border-border hover:bg-accent"
                  )}
                >
                  <div className="font-medium">{s.label}</div>
                  <div className="text-xs text-muted-foreground">{s.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="w-full rounded-lg bg-primary py-3 text-white font-medium disabled:opacity-50 hover:bg-primary/90 transition"
          >
            {submitting ? '设置中...' : '开始使用'}
          </button>
        </div>
      </div>
    </div>
  );
}
