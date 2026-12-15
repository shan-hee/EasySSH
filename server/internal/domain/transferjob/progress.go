package transferjob

import (
	"context"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/google/uuid"
)

func transferProgress(loaded, total int64) int {
	if total <= 0 {
		return 0
	}
	return min(100, int(float64(loaded)/float64(total)*100))
}

func (s *service) stageReader(ctx context.Context, job *TransferJob, reader io.Reader, localPath string, reservation *storageReservation) error {
	if err := os.MkdirAll(filepath.Dir(localPath), 0750); err != nil {
		return err
	}
	file, err := os.OpenFile(localPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer file.Close()
	start := time.Now()
	last := start
	writer := &stagingProgressWriter{writer: reservation.Writer(file), report: func(n int64) {
		job.BytesProcessed, job.Progress = n, transferProgress(n, job.BytesTotal)
		now := time.Now()
		if now.Sub(last) >= 500*time.Millisecond || n == job.BytesTotal {
			s.updateProgress(context.WithoutCancel(ctx), job.ID, JobStageStaging, n, job.BytesTotal, start)
			last = now
		}
	}}
	input := &ctxReader{ctx: ctx, reader: reader}
	_, err = io.CopyN(writer, input, job.BytesTotal)
	s.updateProgress(context.WithoutCancel(ctx), job.ID, JobStageStaging, writer.loaded, job.BytesTotal, start)
	if err != nil {
		return err
	}
	var extra [1]byte
	if n, err := io.ReadFull(input, extra[:]); n != 0 || err != io.EOF {
		return fmt.Errorf("%w: upload does not match declared file_size", ErrInvalidJobRequest)
	}
	if err := file.Sync(); err != nil {
		return err
	}
	return file.Close()
}

type stagingProgressWriter struct {
	writer io.Writer
	loaded int64
	report func(int64)
}

func (w *stagingProgressWriter) Write(p []byte) (int, error) {
	n, err := w.writer.Write(p)
	w.loaded += int64(n)
	w.report(w.loaded)
	return n, err
}

func (s *service) updateProgress(ctx context.Context, id uuid.UUID, stage JobStage, loaded int64, total int64, start time.Time) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	progress := 0
	if total > 0 {
		progress = int(float64(loaded) / float64(total) * 100)
		if progress > 100 {
			progress = 100
		}
	}
	speed := int64(0)
	elapsed := time.Since(start).Seconds()
	if elapsed > 0 {
		speed = int64(float64(loaded) / elapsed)
	}
	updated, err := s.repo.UpdateIfStatus(ctx, id, []JobStatus{
		JobStatusStaging,
		JobStatusQueued,
		JobStatusRunning,
		JobStatusCanceling,
	}, map[string]interface{}{
		"stage":           stage,
		"bytes_processed": loaded,
		"bytes_total":     total,
		"progress":        progress,
		"speed_bps":       speed,
	})
	if err == nil && updated {
		err = s.syncTaskRun(ctx, id)
	}
	if err != nil {
		log.Printf("[TransferJob] progress persistence failed: job=%s error=%v", id, err)
	}
}

type ctxReader struct {
	ctx    context.Context
	reader io.Reader
}

func (r *ctxReader) Read(p []byte) (int, error) {
	select {
	case <-r.ctx.Done():
		return 0, r.ctx.Err()
	default:
	}
	return r.reader.Read(p)
}
