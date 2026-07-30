package services

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"golang.org/x/crypto/bcrypt"

	"songloft/internal/database"
	"songloft/internal/models"
)

// UserRepository 是 UserService 依赖的用户仓储接口
type UserRepository interface {
	GetByID(ctx context.Context, id int64) (*models.User, error)
	GetByUsername(ctx context.Context, username string) (*models.User, error)
	List(ctx context.Context, filter *database.UserFilter) ([]*models.User, error)
	CountActiveAdmins(ctx context.Context) (int64, error)
	Count(ctx context.Context) (int64, error)
	Create(ctx context.Context, u *models.User) error
	Update(ctx context.Context, id int64, req *models.UpdateUserRequest) error
	UpdatePassword(ctx context.Context, id int64, passwordHash string) error
	UpdateLastLogin(ctx context.Context, id int64) error
	SoftDelete(ctx context.Context, id int64) error
	HardDeleteByUsername(ctx context.Context, username string) (int64, error)
}

const (
	bcryptCost       = 10      // bcrypt 哈希成本
	minPasswordLen   = 6       // 密码最小长度
	defaultAdminUser = "admin" // 默认管理员用户名
)

// UserService 用户服务
type UserService struct {
	repo UserRepository
}

// NewUserService 创建用户服务
func NewUserService(repo UserRepository) *UserService {
	return &UserService{repo: repo}
}

// hashPassword 对密码进行 bcrypt 哈希
func hashPassword(password string) (string, error) {
	bytes, err := bcrypt.GenerateFromPassword([]byte(password), bcryptCost)
	if err != nil {
		return "", fmt.Errorf("hash password: %w", err)
	}
	return string(bytes), nil
}

// verifyPassword 验证密码
func verifyPassword(passwordHash, password string) bool {
	err := bcrypt.CompareHashAndPassword([]byte(passwordHash), []byte(password))
	return err == nil
}

// SeedAdmin 首次启动时创建默认 admin 账号。
// 如果 users 表已有记录则跳过。
func (s *UserService) SeedAdmin(ctx context.Context, username, password string) error {
	// 检查是否已有用户
	count, err := s.repo.Count(ctx)
	if err != nil {
		return fmt.Errorf("seed admin: count users: %w", err)
	}
	if count > 0 {
		return nil // 已有用户，跳过 seed
	}

	if username == "" {
		username = defaultAdminUser
	}
	if password == "" {
		password = defaultAdminUser
	}

	hash, err := hashPassword(password)
	if err != nil {
		return fmt.Errorf("seed admin: %w", err)
	}

	admin := &models.User{
		Username:     username,
		PasswordHash: hash,
		DisplayName:  "管理员",
		Role:         models.RoleAdmin,
		IsActive:     true,
	}
	if err := s.repo.Create(ctx, admin); err != nil {
		return fmt.Errorf("seed admin: create: %w", err)
	}
	return nil
}

// Authenticate 验证用户名密码，返回用户对象
func (s *UserService) Authenticate(ctx context.Context, username, password string) (*models.User, error) {
	user, err := s.repo.GetByUsername(ctx, username)
	if err != nil {
		if errors.Is(err, database.ErrNotFound) {
			return nil, models.ErrInvalidCredentials
		}
		return nil, fmt.Errorf("authenticate: %w", err)
	}

	if !user.IsActive {
		return nil, models.ErrUserDisabled
	}

	if !verifyPassword(user.PasswordHash, password) {
		return nil, models.ErrInvalidCredentials
	}

	return user, nil
}

// ListUsers 列出所有用户
func (s *UserService) ListUsers(ctx context.Context) ([]*models.User, error) {
	return s.repo.List(ctx, &database.UserFilter{
		OrderBy: "id",
		Order:   "ASC",
	})
}

