import { useState } from 'react';
import { Modal } from '@/components/common/Modal';
import { Button } from '@/components/ui/button';
import { adminApi, type UserResponse } from '@/lib/api';
import { toast } from '@/stores/ui';

interface ResetPasswordModalProps {
  open: boolean;
  onClose: () => void;
  user: UserResponse;
  onReset: () => void;
}

export function ResetPasswordModal({ open, onClose, user, onReset }: ResetPasswordModalProps) {
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) return;
    setLoading(true);
    try {
      await adminApi.resetPassword(user.id, { password });
      onReset();
      setPassword('');
      onClose();
    } catch (e: any) {
      let msg = '重置失败';
      try {
        const body = await e.response?.json?.();
        msg = body?.error || msg;
      } catch { /* ignore */ }
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    if (!loading) {
      setPassword('');
      onClose();
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title={`重置密码 - ${user.username}`}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">新密码 *</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoFocus
            minLength={6}
            className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
          />
          <p className="text-xs text-muted-foreground">至少6位</p>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" type="button" onClick={handleClose} disabled={loading}>
            取消
          </Button>
          <Button type="submit" disabled={loading}>
            {loading ? '重置中…' : '确认重置'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}