import { Music2, ListMusic, Disc3 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({ icon: Icon = Music2, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-16 text-center', className)}>
      <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-primary/20 to-pink-500/20">
        <Icon className="h-8 w-8 text-primary" />
      </div>
      <h3 className="text-lg font-semibold">{title}</h3>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export const EmptyLibrary = () => (
  <EmptyState
    icon={Music2}
    title="音乐库空空如也"
    description="去设置页面扫描音乐目录，把你的本地音乐添加进来吧"
  />
);

export const EmptyPlaylists = () => (
  <EmptyState
    icon={ListMusic}
    title="还没有歌单"
    description="新建一个歌单，把喜欢的歌曲整理起来"
  />
);

export const EmptyArtists = () => (
  <EmptyState
    icon={Disc3}
    title="暂无歌手"
    description="请先在设置中添加音乐目录并扫描"
  />
);
