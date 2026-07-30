import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface SpinnerProps {
  className?: string;
  size?: number;
  text?: string;
}

export function Spinner({ className, size = 24, text }: SpinnerProps) {
  return (
    <div className={cn('flex items-center gap-3 text-muted-foreground', className)}>
      <Loader2 className="animate-spin" style={{ width: size, height: size }} />
      {text && <span className="text-sm">{text}</span>}
    </div>
  );
}

export function FullPageSpinner() {
  return (
    <div className="flex h-full min-h-[300px] w-full items-center justify-center">
      <Spinner size={36} text="加载中…" />
    </div>
  );
}
