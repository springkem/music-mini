package database

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	sq "github.com/Masterminds/squirrel"

	"songloft/internal/models"
)

// UserFilter 用户过滤条件
type UserFilter struct {
	Role            string
	Keyword         string
	Limit           int
	Offset          int
	OrderBy         string
	Order           string
	IncludeInactive bool // 为 true 时同时返回 is_active=0 的用户
}

// userOrderWhitelist 排序字段白名单
var userOrderWhitelist = map[string]struct{}{
	"id": {}, "username": {}, "role": {}, "is_active": {},
	"created_at": {}, "updated_at": {}, "last_login_at": {},
}

// UserRepository 用户仓储
type UserRepository struct {
	db *sql.DB
}

// NewUserRepository 构造用户仓储
func NewUserRepository(db *sql.DB) *UserRepository {
	return &UserRepository{db: db}
}

// scanUser 从 sql.Row/Rows 扫描出一个 *User
func scanUser(row interface {
	Scan(dest ...any) error
}) (*models.User, error) {
	var u models.User
	var lastLogin sql.NullTime
	err := row.Scan(
		&u.ID,
		&u.Username,
		&u.PasswordHash,
		&u.DisplayName,
		&u.Role,
		&u.IsActive,
		&u.CreatedAt,
		&u.UpdatedAt,
		&lastLogin,
	)
	if err != nil {
		return nil, err
	}
	if lastLogin.Valid {
		u.LastLoginAt = &lastLogin.Time
	}
	return &u, nil
}

// GetByID 按 ID 查询用户，找不到返回 ErrNotFound
func (r *UserRepository) GetByID(ctx context.Context, id int64) (*models.User, error) {
	row := r.db.QueryRowContext(ctx,
		`SELECT id, username, password_hash, display_name, role, is_active, created_at, updated_at, last_login_at
		 FROM users WHERE id = ?`, id)
	u, err := scanUser(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("get user by id: %w", err)
	}
	return u, nil
}

// GetByUsername 按用户名查询用户，找不到返回 ErrNotFound
func (r *UserRepository) GetByUsername(ctx context.Context, username string) (*models.User, error) {
	row := r.db.QueryRowContext(ctx,
		`SELECT id, username, password_hash, display_name, role, is_active, created_at, updated_at, last_login_at
		 FROM users WHERE username = ?`, username)
	u, err := scanUser(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("get user by username: %w", err)
	}
	return u, nil
}

// List 列出用户（支持过滤和分页）
func (r *UserRepository) List(ctx context.Context, filter *UserFilter) ([]*models.User, error) {
	if filter == nil {
		filter = &UserFilter{}
	}
	sb := sq.Select(
		"id", "username", "password_hash", "display_name", "role",
		"is_active", "created_at", "updated_at", "last_login_at",
	).From("users")

	if filter.Role != "" {
		sb = sb.Where(sq.Eq{"role": filter.Role})
	}
	if filter.Keyword != "" {
		sb = sb.Where(sq.Like{"username": "%" + filter.Keyword + "%"})
	}

	// 默认仅列出启用用户（is_active=1），避免软删除用户仍然出现在列表中
	if !filter.IncludeInactive {
		sb = sb.Where(sq.Eq{"is_active": 1})
	}

	sb = applyOrder(sb, filter.OrderBy, filter.Order, "id ASC", userOrderWhitelist, "")
	sb = applyPagination(sb, filter.Limit, filter.Offset)

	query, args, err := sb.ToSql()
	if err != nil {
		return nil, fmt.Errorf("list users: build query: %w", err)
	}

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list users: query: %w", err)
	}
	defer rows.Close()

	var users []*models.User
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, fmt.Errorf("list users: scan: %w", err)
		}
		users = append(users, u)
	}
	return users, rows.Err()
}