// CreateUser 创建用户
func (s *UserService) CreateUser(ctx context.Context, req *models.CreateUserRequest) (*models.User, error) {
	// 校验用户名
	req.Username = strings.TrimSpace(req.Username)
	if req.Username == "" {
		return nil, fmt.Errorf("用户名不能为空")
	}

	// 校验密码
	if len(req.Password) < minPasswordLen {
		return nil, models.ErrPasswordTooShort
	}

	// 校验角色
	if req.Role == "" {
		req.Role = models.RoleUser
	}
	if req.Role != models.RoleAdmin && req.Role != models.RoleUser {
		return nil, models.ErrInvalidUserRole
	}

	// 不再预检用户名存在性，直接交给 INSERT + DB UNIQUE 约束判定。
	// INSERT 失败时判断：
	//   1) 若为 UNIQUE 冲突 → 检查是否撞到软删除用户，是则 hard-delete 后重试；否则返 ErrUsernameConflict
	//   2) 其他错误 → 透传 + wrap

	hash, err := hashPassword(req.Password)
	if err != nil {
		return nil, err
	}

	user := &models.User{
		Username:     req.Username,
		PasswordHash: hash,
		DisplayName:  req.DisplayName,
		Role:         req.Role,
		IsActive:     true,
	}
	if err := s.repo.Create(ctx, user); err != nil {
		if isUniqueUsernameViolation(err) {
			// UNIQUE 冲突：尝试清理可能存在的软删除用户后重试一次。
			// 这样可以解决「列表看不到但 DB 唯一约束冲突」的用户体验问题。
			if deleted, derr := s.repo.HardDeleteByUsername(ctx, req.Username); derr == nil && deleted > 0 {
				if err2 := s.repo.Create(ctx, user); err2 == nil {
					return user, nil
				} else if isUniqueUsernameViolation(err2) {
					return nil, models.ErrUsernameConflict
				} else {
					return nil, fmt.Errorf("create user after hard delete: %w", err2)
				}
			}
			return nil, models.ErrUsernameConflict
		}
		return nil, fmt.Errorf("create user: %w", err)
	}

	return user, nil
}

// isUniqueUsernameViolation 判断错误是否为 users.username UNIQUE 约束冲突
// 兼容 SQLite / MySQL / Postgres 三种驱动嘅典型错误信息格式
func isUniqueUsernameViolation(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	switch {
	case strings.Contains(msg, "unique constraint failed: users.username"):
		return true // SQLite
	case strings.Contains(msg, "duplicate entry") && strings.Contains(msg, "username"):
		return true // MySQL
	case strings.Contains(msg, "duplicate key value") && strings.Contains(msg, "username"):
		return true // Postgres
	}
	return false
}

// UpdateUser 更新用户信息
func (s *UserService) UpdateUser(ctx context.Context, id int64, req *models.UpdateUserRequest) (*models.User, error) {
	_, err := s.repo.GetByID(ctx, id)
	if err != nil {
		if errors.Is(err, database.ErrNotFound) {
			return nil, models.ErrUserNotFound
		}
		return nil, err
	}

	// 验证角色
	if req.Role != nil && *req.Role != models.RoleAdmin && *req.Role != models.RoleUser {
		return nil, models.ErrInvalidUserRole
	}

	if err := s.repo.Update(ctx, id, req); err != nil {
		return nil, err
	}

	// 重新查询返回最新数据
	return s.repo.GetByID(ctx, id)
}

// DeleteUser 软删除用户
func (s *UserService) DeleteUser(ctx context.Context, id int64) error {
	user, err := s.repo.GetByID(ctx, id)
	if err != nil {
		if errors.Is(err, database.ErrNotFound) {
			return models.ErrUserNotFound
		}
		return err
	}

	// 不允许删除最后一个 admin
	if user.Role == models.RoleAdmin {
		count, err := s.repo.CountActiveAdmins(ctx)
		if err != nil {
			return fmt.Errorf("delete user: count admins: %w", err)
		}
		if count <= 1 {
			return models.ErrLastAdmin
		}
	}

	return s.repo.SoftDelete(ctx, id)
}

// ResetPassword 重置密码
func (s *UserService) ResetPassword(ctx context.Context, id int64, password string) error {
	if len(password) < minPasswordLen {
		return models.ErrPasswordTooShort
	}

	// 确认用户存在
	_, err := s.repo.GetByID(ctx, id)
	if err != nil {
		if errors.Is(err, database.ErrNotFound) {
			return models.ErrUserNotFound
		}
		return err
	}

	hash, err := hashPassword(password)
	if err != nil {
		return err
	}

	return s.repo.UpdatePassword(ctx, id, hash)
}

// GetUserByID 获取用户
func (s *UserService) GetUserByID(ctx context.Context, id int64) (*models.User, error) {
	user, err := s.repo.GetByID(ctx, id)
	if err != nil {
		if errors.Is(err, database.ErrNotFound) {
			return nil, models.ErrUserNotFound
		}
		return nil, err
	}
	return user, nil
}

// GetUserByUsername 按用户名获取用户
func (s *UserService) GetUserByUsername(ctx context.Context, username string) (*models.User, error) {
	user, err := s.repo.GetByUsername(ctx, username)
	if err != nil {
		if errors.Is(err, database.ErrNotFound) {
			return nil, models.ErrUserNotFound
		}
		return nil, err
	}
	return user, nil
}

// UpdateLastLogin 更新最后登录时间
func (s *UserService) UpdateLastLogin(ctx context.Context, id int64) error {
	return s.repo.UpdateLastLogin(ctx, id)
}
