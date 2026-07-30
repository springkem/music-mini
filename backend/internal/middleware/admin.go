package middleware

import (
	"context"
	"encoding/json"
	"net/http"

	"songloft/internal/models"
)

// AdminMiddleware 检查当前用户是否为管理员（role == "admin"）。
// 必须在 AuthMiddleware 之后使用，因为依赖上下文中的 role 值。
func AdminMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		role, _ := r.Context().Value("role").(string)

		if role != models.RoleAdmin {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusForbidden)
			json.NewEncoder(w).Encode(map[string]string{
				"error": "仅管理员可访问",
			})
			return
		}

		// 标记管理员已通过验证（可选，供后续逻辑使用）
		ctx := context.WithValue(r.Context(), "is_admin", true)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}
