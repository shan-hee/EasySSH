package opscontext

import (
	"fmt"
	"strings"
	"unicode/utf8"
)

// BuildUnifiedDiff creates a deterministic single-hunk unified diff suitable
// for previewing Markdown ops context proposals and version changes.
func BuildUnifiedDiff(before, after, label string) string {
	normBefore := normalizeNewlines(before)
	normAfter := normalizeNewlines(after)
	if normBefore == normAfter {
		return ""
	}
	if strings.TrimSpace(label) == "" {
		label = "ops-context.md"
	}

	a := splitLines(normBefore)
	b := splitLines(normAfter)

	prefix := 0
	for prefix < len(a) && prefix < len(b) && a[prefix] == b[prefix] {
		prefix++
	}
	suffix := 0
	for suffix < len(a)-prefix && suffix < len(b)-prefix && a[len(a)-1-suffix] == b[len(b)-1-suffix] {
		suffix++
	}

	aMid := a[prefix : len(a)-suffix]
	bMid := b[prefix : len(b)-suffix]

	ctxBeforeStart := prefix - 2
	if ctxBeforeStart < 0 {
		ctxBeforeStart = 0
	}
	ctxBefore := a[ctxBeforeStart:prefix]

	ctxAfterEnd := len(a) - suffix + 2
	if ctxAfterEnd > len(a) {
		ctxAfterEnd = len(a)
	}
	ctxAfter := a[len(a)-suffix : ctxAfterEnd]

	countOld := len(ctxBefore) + len(aMid) + len(ctxAfter)
	countNew := len(ctxBefore) + len(bMid) + len(ctxAfter)

	startOld := ctxBeforeStart + 1
	if countOld == 0 {
		startOld = 0
	}
	startNew := ctxBeforeStart + 1
	if countNew == 0 {
		startNew = 0
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "--- a/%s\n", label)
	fmt.Fprintf(&sb, "+++ b/%s\n", label)
	fmt.Fprintf(&sb, "@@ -%d,%d +%d,%d @@\n", startOld, countOld, startNew, countNew)
	for _, line := range ctxBefore {
		sb.WriteByte(' ')
		sb.WriteString(line)
		sb.WriteByte('\n')
	}
	for _, line := range aMid {
		sb.WriteByte('-')
		sb.WriteString(line)
		sb.WriteByte('\n')
	}
	for _, line := range bMid {
		sb.WriteByte('+')
		sb.WriteString(line)
		sb.WriteByte('\n')
	}
	for _, line := range ctxAfter {
		sb.WriteByte(' ')
		sb.WriteString(line)
		sb.WriteByte('\n')
	}
	return strings.TrimSuffix(sb.String(), "\n")
}

// TruncateUTF8Bytes caps s to at most maxBytes without splitting a UTF-8 rune.
func TruncateUTF8Bytes(s string, maxBytes int) string {
	if maxBytes <= 0 || len(s) <= maxBytes {
		return s
	}
	n := maxBytes
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}

func normalizeNewlines(s string) string {
	return strings.ReplaceAll(s, "\r\n", "\n")
}

func splitLines(s string) []string {
	if s == "" {
		return nil
	}
	return strings.Split(s, "\n")
}
