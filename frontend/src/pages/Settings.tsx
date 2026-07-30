import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Music2, LogOut, FolderOpen, Scan, Volume2, Info, Cog, Palette, Languages, Users } from 'lucide-react';
import { useSettingsStore } from '@/stores/settings';
import { useUiStore, type ThemeMode } from '@/stores/ui';
import { useAuthStore } from '@/stores/auth';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/common/Spinner';
import { toast } from '@/stores/ui';
import { cn } from '@/lib/utils';

// ===== 文案映射 =====
const LOG_LEVEL_LABELS: Record<string, string> = {
  debug: '调试（详细）',
  info: '信息（推荐）',
  warn: '警告',
  error: '错误',
  fatal: '致命',
};

const PLAY_MODE_LABELS: Record<string, string> = {
  order: '顺序播放',
  random: '随机播放',
  repeat_one: '单曲循环',
};

const AUDIO_QUALITY_LABELS: Record<string, string> = {
  original: '原始音质（无损）',
  high: '高品质',
  medium: '标准',
  low: '低码率',
};

const VIEW_MODE_LABELS: Record<string, string> = {
  grid: '网格视图',
  list: '列表视图',
};

const THEME_LABELS: Record<ThemeMode, string> = {
  dark: '深色',
  light: '浅色',
  system: '跟随系统',
};

