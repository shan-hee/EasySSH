package staticfiles

import (
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"
)

// Mount registers hashed assets and the fallback for client-side routes.
// Call it after the API: an unknown /api path must never serve the SPA.
func Mount(r *gin.Engine, staticDir string) {
	if _, err := os.Stat(staticDir); err == nil {
		log.Printf("✅ Serving static files from %s", staticDir)

		// 托管 Vite 生成的静态资源
		serveAsset := func(c *gin.Context) {
			assetPath := strings.TrimPrefix(path.Clean("/"+c.Param("filepath")), "/")
			Serve(c, filepath.Join(staticDir, "assets", assetPath), true)
		}
		r.GET("/assets/*filepath", serveAsset)
		r.HEAD("/assets/*filepath", serveAsset)

		// 统一处理非 API 路由：
		// 1. 先尝试返回对应的静态文件（包括 /login、/login/index.txt 等）
		// 2. 如果不存在则回退到 index.html（SPA 前端接管路由）
		r.NoRoute(func(c *gin.Context) {
			requestPath := c.Request.URL.Path

			// API 请求返回 404
			if strings.HasPrefix(requestPath, "/api") {
				c.JSON(http.StatusNotFound, gin.H{"error": "not_found", "message": "API endpoint not found"})
				return
			}

			// 规范化路径，防止 ../ 等越界
			cleanPath := path.Clean(requestPath)
			if cleanPath == "/" || cleanPath == "." {
				Serve(c, filepath.Join(staticDir, "index.html"), false)
				return
			}

			// 去掉前导 /
			cleanPath = strings.TrimPrefix(cleanPath, "/")

			// 优先尝试直接文件
			filePath := filepath.Join(staticDir, cleanPath)
			if info, err := os.Stat(filePath); err == nil && !info.IsDir() {
				Serve(c, filePath, false)
				return
			}

			// 如果是目录，尝试目录下的 index.html（例如 /login -> /static/login/index.html）
			if info, err := os.Stat(filePath); err == nil && info.IsDir() {
				indexPath := filepath.Join(filePath, "index.html")
				if _, err := os.Stat(indexPath); err == nil {
					Serve(c, indexPath, false)
					return
				}
			}

			// 最终回退到根 index.html
			Serve(c, filepath.Join(staticDir, "index.html"), false)
		})
	} else {
		log.Printf("⚠️  Static directory not found: %s (frontend not built)", staticDir)
	}
}
