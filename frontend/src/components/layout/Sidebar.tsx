import { NavLink } from 'react-router-dom';
import {
  Library,
  ListMusic,
  // Mic2,  // 暂时隐藏 — 2026-07-09 (Artists page)
  Settings,
  Headphones,
  Puzzle,
  // Globe,     // 暂时隐藏 — 2026-07-27（哥要求隐藏在线功能）
  Sparkles,
  // Disc3,  // 暂时隐藏 — 2026-07-06 (Albums page)
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const NAV: NavItem[] = [
  { to: '/', label: '音乐库', icon: Library },
  { to: '/recommend', label: '推荐', icon: Sparkles },
  { to: '/playlists', label: '歌单', icon: ListMusic },
  // { to: '/albums', label: '专辑', icon: Disc3 },  // 暂时隐藏 — 2026-07-06
  // { to: '/online', label: '在线', icon: Globe },  // 暂时隐藏 — 2026-07-27（哥要求隐藏在线功能）
  // { to: '/artists', label: '歌手', icon: Mic2 },  // 暂时隐藏 — 2026-07-09
  { to: '/plugins', label: '插件', icon: Puzzle },
  // 2026-07-20: 「用户管理」从左侧栏移走，改放到「设置」页中入口。
  { to: '/settings', label: '设置', icon: Settings },
];

export function Sidebar() {
  const username = useAuthStore((s) => s.username);
  const role = useAuthStore((s) => s.role);
  const isAdmin = role === 'admin';
  const visibleNav = NAV.filter((item) => !item.adminOnly || isAdmin);

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-border bg-background-soft">
      <div className="flex h-16 items-center gap-3 px-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg gradient-brand">
          <Headphones className="h-5 w-5 text-white" />
        </div>
        <div>
          <p className="text-sm font-semibold leading-tight">Music Pro</p>
          <p className="text-xs text-muted-foreground leading-tight">私人音乐空间</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-2">
        {visibleNav.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              )
            }
          >
            <item.icon className="h-4 w-4" />
            {item.label}
          </NavLink>
        ))}
      </nav>

      {/* 2026-07-20: 退出登錄 / 用戶管理统一搬到「设置」页里。
          左侧栏仅保留 brand header + nav，剩余空间用 user 信息条收尾。 */}
      <div className="border-t border-border p-4">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <div className="flex h-7 w-7 items-center justify-center rounded-full gradient-brand text-xs font-bold text-white">
            {(username || '?').charAt(0).toUpperCase()}
          </div>
          <span className="truncate">{username || 'guest'}</span>
        </div>
      </div>
    </aside>
  );
}
