package transferplan

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"io"
	"math"
	"os"
	"strings"
	"testing"
	"time"
)

type file struct {
	name string
	mode os.FileMode
	size int64
}

func (f file) Name() string       { return f.name }
func (f file) Mode() os.FileMode  { return f.mode }
func (f file) Size() int64        { return f.size }
func (f file) IsDir() bool        { return f.mode.IsDir() }
func (f file) ModTime() time.Time { return time.Unix(1700000000, 0) }
func (f file) Sys() any           { return nil }

type tree struct {
	items    map[string]file
	children []os.FileInfo
	reads    int
}

func (t *tree) Lstat(p string) (os.FileInfo, error) {
	info, ok := t.items[p]
	if !ok {
		return nil, os.ErrNotExist
	}
	return info, nil
}
func (t *tree) ReadDir(string) ([]os.FileInfo, error) { t.reads++; return t.children, nil }

func TestNormalizeValidatesAndDetachesSelection(t *testing.T) {
	paths, patterns := []string{"/logs/./now"}, []string{"*.tmp"}
	selection, err := Normalize(paths, patterns, false)
	if err != nil {
		t.Fatal(err)
	}
	paths[0], patterns[0] = "/other", "*"
	if selection.Paths[0] != "/logs/now" || selection.ExcludePatterns[0] != "*.tmp" {
		t.Fatal("kept a mutable request slice")
	}
	for _, bad := range []Selection{
		{Paths: []string{"/"}},
		{Paths: []string{"./relative"}},
		{Paths: []string{"/a", "/b"}},
		{Paths: []string{"/a", "/a/."}, Archive: true},
		{Paths: []string{"/a"}, ExcludePatterns: []string{"a/b"}},
		{Paths: []string{"/a"}, ExcludePatterns: []string{"["}},
	} {
		if _, err := Build(t.Context(), &tree{}, bad, Limits{MaxEntries: 100, MaxDepth: 5}); err == nil || errors.Is(err, os.ErrNotExist) {
			t.Fatalf("persisted input reached filesystem: %+v", bad)
		}
	}
}

func TestOneWalkCountsExcludedEntriesAndReservesArchive(t *testing.T) {
	source := &tree{items: map[string]file{"/docs": {"docs", os.ModeDir | 0755, 0}, "/docs/a": {"a", 0644, 3}},
		children: []os.FileInfo{file{name: "a"}, file{name: "skip.tmp"}}}
	selection := Selection{Paths: []string{"/docs"}, ExcludePatterns: []string{"*.tmp"}}
	limits := Limits{MaxEntries: 3, MaxDepth: 2}
	plan, err := Build(t.Context(), source, selection, limits)
	if err != nil {
		t.Fatal(err)
	}
	if source.reads != 1 || plan.Files != 1 || plan.Excluded != 1 || plan.Bytes != 3 || !plan.Archive || plan.Entries[1].Relative != "a" {
		t.Fatalf("plan=%+v reads=%d", plan, source.reads)
	}
	limits.MaxStorageBytes = plan.StorageBytes - 1
	if _, err := Build(t.Context(), source, selection, limits); !errors.Is(err, ErrQuota) {
		t.Fatalf("archive overhead was unaccounted: %v", err)
	}
	limits.MaxEntries = 2
	limits.MaxStorageBytes = 0
	if _, err := Build(t.Context(), source, selection, limits); err == nil {
		t.Fatal("excluded child escaped budget")
	}
}

func TestWalkRejectsUntrustedListingsAndOverflow(t *testing.T) {
	root := file{"d", os.ModeDir, 0}
	for _, items := range [][]os.FileInfo{{nil}, {file{name: "../x"}}, {file{name: "a\\b"}}, {file{name: "x"}, file{name: "x"}}, {file{name: "link"}}} {
		source := &tree{items: map[string]file{"/d": root, "/d/x": {name: "x"}, "/d/link": {"link", os.ModeSymlink, 0}}, children: items}
		if _, err := Build(t.Context(), source, Selection{Paths: []string{"/d"}}, Limits{MaxEntries: 10, MaxDepth: 2}); err == nil || errors.Is(err, os.ErrNotExist) {
			t.Fatalf("invalid listing reached child: %+v, err=%v", items, err)
		}
	}
	source := &tree{items: map[string]file{"/big": {"big", 0644, math.MaxInt64}}}
	if _, err := Build(t.Context(), source, Selection{Paths: []string{"/big"}, Archive: true}, Limits{MaxEntries: 10, MaxDepth: 2}); !errors.Is(err, ErrQuota) {
		t.Fatalf("overflow accepted: %v", err)
	}
}

func TestArchiveCannotFinalizeAfterFailedWrite(t *testing.T) {
	source := &tree{items: map[string]file{"/a": {"a", 0644, 3}}}
	plan, err := Build(t.Context(), source, Selection{Paths: []string{"/a"}, Archive: true}, Limits{MaxEntries: 20, MaxDepth: 2})
	if err != nil {
		t.Fatal(err)
	}
	stopped := errors.New("progress not saved")
	for _, payload := range []string{"ab", "abc", "abcd"} {
		var out bytes.Buffer
		err := Write(context.Background(), plan, &out, func(entry Entry, w io.Writer) error {
			_, _ = io.WriteString(w, payload) // callback even lost the writer error
			return nil
		}, func(n int64) error {
			if n == 3 {
				return stopped
			}
			return nil
		})
		if err == nil || payload == "abc" && !errors.Is(err, stopped) {
			t.Fatalf("payload=%q err=%v", payload, err)
		}
		if _, err := zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len())); err == nil {
			t.Fatal("partial ZIP finalized")
		}
	}
}

func TestAvailablePathNeverOverwritesOrEscapes(t *testing.T) {
	source := &tree{items: map[string]file{"/d/.env": {name: ".env"}, "/d/.env (2)": {name: ".env (2)"}}}
	if got, err := AvailablePath(t.Context(), source, "/d", ".env", 3); err != nil || got != "/d/.env (3)" {
		t.Fatalf("got %q: %v", got, err)
	}
	for _, name := range []string{".env", "../escape", strings.Repeat("x", 256)} {
		if _, err := AvailablePath(t.Context(), source, "/d", name, 2); err == nil {
			t.Fatal("invalid or exhausted name accepted", name)
		}
	}
}
