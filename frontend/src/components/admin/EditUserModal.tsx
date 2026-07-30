import { useState, useEffect } from 'react';
import { Modal } from '@/components/common/Modal';
import { Button } from '@/components/ui/button';
import { adminApi, type UserResponse } from '@/lib/api';
import { toast } from '@/stores/ui';

interface EditUserModalProps {
  open: boolean;
  onClose: () => void;
  user: UserResponse;
  onUpdated: (user: UserResponse) => void;
}

export function EditUserModal({ open, onClose, user, onUpdated }: EditUserModalProps) {
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState('user');
  const [isActive, setIsActive] = useState(true);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (open && user) {
      setDisplayName(user.display_name || '');
      setRole(user.role);
      setIsActive(user.is_active);
    }
  }, [open, user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const updated = await adminApi.updateUser(user.id, {
        display_name: displayName.trim(),
        role,
        is_active: isActive,
      });
      onUpdated(updated);
      onClose();
    } catch (e: any) {
      let msg = '更新失败';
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
    if (!loading) onClose();
  };

  return (
    <Modal open={open} onClose={handleClose} title={`编辑用户 - ${user.username}`}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">显示名称</label>
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">角色</label>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
          >
            <option value="user">普通用户</option>
            <option value="admin">管理员</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">状态</label>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setIsActive(true)}
              className={`h-9 rounded-md px-3 text-sm transition-colors ${
                isActive
                  ? 'bg-primary text-primary-foreground'
                  : 'border border-border bg-background hover:bg-accent'
              }`}
            >
              启用
            </button>
            <button
              type="button"
              onClick={() => setIsActive(false)}
              className={`h-9 rounded-md px-3 text-sm transition-colors ${
                !isActive
                  ? 'bg-destructive text-destructive-foreground'
                  : 'border border-border bg-background hover:bg-accent'
              }`}
            >
              禁用
            </button>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" type="button" onClick={handleClose} disabled={loading}>
            取消
          </Button>
          <Button type="submit" disabled={loading}>
            {loading ? '保存中…' : '保存'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}