import { Modal } from './Modal';
import { Button } from '@/components/ui/button';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'default' | 'destructive';
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  loading?: boolean;
}

/**
 * 替代 window.confirm() 的确认对话框：
 * - 不受浏览器 confirm 拦截 / iframe 沙箱影响
 * - 支持 loading 状态防双击
 * - 支持 destructive 红色按钮
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmText = '确认',
  cancelText = '取消',
  variant = 'default',
  onConfirm,
  onCancel,
  loading = false,
}: ConfirmDialogProps) {
  const handleConfirm = () => {
    if (loading) return;
    void onConfirm();
  };

  return (
    <Modal open={open} onClose={loading ? () => {} : onCancel} title={title}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground whitespace-pre-line">{message}</p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel} disabled={loading}>
            {cancelText}
          </Button>
          <Button
            variant={variant}
            onClick={handleConfirm}
            disabled={loading}
          >
            {loading ? '处理中…' : confirmText}
          </Button>
        </div>
      </div>
    </Modal>
  );
}