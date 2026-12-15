package routes

import (
	"bufio"
	"net/http"
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

// Mount the actual registrar as opposed to scanning only source code. A
// declaration in an uncalled function does not satisfy this regression test.
func TestMountedRoutesMatchOpenAPI(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	registered := Register(engine, Handlers{Health: func(c *gin.Context) { c.Status(http.StatusOK) }}, Guards{})
	if err := registered.Audit(engine.Routes()); err != nil {
		t.Fatal(err)
	}

	spec, err := os.Open("../../../../contracts/http/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	defer spec.Close()
	routes := map[string]bool{}
	var current string
	pathLine := regexp.MustCompile("^  (/.*):$")
	methodLine := regexp.MustCompile("^    (get|post|put|patch|delete|head|options):$")
	scan := bufio.NewScanner(spec)
	for scan.Scan() {
		if m := pathLine.FindStringSubmatch(scan.Text()); m != nil {
			current = m[1]
			continue
		}
		if m := methodLine.FindStringSubmatch(scan.Text()); m != nil && current != "" {
			op := strings.ToUpper(m[1]) + " " + current
			if routes[op] {
				t.Fatalf("duplicate contract entry %s", op)
			}
			routes[op] = true
		}
	}
	if err := scan.Err(); err != nil {
		t.Fatal(err)
	}
	param := regexp.MustCompile(":([A-Za-z_][A-Za-z_0-9]*)")
	for _, route := range engine.Routes() {
		endpoint, ok := strings.CutPrefix(route.Path, "/api/v1")
		if !ok {
			t.Errorf("unexpected API prefix: %s", route.Path)
			continue
		}
		op := route.Method + " " + param.ReplaceAllString(endpoint, "{$1}")
		if !routes[op] {
			t.Errorf("undocumented route: %s", op)
		}
		delete(routes, op)
	}
	for op := range routes {
		t.Errorf("unmounted route: %s", op)
	}
	// A plain Gin handler must not be able to bypass route policy declarations.
	engine.GET("/api/v1/undocumented", func(c *gin.Context) {})
	if err := registered.Audit(engine.Routes()); err == nil {
		t.Error("audit accepted an unguarded endpoint")
	}
}
