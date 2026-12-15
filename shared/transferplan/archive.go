package transferplan

import (
	"archive/zip"
	"context"
	"errors"
	"fmt"
	"io"
)

// CopyFile owns opening, checking permissions on and closing the platform
// source. It must return the error from a failed Write even for the last chunk.
type CopyFile func(entry Entry, dst io.Writer) error

// Write emits the single file or a Store ZIP. A failed or cancelled archive
// intentionally has no central directory. Only the caller can publish it.
func Write(ctx context.Context, plan Plan, dst io.Writer, copyFile CopyFile, progress func(int64) error) error {
	if len(plan.Entries) == 0 || (!plan.Archive && (len(plan.Entries) != 1 || plan.Entries[0].Info.IsDir())) {
		return errors.New("invalid transfer plan")
	}
	var archive *zip.Writer
	if plan.Archive {
		archive = zip.NewWriter(dst)
	}
	tracker := payloadWriter{ctx: ctx, progress: progress}
	for _, entry := range plan.Entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		writer := dst
		if archive != nil {
			name := entry.Name
			if entry.Info.IsDir() {
				name += "/"
			}
			header := &zip.FileHeader{Name: name, Method: zip.Store}
			header.SetMode(entry.Info.Mode())
			header.SetModTime(entry.Info.ModTime())
			var err error
			writer, err = archive.CreateHeader(header)
			if err != nil {
				return err
			}
		}
		if entry.Info.IsDir() {
			continue
		}
		tracker.writer, tracker.remaining = writer, entry.Info.Size()
		if err := copyFile(entry, &tracker); err != nil {
			return err
		}
		if tracker.failed != nil {
			return tracker.failed
		}
		if tracker.remaining != 0 {
			return fmt.Errorf("download size changed during transfer: %s", entry.Remote)
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if archive != nil {
		return archive.Close()
	}
	return nil
}

type payloadWriter struct {
	ctx       context.Context
	writer    io.Writer
	remaining int64
	written   int64
	progress  func(int64) error
	failed    error
}

func (w *payloadWriter) Write(p []byte) (int, error) {
	if w.failed != nil {
		return 0, w.failed
	}
	if err := w.ctx.Err(); err != nil {
		w.failed = err
		return 0, err
	}
	if int64(len(p)) > w.remaining {
		w.failed = errors.New("download exceeds planned size")
		return 0, w.failed
	}
	n, err := w.writer.Write(p)
	if n != len(p) && err == nil {
		err = io.ErrShortWrite
	}
	w.remaining -= int64(n)
	w.written += int64(n)
	if n > 0 && w.progress != nil {
		err = errors.Join(err, w.progress(w.written))
	}
	w.failed = err
	return n, err
}