export default function SettingsPage() {
  const {
    musicPath,
    autoScan,
    logLevel,
    userPreferences,
    loading,
    saving,
    fetchAll,
    saveMusicPath,
    saveAutoScan,
    saveLogLevel,
    saveUserPreferences,
  } = useSettingsStore();
  const { theme, setTheme } = useUiStore();
  const { username, logout, role } = useAuthStore();
  const navigate = useNavigate();
  const isAdmin = role === 'admin';

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  // 当远端主题变化时同步到 UI store（仅首次）
  useEffect(() => {
    if (userPreferences?.theme_mode && userPreferences.theme_mode !== theme) {
      // 远端是 source of truth，但保存到 UI store 时仍由 setTheme 处理
      // 这里不主动覆盖本地用户选择，避免远端抖动
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userPreferences?.theme_mode]);

  const handleThemeChange = (newTheme: ThemeMode) => {
    setTheme(newTheme); // 立即应用 + 持久化到 localStorage
    if (userPreferences) {
      // 同步到后端
      saveUserPreferences({ ...userPreferences, theme_mode: newTheme }).catch(() => {
        toast.error('主题偏好保存失败（仅本地生效）');
      });
    }
  };

  if (loading && !musicPath) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner size={32} text="加载设置中…" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-12">
      <header>
        <h1 className="text-2xl font-bold">设置</h1>
        <p className="text-sm text-muted-foreground">个性化你的 Music Pro 体验</p>
      </header>

      {/* Account */}
      <Section icon={Info} title="账户" description="登录信息与会话管理">
        <Row label="用户名" hint="当前登录账号">
          <p className="text-sm text-foreground">{username || '—'}</p>
        </Row>
        {isAdmin && (
          <Row label="用户管理" hint="管理系统用户与权限（仅管理员可见）">
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/admin/users')}
            >
              <Users className="mr-1.5 h-3.5 w-3.5" />
              打开用户管理
            </Button>
          </Row>
        )}
        <Row label="登出" hint="清理本地 token">
          <Button variant="outline" size="sm" onClick={() => logout()}>
            <LogOut className="mr-1.5 h-3.5 w-3.5" />
            退出登录
          </Button>
        </Row>
      </Section>

      {/* Music path */}
      {musicPath && (
        <Section icon={FolderOpen} title="音乐库" description="源目录与扫描规则">
          <Row
            label="扫描路径"
            hint="Docker 部署请填 /app/music（容器内路径）。支持多个路径用逗号分隔"
          >
            <div className="w-full max-w-md space-y-1.5">
              <input
                value={musicPath.path}
                onChange={(e) => saveMusicPath({ ...musicPath, path: e.target.value })}
                placeholder="/app/music, /music2"
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm"
              />
              {musicPath.path.includes(',') && (
                <div className="rounded-md bg-muted/50 px-2 py-1.5 text-xs text-muted-foreground">
                  <p className="font-medium text-foreground/80">
                    已识别 {musicPath.path.split(',').map((s) => s.trim()).filter(Boolean).length} 个路径：
                  </p>
                  <ul className="mt-1 space-y-0.5 font-mono">
                    {musicPath.path
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .map((p, i) => (
                        <li key={i}>• {p}</li>
                      ))}
                  </ul>
                </div>
              )}
            </div>
          </Row>
          <Row label="排除目录" hint="扫描时跳过的目录名（逗号分隔）">
            <input
              value={(musicPath.exclude_dirs || []).join(', ')}
              onChange={(e) =>
                saveMusicPath({
                  ...musicPath,
                  exclude_dirs: e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              className="h-9 w-full max-w-md rounded-md border border-border bg-background px-2 text-sm"
            />
          </Row>
        </Section>
      )}

      {/* Auto scan */}
      {autoScan && (
        <Section icon={Scan} title="自动扫描" description="每隔一段时间自动扫描新增音乐">
          <Row label="启用" hint="开启后台定时扫描">
            <Toggle
              checked={autoScan.enabled}
              onChange={(v) => saveAutoScan({ ...autoScan, enabled: v })}
            />
          </Row>
          <Row label="扫描间隔" hint="扫描周期，最小 300 秒（5 分钟）">
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={300}
                value={autoScan.interval_seconds}
                onChange={(e) =>
                  saveAutoScan({ ...autoScan, interval_seconds: parseInt(e.target.value) || 3600 })
                }
                className="h-9 w-32 rounded-md border border-border bg-background px-2 text-sm"
              />
              <span className="text-xs text-muted-foreground">秒</span>
            </div>
          </Row>
        </Section>
      )}

      {/* Log level */}
      {logLevel && (
        <Section icon={Cog} title="日志" description="后端日志输出级别">
          <Row label="日志级别" hint="影响日志详细程度">
            <select
              value={logLevel.level}
              onChange={(e) => saveLogLevel({ level: e.target.value })}
              className="h-9 rounded-md border border-border bg-background px-2 text-sm"
            >
              {['debug', 'info', 'warn', 'error', 'fatal'].map((l) => (
                <option key={l} value={l}>
                  {LOG_LEVEL_LABELS[l] || l}
                </option>
              ))}
            </select>
          </Row>
        </Section>
      )}

      {/* User preferences - 主题 */}
      <Section icon={Palette} title="外观" description="主题与显示">
        <Row label="界面主题" hint="深色 / 浅色 / 跟随系统">
          <select
            value={theme}
            onChange={(e) => handleThemeChange(e.target.value as ThemeMode)}
            className="h-9 rounded-md border border-border bg-background px-2 text-sm"
          >
            {(['dark', 'light', 'system'] as ThemeMode[]).map((m) => (
              <option key={m} value={m}>
                {THEME_LABELS[m]}
              </option>
            ))}
          </select>
        </Row>
        <Row label="界面语言" hint="界面显示语言">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Languages className="h-4 w-4" />
            <span>简体中文</span>
          </div>
        </Row>
      </Section>

      {/* User preferences - 播放 */}
      {userPreferences && (
        <Section icon={Volume2} title="播放偏好" description="默认播放行为">
          <Row label="默认播放模式" hint="打开应用时的播放顺序">
            <select
              value={userPreferences.play_mode}
              onChange={(e) =>
                saveUserPreferences({ ...userPreferences, play_mode: e.target.value })
              }
              className="h-9 rounded-md border border-border bg-background px-2 text-sm"
            >
              {['order', 'random', 'repeat_one'].map((m) => (
                <option key={m} value={m}>
                  {PLAY_MODE_LABELS[m] || m}
                </option>
              ))}
            </select>
          </Row>
          <Row label="默认音质" hint="影响流媒体播放质量">
            <select
              value={userPreferences.audio_quality}
              onChange={(e) =>
                saveUserPreferences({ ...userPreferences, audio_quality: e.target.value })
              }
              className="h-9 rounded-md border border-border bg-background px-2 text-sm"
            >
              {['original', 'high', 'medium', 'low'].map((q) => (
                <option key={q} value={q}>
                  {AUDIO_QUALITY_LABELS[q] || q}
                </option>
              ))}
            </select>
          </Row>
          {userPreferences.playlist_view_mode && (
            <Row label="歌单视图" hint="歌单默认展示方式">
              <select
                value={userPreferences.playlist_view_mode}
                onChange={(e) =>
                  saveUserPreferences({ ...userPreferences, playlist_view_mode: e.target.value })
                }
                className="h-9 rounded-md border border-border bg-background px-2 text-sm"
              >
                {['grid', 'list'].map((m) => (
                  <option key={m} value={m}>
                    {VIEW_MODE_LABELS[m] || m}
                  </option>
                ))}
              </select>
            </Row>
          )}
          <Row label="默认音量" hint="打开应用时的音量（0-100）">
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={100}
                value={userPreferences.volume ?? 80}
                onChange={(e) =>
                  saveUserPreferences({ ...userPreferences, volume: parseInt(e.target.value) })
                }
                className="h-2 w-32 cursor-pointer appearance-none rounded-full bg-muted"
              />
              <span className="w-10 text-right text-sm tabular-nums">
                {userPreferences.volume ?? 80}%
              </span>
            </div>
          </Row>
        </Section>
      )}

      {/* About */}
      <Section icon={Music2} title="关于" description="版本与服务信息">
        <Row label="应用名称">
          <span className="text-sm text-foreground">Music Pro</span>
        </Row>
        <Row label="前端技术">
          <span className="text-sm text-foreground">React 19 + Vite 8 + TypeScript</span>
        </Row>
        <Row label="后端技术">
          <span className="text-sm text-foreground">Songloft (Go) + SQLite</span>
        </Row>
        <Row label="服务状态">
          <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            运行正常
          </span>
        </Row>
      </Section>

      {saving && (
        <div className="text-center text-xs text-muted-foreground">保存中…</div>
      )}
    </div>
  );
}

function Section({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <header className="flex items-center gap-3 border-b border-border px-5 py-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <Icon className="h-4 w-4" />
        </div>
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
      </header>
      <div className="divide-y divide-border/40 px-5">{children}</div>
    </section>
  );
}

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div>
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-6 w-11 shrink-0 rounded-full transition-colors',
        checked ? 'gradient-brand' : 'bg-muted'
      )}
    >
      <span
        className={cn(
          'absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full bg-white shadow transition-all',
          checked ? 'left-5' : 'left-0.5'
        )}
      />
    </button>
  );
}