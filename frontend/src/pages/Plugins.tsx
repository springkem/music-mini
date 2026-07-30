import { useEffect, useMemo, useState } from 'react';
import {
  Puzzle,
  Plus,
  RefreshCw,
  Trash2,
  RotateCw,
  FileText,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Power,
  Loader2,
  ExternalLink,
  Store,
  X,
  ArrowUpCircle,
} from 'lucide-react';
import {
  jspluginsApi,
  davApi,
  DEFAULT_REGISTRY_URL,
  type RegistryPlugin,
} from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/common/Spinner';
import { Modal } from '@/components/common/Modal';
import { toast } from '@/stores/ui';
import { cn } from '@/lib/utils';
import { getAccessToken } from '@/lib/auth';

interface Plugin {
  id: string;
  name: string;
  version?: string;
  description?: string;
  enabled?: boolean;
  status?: string;
  author?: string;
  entry_path?: string;
  update_url?: string;
  download_url?: string;
}

type TabId = 'all' | 'enabled' | 'disabled';

interface Tab {
  id: TabId;
  label: string;
}

const TABS: Tab[] = [
  { id: 'all', label: '全部' },
  { id: 'enabled', label: '已启用' },
  { id: 'disabled', label: '未启用' },
];

export default function PluginsPage() {
  const [plugins, setPlugins] = useState<Plugin[]>([]);
  const [loading, setLoading] = useState(false);
  const [showInstall, setShowInstall] = useState(false);
  const [showRegistry, setShowRegistry] = useState(false);
  const [logsPlugin, setLogsPlugin] = useState<Plugin | null>(null);
  const [logsText, setLogsText] = useState('');
  const [installUrl, setInstallUrl] = useState('');
  const [installing, setInstalling] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>('all');

  // === DAV 资源管理 state ===
  const [davSources, setDavSources] = useState<any[]>([]);
  const [showDavDialog, setShowDavDialog] = useState(false);
  const [davForm, setDavForm] = useState({ name: "", url: "", username: "", password: "" });
  const [davLoading, setDavLoading] = useState(false);

  const loadDavSources = async () => {
    try {
      const data = await davApi.listSources();
      setDavSources(Array.isArray(data) ? data : []);
    } catch (e: any) {
      console.error("DAV sources load failed", e);
    }
  };

  useEffect(() => {
    loadDavSources();
  }, []);

  const handleAddDav = async () => {
    setDavLoading(true);
    try {
      await davApi.addSource(davForm);
      toast.success("DAV 资源已添加");
      setShowDavDialog(false);
      setDavForm({ name: "", url: "", username: "", password: "" });
      await loadDavSources();
    } catch (e: any) {
      toast.error("添加失败：" + (e?.message || "未知错误"));
    } finally {
      setDavLoading(false);
    }
  };

  const handleTestDav = async () => {
    setDavLoading(true);
    try {
      const res = await davApi.testConnection(davForm);
      if (res && res.success) {
        toast.success("连接成功");
      } else {
        toast.error("连接失败：" + (res?.error || "未知错误"));
      }
    } catch (e: any) {
      toast.error("测试失败：" + (e?.message || "未知错误"));
    } finally {
      setDavLoading(false);
    }
  };

  const handleDeleteDav = async (id: string) => {
    if (!confirm("确定要删除该 DAV 资源吗？")) return;
    try {
      await davApi.deleteSource(id);
      toast.success("已删除");
      await loadDavSources();
    } catch (e: any) {
      toast.error("删除失败：" + (e?.message || "未知错误"));
    }
  };
  const fetchPlugins = async () => {
    setLoading(true);
    try {
      const res = await jspluginsApi.list();
      // 兼容多种返回结构
      const list = Array.isArray(res)
        ? res
        : (res?.plugins || res?.items || res?.data || []);
      // 规范化：status=active 视为已启用
      const normalized: Plugin[] = (list as any[]).map((p) => ({
        ...p,
        enabled:
          typeof p.enabled === 'boolean'
            ? p.enabled
            : p.status === 'active',
      }));
      setPlugins(normalized);
    } catch (err: any) {
      toast.error('加载插件列表失败：' + (err?.message || '未知错误'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPlugins();
    const t = setInterval(fetchPlugins, 8000);
    return () => clearInterval(t);
  }, []);

  const stats = useMemo(() => {
    const total = plugins.length;
    const enabled = plugins.filter((p) => p.enabled).length;
    const disabled = total - enabled;
    const errored = plugins.filter(
      (p) => p.status === 'error' || p.status === 'crashed'
    ).length;
    return { total, enabled, disabled, errored };
  }, [plugins]);

  const filteredPlugins = useMemo(() => {
    return plugins.filter((p) => {
      if (activeTab === 'enabled') return p.enabled;
      if (activeTab === 'disabled') return !p.enabled;
      return true;
    });
  }, [plugins, activeTab]);

  // 当前打开嘅插件（用于满屏 iframe modal 渲染插件自带 UI）
  const [openedPlugin, setOpenedPlugin] = useState<Plugin | null>(null);
  const openPlugin = (p: Plugin) => {
    if (!p.entry_path) {
      toast.error('该插件没有 entry_path');
      return;
    }
    if (!p.enabled) {
      toast.error('请先启用插件');
      return;
    }
    setOpenedPlugin(p);
  };
  const closePlugin = () => setOpenedPlugin(null);

  // Token 过期自动刷新 iframe（默认 JWT 30 分钟，25 分钟 reload）
  useEffect(() => {
    if (!openedPlugin) return;
    const refresh = () => {
      const token = getAccessToken();
      if (!token) return;
      const iframe = document.querySelector(
        `iframe[data-plugin="${openedPlugin.entry_path}"]`
      ) as HTMLIFrameElement | null;
      if (iframe) {
        iframe.src = `/api/v1/jsplugin/${openedPlugin.entry_path}/?access_token=${encodeURIComponent(token)}`;
      }
    };
    const interval = setInterval(refresh, 25 * 60 * 1000);
    return () => clearInterval(interval);
  }, [openedPlugin]);

  // ESC 关闭 modal
  useEffect(() => {
    if (!openedPlugin) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePlugin();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [openedPlugin]);

  // 滚动到顶部
  const scrollToTop = () => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const togglePlugin = async (p: Plugin) => {
    try {
      if (p.enabled) {
        await jspluginsApi.disable(p.id);
        toast.success(`已停用：${p.name}`);
        setActiveTab('disabled');
      } else {
        await jspluginsApi.enable(p.id);
        toast.success(`已启用：${p.name}`);
        // 启用后切到「已启用」Tab
        setActiveTab('enabled');
        // 滚动到顶部
        scrollToTop();
      }
      await fetchPlugins();
    } catch (err: any) {
      toast.error('操作失败：' + (err?.message || '未知错误'));
    }
  };

  const restartPlugin = async (p: Plugin) => {
    try {
      await jspluginsApi.restart(p.id);
      toast.success(`已重启：${p.name}`);
      await fetchPlugins();
    } catch (err: any) {
      toast.error('重启失败：' + (err?.message || '未知错误'));
    }
  };

  const uninstallPlugin = async (p: Plugin) => {
    if (!confirm(`确定要卸载插件「${p.name}」吗？此操作不可撤销。`)) return;
    try {
      await jspluginsApi.uninstall(p.id);
      toast.success(`已卸载：${p.name}`);
      await fetchPlugins();
    } catch (err: any) {
      toast.error('卸载失败：' + (err?.message || '未知错误'));
    }
  };

  const viewLogs = async (p: Plugin) => {
    try {
      const text = await jspluginsApi.logs(p.id);
      setLogsText(text || '（暂无日志）');
      setLogsPlugin(p);
    } catch (err: any) {
      toast.error('读取日志失败：' + (err?.message || '未知错误'));
    }
  };

  const handleInstall = async () => {
    if (!installUrl.trim()) {
      toast.error('请输入插件 Git URL');
      return;
    }
    setInstalling(true);
    try {
      await jspluginsApi.install(installUrl.trim());
      toast.success('安装成功');
      setShowInstall(false);
      setInstallUrl('');
      await fetchPlugins();
    } catch (err: any) {
      toast.error('安装失败：' + (err?.message || '未知错误'));
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <header className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <Puzzle className="h-6 w-6 text-primary" />
            JS 插件
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            管理 Music Pro 的 JavaScript 插件，扩展音乐服务能力
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowRegistry(true)}
          >
            <Store className="mr-1.5 h-3.5 w-3.5" />
            浏览仓库
          </Button>
          <Button variant="outline" size="sm" onClick={fetchPlugins} disabled={loading}>
            <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', loading && 'animate-spin')} />
            刷新
          </Button>
          <Button size="sm" onClick={() => setShowInstall(true)}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            安装插件
          </Button>
        </div>
      </header>

      {/* Stats */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard icon={Puzzle} label="已安装" value={stats.total} color="text-primary" />
        <StatCard icon={CheckCircle2} label="已启用" value={stats.enabled} color="text-emerald-400" />
        <StatCard icon={AlertCircle} label="异常" value={stats.errored} color="text-red-400" />
      </section>

      {/* Tabs */}
      {plugins.length > 0 && (
        <section className="flex items-center gap-1 rounded-lg bg-card p-1 w-fit">
          {TABS.map((t) => {
            const count =
              t.id === 'all'
                ? stats.total
                : t.id === 'enabled'
                ? stats.enabled
                : stats.disabled;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  activeTab === t.id
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                )}
              >
                {t.label}
                <span
                  className={cn(
                    'rounded-full px-1.5 text-[10px] font-semibold tabular-nums',
                    activeTab === t.id
                      ? 'bg-white/20 text-white'
                      : 'bg-muted-foreground/20 text-muted-foreground'
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </section>
      )}

      {/* Plugin List */}
      <section>
        {loading && plugins.length === 0 ? (
          <div className="flex h-64 items-center justify-center">
            <Spinner size={32} text="加载插件中…" />
          </div>
        ) : plugins.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 px-6 py-20 text-center">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
              <Puzzle className="h-8 w-8 text-primary" />
            </div>
            <h3 className="text-lg font-semibold">尚未安装任何插件</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              点击右上角「浏览仓库」一键安装，或手动「安装插件」输入 Git URL
            </p>
            <div className="mt-6 flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowRegistry(true)}>
                <Store className="mr-1.5 h-3.5 w-3.5" />
                浏览仓库
              </Button>
              <Button size="sm" onClick={() => setShowInstall(true)}>
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                手动安装
              </Button>
            </div>
          </div>
        ) : filteredPlugins.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 px-6 py-16 text-center">
            <p className="text-sm text-muted-foreground">
              当前 Tab 暂无插件（{TABS.find((t) => t.id === activeTab)?.label}）
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {filteredPlugins.map((p) => (
              <PluginCard
                key={p.id}
                plugin={p}
                onToggle={() => togglePlugin(p)}
                onRestart={() => restartPlugin(p)}
                onUninstall={() => uninstallPlugin(p)}
                onLogs={() => viewLogs(p)}
                onOpen={() => openPlugin(p)}
              />
            ))}
          </div>
        )}
      </section>

      {/* DAV 资源管理 */}
      <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold">DAV 资源管理</h3>
          <Button size="sm" onClick={() => setShowDavDialog(true)}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            添加资源
          </Button>
        </div>

        {davSources.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-6">暂无 DAV 资源</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="pb-2 font-medium">名称</th>
                  <th className="pb-2 font-medium">URL</th>
                  <th className="pb-2 font-medium w-16">操作</th>
                </tr>
              </thead>
              <tbody>
                {davSources.map((s) => (
                  <tr key={s.id} className="border-b border-border/50">
                    <td className="py-2 pr-3">{s.name}</td>
                    <td className="py-2 pr-3 font-mono text-xs break-all">{s.url}</td>
                    <td className="py-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDeleteDav(s.id)}
                        title="删除"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 添加 DAV 资源对话框 */}
      <Modal open={showDavDialog} onClose={() => setShowDavDialog(false)} title="添加 DAV 资源">
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium">名称</label>
            <input
              value={davForm.name}
              onChange={(e) => setDavForm({ ...davForm, name: e.target.value })}
              placeholder="我的音乐库"
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm focus:border-primary focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">URL</label>
            <input
              value={davForm.url}
              onChange={(e) => setDavForm({ ...davForm, url: e.target.value })}
              placeholder="http://server:5005"
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm focus:border-primary focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">用户名（可选）</label>
            <input
              value={davForm.username}
              onChange={(e) => setDavForm({ ...davForm, username: e.target.value })}
              placeholder="username"
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm focus:border-primary focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">密码（可选）</label>
            <input
              type="password"
              value={davForm.password}
              onChange={(e) => setDavForm({ ...davForm, password: e.target.value })}
              placeholder="password"
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm focus:border-primary focus:outline-none"
            />
          </div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={handleTestDav} disabled={davLoading}>
            {davLoading && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            测试连接
          </Button>
          <Button size="sm" onClick={handleAddDav} disabled={davLoading}>
            {davLoading && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            添加
          </Button>
        </div>
      </Modal>
      {/* 插件 UI 内嵌视图（满屏 iframe modal） */}
      {openedPlugin && openedPlugin.entry_path && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-background"
          role="dialog"
          aria-modal="true"
          aria-label={`插件 UI：${openedPlugin.name}`}
        >
          {/* 顶部栏 */}
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <Puzzle className="h-5 w-5 shrink-0 text-primary" />
              <div className="min-w-0">
                <h2 className="truncate font-semibold">{openedPlugin.name}</h2>
                <p className="truncate text-xs text-muted-foreground">
                  {openedPlugin.description || `entry_path: ${openedPlugin.entry_path}`}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  window.open(
                    `/api/v1/jsplugin/${openedPlugin.entry_path}/`,
                    '_blank',
                    'noopener,noreferrer',
                  )
                }
                title="在新窗口打开"
              >
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                新窗口打开
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={closePlugin}
                title="关闭 (Esc)"
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="sm" onClick={() => window.open(`/api/v1/jsplugin/${openedPlugin.entry_path}/`, '_blank')}>
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                新窗口打开
              </Button>
            </div>
          </div>
          {/* iframe 加载插件静态 UI：路径 /api/v1/jsplugin/<entryPath>/ */}
          <iframe
            key={openedPlugin.entry_path}
            data-plugin={openedPlugin.entry_path}
            src={(() => {
              const t = getAccessToken();
              return `/api/v1/jsplugin/${openedPlugin.entry_path}/${
                t ? `?access_token=${encodeURIComponent(t)}` : ""
              }`;
            })()}
            className="h-full w-full flex-1 border-0 bg-background"
            title={openedPlugin.name || openedPlugin.entry_path}
            sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-downloads"
            referrerPolicy="no-referrer"
          />
        </div>
      )}

      <Modal open={showInstall} onClose={() => setShowInstall(false)} title="安装 JS 插件">
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium">插件 Git URL</label>
            <input
              value={installUrl}
              onChange={(e) => setInstallUrl(e.target.value)}
              placeholder="https://github.com/xxx/plugin.git"
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm focus:border-primary focus:outline-none"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              支持 GitHub、GitLab、Gitee 等公开仓库
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowInstall(false)}>
              取消
            </Button>
            <Button size="sm" onClick={handleInstall} disabled={installing}>
              {installing && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {installing ? '安装中…' : '安装'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Logs Modal */}
      <Modal
        open={!!logsPlugin}
        onClose={() => setLogsPlugin(null)}
        title={`日志：${logsPlugin?.name || ''}`}
        className="max-w-2xl"
      >
        <pre className="max-h-96 overflow-auto rounded-md bg-background p-3 text-xs leading-relaxed">
          {logsText || '加载中…'}
        </pre>
        <div className="mt-3 flex justify-end">
          <Button variant="outline" size="sm" onClick={() => setLogsPlugin(null)}>
            关闭
          </Button>
        </div>
      </Modal>

      {/* Registry / Browse Store Modal */}
      <RegistryModal
        open={showRegistry}
        onClose={() => setShowRegistry(false)}
        onInstalled={() => {
          fetchPlugins();
          setActiveTab('all');
        }}
      />
    </div>
  );
}

/* ---------------- Registry Modal ---------------- */

function RegistryModal({
  open,
  onClose,
  onInstalled,
}: {
  open: boolean;
  onClose: () => void;
  onInstalled: () => void;
}) {
  const [registryUrl, setRegistryUrl] = useState(DEFAULT_REGISTRY_URL);
  const [plugins, setPlugins] = useState<RegistryPlugin[]>([]);
  const [loading, setLoading] = useState(false);
  const [installing, setInstalling] = useState<string | null>(null);
  const [lastLoadedUrl, setLastLoadedUrl] = useState('');

  const loadRegistry = async (url?: string) => {
    const targetUrl = url || registryUrl.trim() || DEFAULT_REGISTRY_URL;
    setLoading(true);
    try {
      const res = await jspluginsApi.refreshRegistry(targetUrl);
      setPlugins(res.plugins || []);
      setLastLoadedUrl(targetUrl);
      toast.success(`已加载 ${res.plugins?.length || 0} 个插件`);
    } catch (err: any) {
      toast.error('加载失败：' + (err?.message || '未知错误'));
    } finally {
      setLoading(false);
    }
  };

  const install = async (p: RegistryPlugin) => {
    if (!p.download_url) {
      toast.error('该插件缺少下载地址');
      return;
    }
    setInstalling(p.entry_path || p.name);
    try {
      const res = await jspluginsApi.installFromRegistry(p.download_url);
      if (res?.success === false) {
        throw new Error(res.message || '安装失败');
      }
      toast.success(`已安装：${p.name}`);
      // 标记为已装
      setPlugins((prev) =>
        prev.map((x) =>
          x.entry_path === p.entry_path
            ? { ...x, installed: true, installed_version: x.version }
            : x
        )
      );
      onInstalled();
    } catch (err: any) {
      toast.error('安装失败：' + (err?.message || '未知错误'));
    } finally {
      setInstalling(null);
    }
  };

  // 更新插件 — 复用 installFromRegistry，backend 会根据 entry_path 命中并走更新分支
  const update = async (p: RegistryPlugin) => {
    if (!p.download_url) {
      toast.error('该插件缺少下载地址');
      return;
    }
    setInstalling(p.entry_path || p.name);
    try {
      const res = await jspluginsApi.installFromRegistry(p.download_url);
      if (res?.success === false) {
        throw new Error(res.message || '更新失败');
      }
      toast.success(`已更新：${p.name} → v${p.version}`);
      setPlugins((prev) =>
        prev.map((x) =>
          x.entry_path === p.entry_path
            ? { ...x, installed: true, installed_version: x.version, has_update: false }
            : x
        )
      );
      onInstalled();
    } catch (err: any) {
      toast.error('更新失败：' + (err?.message || '未知错误'));
    } finally {
      setInstalling(null);
    }
  };

  // 首次打开时自动加载
  useEffect(() => {
    if (open && plugins.length === 0 && !loading) {
      loadRegistry(DEFAULT_REGISTRY_URL);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="🛒 浏览插件仓库"
      className="max-w-3xl"
    >
      <div className="space-y-4">
        {/* URL 输入 */}
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
              仓库 registry.json URL
            </label>
            <input
              value={registryUrl}
              onChange={(e) => setRegistryUrl(e.target.value)}
              placeholder={DEFAULT_REGISTRY_URL}
              className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm"
            />
          </div>
          <Button size="sm" onClick={() => loadRegistry()} disabled={loading}>
            {loading ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            )}
            {loading ? '加载中' : '加载'}
          </Button>
        </div>

        {lastLoadedUrl && (
          <p className="text-xs text-muted-foreground">
            已加载：<span className="font-mono">{lastLoadedUrl}</span>
          </p>
        )}

        {/* Plugin List */}
        <div className="max-h-[28rem] space-y-2 overflow-y-auto pr-1">
          {loading && plugins.length === 0 ? (
            <div className="flex h-32 items-center justify-center">
              <Spinner size={24} text="加载中…" />
            </div>
          ) : plugins.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              暂无插件数据，点击「加载」拉取仓库
            </div>
          ) : (
            plugins.map((p) => (
              <div
                key={p.entry_path || p.name}
                className="flex items-start justify-between gap-3 rounded-lg border border-border bg-card p-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate font-medium">{p.name}</p>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
                      v{p.version}
                    </span>
                    {p.has_update && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                        有更新
                      </span>
                    )}
                  </div>
                  {p.description && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {p.description}
                    </p>
                  )}
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {p.author && <>by {p.author} · </>}
                    {p.entry_path}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {p.homepage && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => window.open(p.homepage, '_blank')}
                      title="查看主页"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {p.installed && p.has_update && (
                    <Button
                      size="sm"
                      variant="default"
                      onClick={() => update(p)}
                      disabled={installing === (p.entry_path || p.name)}
                      title={`从 v${p.installed_version} 更新到 v${p.version}`}
                    >
                      {installing === (p.entry_path || p.name) ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <>
                          <ArrowUpCircle className="mr-1 h-3 w-3" />
                          更新
                        </>
                      )}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={() => install(p)}
                    disabled={installing === (p.entry_path || p.name) || p.installed}
                    variant={p.installed ? 'outline' : 'default'}
                  >
                    {installing === (p.entry_path || p.name) ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : p.installed ? (
                      '已装'
                    ) : (
                      <>
                        <Plus className="mr-1 h-3 w-3" />
                        安装
                      </>
                    )}
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex justify-end pt-2">
          <Button variant="outline" size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------------- Sub Components ---------------- */

function StatCard({
  icon: Icon,
  label,
  value,
  color,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  color: string;
}) {
  return (
    <div className="flex items-center gap-4 rounded-xl border border-border bg-card p-5 shadow-sm">
      <div className={cn('flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10', color)}>
        <Icon className="h-6 w-6" />
      </div>
      <div>
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-bold">{value}</p>
      </div>
    </div>
  );
}

function PluginCard({
  plugin,
  onToggle,
  onRestart,
  onUninstall,
  onLogs,
  onOpen,
}: {
  plugin: Plugin;
  onToggle: () => void;
  onRestart: () => void;
  onUninstall: () => void;
  onLogs: () => void;
  onOpen?: () => void;
}) {
  const enabled = !!plugin.enabled;
  const errored = plugin.status === 'error' || plugin.status === 'crashed';

  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-sm transition-shadow hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-base font-semibold">{plugin.name || plugin.id}</h3>
            {errored ? (
              <XCircle className="h-4 w-4 shrink-0 text-red-400" />
            ) : enabled ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0 text-muted-foreground" />
            )}
          </div>
          {plugin.version && (
            <p className="mt-0.5 font-mono text-xs text-muted-foreground">v{plugin.version}</p>
          )}
          {plugin.description && (
            <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">
              {plugin.description}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-muted-foreground">
            {plugin.author && <span>by {plugin.author}</span>}
            {plugin.entry_path && (
              <>
                {plugin.author && <span>·</span>}
                <span className="font-mono">{plugin.entry_path}</span>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={enabled ? 'outline' : 'default'}
          onClick={onToggle}
        >
          <Power className="mr-1.5 h-3.5 w-3.5" />
          {enabled ? '停用' : '启用'}
        </Button>

        {/* 启用且有 entry_path 时显示「打开」按钮：弹 iframe modal 而非 URL 跳转 */}
        {enabled && plugin.entry_path && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onOpen?.()}
            title="打开插件页面"
          >
            <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
            打开
          </Button>
        )}

        <Button size="sm" variant="ghost" onClick={onRestart} title="重启插件">
          <RotateCw className="h-3.5 w-3.5" />
        </Button>
        <Button size="sm" variant="ghost" onClick={onLogs} title="查看日志">
          <FileText className="h-3.5 w-3.5" />
        </Button>
        <div className="ml-auto">
          <Button
            size="sm"
            variant="ghost"
            onClick={onUninstall}
            title="卸载插件"
            className="text-red-400 hover:text-red-500"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}