// CountAdmins 统计启用的 admin 用户数量
func (r *UserRepository) CountActiveAdmins(ctx context.Context) (int64, error) {
	var count int64
	err := r.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM users WHERE role = ? AND is_active = 1`, models.RoleAdmin).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("count active admins: %w", err)
	}
	return count, nil
}

// Count 返回用户总数（用于判断是否首次启动）
func (r *UserRepository) Count(ctx context.Context) (int64, error) {
	var count int64
	err := r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("count users: %w", err)
	}
	return count, nil
}

// Create 创建用户，返回自增 ID
func (r *UserRepository) Create(ctx context.Context, u *models.User) error {
	result, err := r.db.ExecContext(ctx,
		`INSERT INTO users (username, password_hash, display_name, role, is_active, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		u.Username, u.PasswordHash, u.DisplayName, u.Role, boolToInt(u.IsActive), time.Now(), time.Now())
	if err != nil {
		return fmt.Errorf("create user: %w", err)
	}
	id, err := result.LastInsertId()
	if err != nil {
		return fmt.Errorf("create user: last insert id: %w", err)
	}
	u.ID = id
	return nil
}

// Update 更新用户的 display_name / role / is_active
func (r *UserRepository) Update(ctx context.Context, id int64, req *models.UpdateUserRequest) error {
	// 动态构建 SET 子句
	updates := make(map[string]interface{})
	if req.DisplayName != nil {
		updates["display_name"] = *req.DisplayName
	}
	if req.Role != nil {
		updates["role"] = *req.Role
	}
	if req.IsActive != nil {
		updates["is_active"] = boolToInt(*req.IsActive)
	}
	if len(updates) == 0 {
		return nil // 无需更新
	}
	updates["updated_at"] = time.Now()

	sb := sq.Update("users")
	for col, val := range updates {
		sb = sb.Set(col, val)
	}
	sb = sb.Where(sq.Eq{"id": id})

	query, args, err := sb.ToSql()
	if err != nil {
		return fmt.Errorf("update user: build query: %w", err)
	}

	result, err := r.db.ExecContext(ctx, query, args...)
	if err != nil {
		return fmt.Errorf("update user: exec: %w", err)
	}
	rows, _ := result.RowsAffected()
	if rows == 0 {
		return ErrNotFound
	}
	return nil
}

// UpdatePassword 更新密码哈希
func (r *UserRepository) UpdatePassword(ctx context.Context, id int64, passwordHash string) error {
	result, err := r.db.ExecContext(ctx,
		`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`,
		passwordHash, time.Now(), id)
	if err != nil {
		return fmt.Errorf("update password: %w", err)
	}
	rows, _ := result.RowsAffected()
	if rows == 0 {
		return ErrNotFound
	}
	return nil
}

// UpdateLastLogin 更新最后登录时间
func (r *UserRepository) UpdateLastLogin(ctx context.Context, id int64) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE users SET last_login_at = ? WHERE id = ?`, time.Now(), id)
	if err != nil {
		return fmt.Errorf("update last login: %w", err)
	}
	return nil
}

// SoftDelete 软删除用户（is_active = 0）
func (r *UserRepository) SoftDelete(ctx context.Context, id int64) error {
	result, err := r.db.ExecContext(ctx,
		`UPDATE users SET is_active = 0, updated_at = ? WHERE id = ?`,
		time.Now(), id)
	if err != nil {
		return fmt.Errorf("soft delete user: %w", err)
	}
	rows, _ := result.RowsAffected()
	if rows == 0 {
		return ErrNotFound
	}
	return nil
}

// HardDeleteByUsername 物理删除指定用户名的用户（无论是否软删除）。
// 用于解决"前端列表看不到但 DB UNIQUE 约束冲突"的尴尬场景：
// 当用户已被软删除但同名用户名仍在表中时，重新创建同名用户会因 UNIQUE 失败。
// 调用方需自行判断是否安全（一般用于创建新用户时清理同名旧记录）。
// 返回值: 影响的行数（0 = 未找到；1 = 已删除）
func (r *UserRepository) HardDeleteByUsername(ctx context.Context, username string) (int64, error) {
	result, err := r.db.ExecContext(ctx,
		`DELETE FROM users WHERE username = ?`, username)
	if err != nil {
		return 0, fmt.Errorf("hard delete user by username: %w", err)
	}
	rows, _ := result.RowsAffected()
	return rows, nil
}

// boolToInt 将 bool 转为 SQLite 的 0/1
func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}
