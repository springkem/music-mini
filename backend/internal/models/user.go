package models

import (
	"errors"
	"time"
)

// 用户角色常量
const (
	RoleAdmin = "admin" // 管理员
	RoleUser  = "user"  // 普通用户
)

// 用户相关错误
var (
	ErrUserNotFound     = errors.New("user not found")
	ErrUsernameConflict = errors.New("username already exists")
	ErrInvalidUserRole  = errors.New("invalid user role")
	ErrLastAdmin        = errors.New("cannot delete the last admin")
	ErrUserDisabled     = errors.New("user account is disabled")
	ErrPasswordTooShort = errors.New("password is too short")
)

// User 用户结构体
type User struct {
	ID           int64      `json:"id"`                      // 用户ID
	Username     string     `json:"username"`                // 用户名（唯一）
	PasswordHash string     `json:"-"`                       // bcrypt 密码哈希（不暴露给客户端）
	DisplayName  string     `json:"display_name"`            // 显示名称
	Role         string     `json:"role"`                    // 角色：admin / user
	IsActive     bool       `json:"is_active"`               // 是否启用
	CreatedAt    time.Time  `json:"created_at"`              // 创建时间
	UpdatedAt    time.Time  `json:"updated_at"`              // 更新时间
	LastLoginAt  *time.Time `json:"last_login_at,omitempty"` // 最后登录时间
}

// CreateUserRequest 创建用户请求
type CreateUserRequest struct {
	Username    string `json:"username"`               // 用户名
	Password    string `json:"password"`               // 密码（明文，服务端 bcrypt 哈希）
	DisplayName string `json:"display_name,omitempty"` // 显示名称（可选）
	Role        string `json:"role,omitempty"`         // 角色（可选，默认 user）
}

// UpdateUserRequest 编辑用户请求
type UpdateUserRequest struct {
	DisplayName *string `json:"display_name,omitempty"` // 显示名称（可选更新）
	Role        *string `json:"role,omitempty"`         // 角色（可选更新）
	IsActive    *bool   `json:"is_active,omitempty"`    // 是否启用（可选更新）
}

// ResetPasswordRequest 重置密码请求
type ResetPasswordRequest struct {
	Password string `json:"password"` // 新密码（明文）
}

// UserResponse 用户响应（不含密码哈希）
type UserResponse struct {
	ID          int64      `json:"id"`
	Username    string     `json:"username"`
	DisplayName string     `json:"display_name"`
	Role        string     `json:"role"`
	IsActive    bool       `json:"is_active"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`
	LastLoginAt *time.Time `json:"last_login_at,omitempty"`
}

// ToUserResponse 将 User 转为 UserResponse（去除敏感字段）
func (u *User) ToResponse() UserResponse {
	return UserResponse{
		ID:          u.ID,
		Username:    u.Username,
		DisplayName: u.DisplayName,
		Role:        u.Role,
		IsActive:    u.IsActive,
		CreatedAt:   u.CreatedAt,
		UpdatedAt:   u.UpdatedAt,
		LastLoginAt: u.LastLoginAt,
	}
}

// UserListResponse 用户列表响应
type UserListResponse struct {
	Users []UserResponse `json:"users"`
}

// UserCreateResponse 创建用户响应
type UserCreateResponse = UserResponse

// CurrentUserResponse /auth/me 响应
type CurrentUserResponse = UserResponse
