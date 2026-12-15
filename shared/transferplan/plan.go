package transferplan

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"path"
)

type Source interface {
	Statter
	ReadDir(string) ([]os.FileInfo, error)
}

type Limits struct {
	MaxEntries int
	MaxDepth   int
	// Zero disables the artifact quota (desktop files and direct relays).
	MaxStorageBytes int64
}

type Entry struct {
	Remote   string
	Name     string // sanitized, unique ZIP name including its selected root
	Relative string // path under the selected root for relays
	Info     os.FileInfo
}

type Plan struct {
	Entries      []Entry
	Bytes        int64 // source payload only
	StorageBytes int64 // conservative upper bound including ZIP overhead
	Files        int
	Excluded     int
	Archive      bool
}

var ErrQuota = errors.New("transfer storage quota exceeded")

type walker struct {
	ctx       context.Context
	source    Source
	selection Selection
	limits    Limits
	visited   int
	plan      Plan
}

// Build takes exactly one directory snapshot. Every visited item, even an
// excluded subtree root, consumes the same global traversal budget.
func Build(ctx context.Context, source Source, selection Selection, limits Limits) (Plan, error) {
	if limits.MaxEntries < 1 || limits.MaxDepth < 1 || limits.MaxStorageBytes < 0 {
		return Plan{}, errors.New("invalid transfer limits")
	}
	// Recheck data from the job store, not just live requests.
	normalized, err := Normalize(selection.Paths, selection.ExcludePatterns, selection.Archive)
	if err != nil {
		return Plan{}, err
	}
	w := walker{ctx: ctx, source: source, selection: normalized, limits: limits, plan: Plan{Archive: normalized.Archive}}
	used := make(map[string]bool)
	for _, remote := range normalized.Paths {
		if err := w.visit(remote, UniqueName(path.Base(remote), used), "", 0); err != nil {
			return w.plan, err
		}
	}
	if len(w.plan.Entries) == 0 {
		return w.plan, errors.New("selection contains no included entries")
	}
	if w.plan.Archive {
		// ZIP64 end of central directory and locator.
		if err := w.reserve(128); err != nil {
			return w.plan, err
		}
	}
	return w.plan, nil
}

func (w *walker) reserve(n int64) error {
	limit := w.limits.MaxStorageBytes
	if limit == 0 {
		limit = math.MaxInt64
	}
	if n < 0 || n > limit-w.plan.StorageBytes {
		return ErrQuota
	}
	w.plan.StorageBytes += n
	return nil
}

func (w *walker) visit(remote, name, relative string, depth int) error {
	if err := w.ctx.Err(); err != nil {
		return err
	}
	w.visited++
	if w.visited > w.limits.MaxEntries || depth > w.limits.MaxDepth {
		return errors.New("transfer entry or nesting limit exceeded")
	}
	if w.selection.excludes(remote, depth) {
		w.plan.Excluded++
		return nil
	}
	info, err := w.source.Lstat(remote)
	if err != nil {
		return err
	}
	if info == nil || info.Mode()&os.ModeSymlink != 0 || !info.IsDir() && !info.Mode().IsRegular() || info.Size() < 0 {
		return fmt.Errorf("transfer requires regular files and directories: %s", remote)
	}
	if len(name) > 65534 {
		return errors.New("archive entry name is too long")
	}
	w.plan.Archive = w.plan.Archive || info.IsDir()
	if w.plan.Archive {
		// Store, not Deflate. Include local + central names, headers and metadata.
		if err := w.reserve(int64(2*len(name) + 256)); err != nil {
			return err
		}
	}
	w.plan.Entries = append(w.plan.Entries, Entry{Remote: remote, Name: name, Relative: relative, Info: info})
	if !info.IsDir() {
		if err := w.reserve(info.Size()); err != nil {
			return err
		}
		w.plan.Bytes += info.Size()
		w.plan.Files++
		return nil
	}
	children, err := w.source.ReadDir(remote)
	if err != nil {
		return err
	}
	if len(children) > w.limits.MaxEntries-w.visited {
		return errors.New("transfer entry or nesting limit exceeded")
	}
	seen := make(map[string]bool, len(children))
	for _, child := range children {
		if child == nil || !validName(child.Name()) || seen[child.Name()] {
			return errors.New("invalid remote directory entry")
		}
		leaf := child.Name()
		seen[leaf] = true
		if err := w.visit(path.Join(remote, leaf), path.Join(name, leaf), path.Join(relative, leaf), depth+1); err != nil {
			return err
		}
	}
	return nil
}
