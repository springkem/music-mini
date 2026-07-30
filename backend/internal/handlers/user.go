package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"songloft/internal/models"
	"songloft/internal/services"

	"github.com/go-chi/chi/v5"
)

// UserHandler 用户管理处理器
type UserHandler struct {
	userService *services.UserService
}

// NewUserHandler 创建用户管理处理器
func NewUserHandler(userService *services.UserService) *UserHandler {
	return &UserHandler{userService: userService}
}

// ListUsers 列出所有用户
// GET /admin/users
func (h *UserHandler) ListUsers(w http.ResponseWriter, r *http.Request) {
	users, err := h.userService.ListUsers(r.Context())
	if err != nil {
		respondError(w, http.StatusInternalServerError, "获取用户列表失败", err)
		return
	}

	resp := make([]models.UserResponse, 0, len(users))
	for _, u := range users {
		resp = append(resp, u.ToResponse())
	}
	respondJSON(w, http.StatusOK, models.UserListResponse{Users: resp})
}

// CreateUser 创建用户
// POST /admin/users
func (h *UserHandler) CreateUser(w http.ResponseWriter, r *http.Request) {
	var req models.CreateUserRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "无效的请求数据", err)
		return
	}

	user, err := h.userService.CreateUser(r.Context(), &req)
	if err != nil {
		status := http.StatusInternalServerError
		msg := "创建用户失败"
		switch {
		case errors.Is(err, models.ErrUsernameConflict):
			status = http.StatusConflict
			msg = "用户名已被占用"
		case errors.Is(err, models.ErrPasswordTooShort):
			status = http.StatusBadRequest
			msg = "密码至少6位"
		case errors.Is(err, models.ErrInvalidUserRole):
			status = http.StatusBadRequest
			msg = "无效的用户角色"
		default:
			// ⬇️ 把底层错误一并返回给前端，便于排查
			msg = "创建用户失败: " + err.Error()
		}
		respondError(w, status, msg, err)
		return
	}

	respondJSON(w, http.StatusOK, user.ToResponse())
}

// UpdateUser 编辑用户
// PUT /admin/users/{id}
func (h *UserHandler) UpdateUser(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		respondError(w, http.StatusBadRequest, "无效的用户ID", err)
		return
	}

	var req models.UpdateUserRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "无效的请求数据", err)
		return
	}

	user, err := h.userService.UpdateUser(r.Context(), id, &req)
	if err != nil {
		status := http.StatusInternalServerError
		msg := "更新用户失败"
		switch {
		case errors.Is(err, models.ErrUserNotFound):
			status = http.StatusNotFound
			msg = "用户不存在"
		case errors.Is(err, models.ErrInvalidUserRole):
			status = http.StatusBadRequest
			msg = "无效的用户角色"
		}
		respondError(w, status, msg, err)
		return
	}

	respondJSON(w, http.StatusOK, user.ToResponse())
}

// DeleteUser 删除用户（软删除）
// DELETE /admin/users/{id}
func (h *UserHandler) DeleteUser(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		respondError(w, http.StatusBadRequest, "无效的用户ID", err)
		return
	}

	if err := h.userService.DeleteUser(r.Context(), id); err != nil {
		status := http.StatusInternalServerError
		msg := "删除用户失败"
		switch {
		case errors.Is(err, models.ErrUserNotFound):
			status = http.StatusNotFound
			msg = "用户不存在"
		case errors.Is(err, models.ErrLastAdmin):
			status = http.StatusBadRequest
			msg = "不能删除最后一个管理员"
		}
		respondError(w, status, msg, err)
		return
	}

	respondJSON(w, http.StatusOK, models.SuccessResponse{Message: "删除成功"})
}

// ResetPassword 重置密码
// PUT /admin/users/{id}/reset-password
func (h *UserHandler) ResetPassword(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		respondError(w, http.StatusBadRequest, "无效的用户ID", err)
		return
	}

	var req models.ResetPasswordRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		respondError(w, http.StatusBadRequest, "无效的请求数据", err)
		return
	}

	if err := h.userService.ResetPassword(r.Context(), id, req.Password); err != nil {
		status := http.StatusInternalServerError
		msg := "重置密码失败"
		switch {
		case errors.Is(err, models.ErrUserNotFound):
			status = http.StatusNotFound
			msg = "用户不存在"
		case errors.Is(err, models.ErrPasswordTooShort):
			status = http.StatusBadRequest
			msg = "密码至少6位"
		}
		respondError(w, status, msg, err)
		return
	}

	respondJSON(w, http.StatusOK, models.SuccessResponse{Message: "密码重置成功"})
}

// GetCurrentUser 获取当前登录用户信息
// GET /auth/me
func (h *UserHandler) GetCurrentUser(w http.ResponseWriter, r *http.Request) {
	userID, ok := r.Context().Value("user_id").(int64)
	if !ok {
		respondError(w, http.StatusUnauthorized, "未认证", nil)
		return
	}

	user, err := h.userService.GetUserByID(r.Context(), userID)
	if err != nil {
		respondError(w, http.StatusNotFound, "用户不存在", err)
		return
	}

	respondJSON(w, http.StatusOK, user.ToResponse())
}
