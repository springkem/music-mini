import { useEffect, useState, useCallback } from 'react';
import { Plus, Pencil, Trash2, Key, Shield, User } from 'lucide-react';
import { adminApi, type UserResponse } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/common/Spinner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { toast } from '@/stores/ui';
import { CreateUserModal } from '@/components/admin/CreateUserModal';
import { EditUserModal } from '@/components/admin/EditUserModal';
import { ResetPasswordModal } from '@/components/admin/ResetPasswordModal';

export default function UsersPage() {
  const [users, setUsers] = useState<UserResponse[]>([]);
  const [loading, setLoading] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [editUser, setEditUser] = useState<UserResponse | null>(null);
  const [resetPwdUser, setResetPwdUser] = useState<UserResponse | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserResponse | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const data = await adminApi.listUsers();
      setUsers(data.users || []);
    } catch {
      toast.error('加载用户列表失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const handleCreate = (user: UserResponse) => {
    setShowCreate(false);
    toast.success(`用户 ${user.username} 创建成功`);
    loadUsers();
  };

  const handleEdit = (user: UserResponse) => {
    setEditUser(null);
    toast.success(`用户 ${user.username} 更新成功`);
    loadUsers();
  };

  const handleResetPwd = () => {
    setResetPwdUser(null);
    toast.success('密码重置成功');
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await adminApi.deleteUser(deleteTarget.id);
      toast.success(`用户 ${deleteTarget.username} 已删除`);
      setDeleteTarget(null);
      loadUsers();
    } catch (e: any) {
      let msg = '删除失败';
      try {
        const body = await e.response?.json?.();
        msg = body?.error || msg;
      } catch { /* ignore */ }
      toast.error(msg);
    } finally {
      setDeleting(false);
    }
  };

  const roleBadge = (role: string) => {
    if (role === 'admin') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">
          <Shield className="h-3 w-3" /> 管理员
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
        <User className="h-3 w-3" /> 普通用户
      </span>
    );
  };

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-4xl px-6 py-8">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">用户管理</h1>
            <p className="text-sm text-muted-foreground">管理系统用户及其权限</p>
          </div>
          <Button onClick={() => setShowCreate(true)}>
            <Plus className="mr-2 h-4 w-4" /> 新增用户
          </Button>
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : (
          <div className="rounded-lg border border-border">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">用户名</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">显示名称</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">角色</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">状态</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">最后登录</th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-muted-foreground">操作</th>
                </tr>
              </thead>
              <tbody>
                {users.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center text-sm text-muted-foreground">
                      暂无用户
                    </td>
                  </tr>
                ) : (
                  users.map((u) => (
                    <tr key={u.id} className="border-b border-border hover:bg-muted/30">
                      <td className="px-4 py-3 text-sm font-medium">{u.username}</td>
                      <td className="px-4 py-3 text-sm text-muted-foreground">{u.display_name || '-'}</td>
                      <td className="px-4 py-3">{roleBadge(u.role)}</td>
                      <td className="px-4 py-3">
                        {u.is_active ? (
                          <span className="text-xs text-emerald-500">正常</span>
                        ) : (
                          <span className="text-xs text-red-500">已禁用</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {u.last_login_at
                          ? new Date(u.last_login_at).toLocaleString('zh-CN')
                          : '从未登录'}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setEditUser(u)}
                            title="编辑"
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setResetPwdUser(u)}
                            title="重置密码"
                          >
                            <Key className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteTarget(u)}
                            title="删除"
                          >
                            <Trash2 className="h-4 w-4 text-red-500" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 新增用户 */}
      <CreateUserModal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        onCreated={handleCreate}
      />

      {/* 编辑用户 */}
      {editUser && (
        <EditUserModal
          open={!!editUser}
          onClose={() => setEditUser(null)}
          user={editUser}
          onUpdated={handleEdit}
        />
      )}

      {/* 重置密码 */}
      {resetPwdUser && (
        <ResetPasswordModal
          open={!!resetPwdUser}
          onClose={() => setResetPwdUser(null)}
          user={resetPwdUser}
          onReset={handleResetPwd}
        />
      )}

      {/* 删除确认 */}
      <ConfirmDialog
        open={!!deleteTarget}
        title="删除用户"
        message={`确定要删除用户「${deleteTarget?.username}」吗？删除后该用户将无法登录。`}
        confirmText="删除"
        variant="destructive"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        loading={deleting}
      />
    </div>
  );
}