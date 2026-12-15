package app

import (
	"context"
	"errors"
	"io"

	"github.com/easyssh/shared/protocol"
	"github.com/easyssh/shared/transferplan"
	"github.com/pkg/sftp"
)

type desktopTransferTree = transferplan.Source
type desktopTransferPlan = transferplan.Plan

// Keep the desktop store's source_paths field, independently of the server's paths.
type desktopTransferSelection struct {
	Paths           []string `json:"source_paths"`
	ExcludePatterns []string `json:"exclude_patterns"`
	Archive         bool     `json:"archive"`
}

func normalizeDesktopTransferSelection(paths, patterns []string, archive bool) (desktopTransferSelection, error) {
	normalized, err := transferplan.Normalize(paths, patterns, archive)
	return desktopTransferSelection(normalized), err
}

func planDesktopTransfer(ctx context.Context, source desktopTransferTree, selection desktopTransferSelection, limits protocol.TransferLimits) (desktopTransferPlan, error) {
	return transferplan.Build(ctx, source, transferplan.Selection(selection), transferplan.Limits{MaxEntries: limits.MaxEntries, MaxDepth: limits.MaxDepth})
}

func writeDesktopTransferArchive(ctx context.Context, client *sftp.Client, plan desktopTransferPlan, output io.Writer, progress func(int64) error) error {
	return transferplan.Write(ctx, plan, output, func(entry transferplan.Entry, w io.Writer) error {
		input, err := client.Open(entry.Remote)
		if err != nil {
			return err
		}
		_, copyErr := copyDesktopSFTPExact(w, input, entry.Info)
		return errors.Join(copyErr, input.Close())
	}, progress)
}
