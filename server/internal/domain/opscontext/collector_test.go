package opscontext

import (
	"strings"
	"testing"
)

func TestBuildUnifiedDiff(t *testing.T) {
	t.Parallel()

	if got := BuildUnifiedDiff("same\nline", "same\r\nline", "ops-context.md"); got != "" {
		t.Fatalf("expected empty diff for equivalent content, got %q", got)
	}

	diff := BuildUnifiedDiff("line1\nold\nline3", "line1\nnew\nline3", "ops-context.md")
	for _, want := range []string{"--- a/ops-context.md", "+++ b/ops-context.md", "@@ -1,3 +1,3 @@", "-old", "+new"} {
		if !strings.Contains(diff, want) {
			t.Fatalf("missing %q in diff:\n%s", want, diff)
		}
	}

	added := BuildUnifiedDiff("", "# Title\n- item", "ops-context.md")
	if !strings.Contains(added, "@@ -0,0 +1,2 @@") || !strings.Contains(added, "+# Title") {
		t.Fatalf("unexpected add-only diff:\n%s", added)
	}
}

func TestMergeAutoFacts(t *testing.T) {
	t.Parallel()

	blockV1 := autoFactsStartMarker + "\n## 自动采集的基础事实\n- 主机名：web-1\n" + autoFactsEndMarker
	blockV2 := autoFactsStartMarker + "\n## 自动采集的基础事实\n- 主机名：web-2\n" + autoFactsEndMarker

	if got := mergeAutoFacts("", blockV1); got != blockV1 {
		t.Fatalf("empty existing mismatch:\ngot:  %q\nwant: %q", got, blockV1)
	}

	manual := "## 业务说明\n生产 API 节点"
	appended := mergeAutoFacts(manual, blockV1)
	if !strings.Contains(appended, manual) || !strings.Contains(appended, blockV1) {
		t.Fatalf("expected manual notes preserved:\n%s", appended)
	}

	replaced := mergeAutoFacts(appended+"\n\n## 排障备忘\n先查 nginx", blockV2)
	if strings.Contains(replaced, "web-1") || strings.Count(replaced, autoFactsStartMarker) != 1 {
		t.Fatalf("expected in-place marker replacement without duplication:\n%s", replaced)
	}
	if !strings.Contains(replaced, "## 排障备忘") {
		t.Fatalf("expected trailing manual section preserved:\n%s", replaced)
	}

	legacy := "## 业务说明\n生产节点\n\n" + legacyAutoFactsTitle + "\n- 主机名：old\n- 磁盘：raw\n\n## 注意事项\n不要重启"
	migrated := mergeAutoFacts(legacy, blockV2)
	if strings.Contains(migrated, legacyAutoFactsTitle) || strings.Contains(migrated, "- 磁盘：raw") {
		t.Fatalf("expected legacy auto-facts replaced:\n%s", migrated)
	}
	if !strings.Contains(migrated, "## 注意事项") || !strings.Contains(migrated, "web-2") {
		t.Fatalf("expected surrounding sections and new facts preserved:\n%s", migrated)
	}
}

func TestFormatHelpers(t *testing.T) {
	t.Parallel()

	if got := formatCPUCores("8"); got != "8 核" {
		t.Fatalf("got %q, want 8 核", got)
	}
	if got := formatKiB("16777216"); got != "16.0 GiB" {
		t.Fatalf("got %q, want 16.0 GiB", got)
	}
	if got := formatKiB("524288"); got != "512 MiB" {
		t.Fatalf("got %q, want 512 MiB", got)
	}
}
