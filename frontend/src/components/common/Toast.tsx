import { useEffect } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { useUiStore } from '@/stores/ui';

const colorByType: Record<string, string> = {
  success: 'border-emerald-500/40 bg-emerald-500/10',
  error: 'border-red-500/40 bg-red-500/10',
  info: 'border-primary/40 bg-primary/10',
};

const iconByType: Record<string, React.ReactNode> = {
  success: <CheckCircle2 className="h-5 w-5 text-emerald-400" />,
  error: <AlertCircle className="h-5 w-5 text-red-400" />,
  info: <Info className="h-5 w-5 text-primary" />,
};

export function ToastContainer() {
  const toasts = useUiStore((s) => s.toasts);
  const remove = useUiStore((s) => s.removeToast);

  return (
    <div className="pointer-events-none fixed bottom-24 right-6 z-50 flex w-80 flex-col gap-2">
      {toasts.map((t) => (
        <ToastItem key={t.id} {...t} onClose={() => remove(t.id)} />
      ))}
    </div>
  );
}

function ToastItem(props: {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
  onClose: () => void;
}) {
  const { type, message, onClose } = props;
  useEffect(() => {
    const tm = setTimeout(onClose, 3500);
    return () => clearTimeout(tm);
  }, [onClose]);

  return (
    <div
      className={`pointer-events-auto flex items-start gap-3 rounded-lg border px-4 py-3 shadow-lg backdrop-blur ${colorByType[type]}`}
    >
      {iconByType[type]}
      <p className="flex-1 text-sm text-foreground">{message}</p>
      <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
