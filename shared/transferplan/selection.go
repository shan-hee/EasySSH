// Package transferplan supplies the filesystem-independent part of downloads
// and relays. It never opens a connection, authorizes a user or persists a job.
package transferplan

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path"
	"strings"
)

// Selection is deliberately not a wire type. The server persists "paths" and
// the desktop persists "source_paths"; each adapter retains its original DTO.
type Selection struct {
	Paths           []string
	ExcludePatterns []string
	Archive         bool
}

// Normalize copies the request before canonicalizing. A single path is never
// silently treated as a batch selection: root exclusions depend on that choice.
func Normalize(paths, patterns []string, archive bool) (Selection, error) {
	if len(paths) == 0 || len(paths) > 100 || len(patterns) > 100 || !archive && len(paths) != 1 {
		return Selection{}, errors.New("invalid transfer selection size")
	}
	selection := Selection{Paths: make([]string, len(paths)), ExcludePatterns: append([]string(nil), patterns...), Archive: archive}
	seen := make(map[string]bool, len(paths))
	for i, p := range paths {
		if !path.IsAbs(p) || len(p) > 4096 || strings.ContainsAny(p, "\\\x00") {
			return Selection{}, errors.New("remote source must be an absolute path")
		}
		p = path.Clean(p)
		if p == "/" || seen[p] {
			return Selection{}, errors.New("filesystem root and duplicate sources are not supported")
		}
		seen[p], selection.Paths[i] = true, p
	}
	for _, pattern := range patterns {
		if pattern == "" || len(pattern) > 255 || strings.ContainsAny(pattern, "/\\\x00") {
			return Selection{}, errors.New("invalid exclusion name pattern")
		}
		if _, err := path.Match(pattern, ""); err != nil {
			return Selection{}, fmt.Errorf("invalid exclusion pattern: %w", err)
		}
	}
	return selection, nil
}

func validName(name string) bool {
	return name != "" && name != "." && name != ".." && !strings.ContainsAny(name, "/\\\x00")
}

func (s Selection) excludes(remote string, depth int) bool {
	if depth == 0 && !s.Archive {
		return false
	}
	for _, pattern := range s.ExcludePatterns {
		if matched, _ := path.Match(pattern, path.Base(remote)); matched {
			return true
		}
	}
	return false
}

func suffixed(name string, n int) string {
	if n == 1 {
		return name
	}
	ext := path.Ext(name)
	if ext == name {
		ext = ""
	}
	return fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(name, ext), n, ext)
}

// UniqueName picks the next unused archive root, preserving extensions.
func UniqueName(name string, used map[string]bool) string {
	for n := 1; ; n++ {
		candidate := suffixed(name, n)
		if !used[candidate] {
			used[candidate] = true
			return candidate
		}
	}
}

type Statter interface {
	Lstat(string) (os.FileInfo, error)
}

// AvailablePath selects a name, not a reservation. Writers must still enforce
// no-replace semantics atomically at commit time.
func AvailablePath(ctx context.Context, target Statter, directory, name string, limit int) (string, error) {
	if !validName(name) {
		return "", errors.New("invalid relay destination name")
	}
	for n := 1; n <= limit; n++ {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		candidate := suffixed(name, n)
		remote := path.Join(directory, candidate)
		if len(candidate) > 255 || len(remote) > 4096 {
			return "", errors.New("relay destination name is too long")
		}
		if _, err := target.Lstat(remote); os.IsNotExist(err) {
			return remote, nil
		} else if err != nil {
			return "", err
		}
	}
	return "", errors.New("relay destination conflict limit exceeded")
}
