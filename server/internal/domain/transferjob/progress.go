package transferjob

import (
	"context"
	"log"
	"time"
)

func transferProgress(loaded, total int64) int {
	if total <= 0 {
		return 0
	}
	return min(100, int(float64(loaded)/float64(total)*100))
}

// Update the live job on every write but throttle storage and event fanout.
// The final byte count is published once, even for a zero-byte upload.
func (s *service) progressReporter(ctx context.Context, job *TransferJob, stage JobStage) func(int64) {
	start := time.Now()
	last := start
	var reported int64 = -1
	return func(loaded int64) {
		job.BytesProcessed, job.Progress = loaded, transferProgress(loaded, job.BytesTotal)
		now := time.Now()
		if loaded == reported || (loaded < job.BytesTotal && now.Sub(last) < 500*time.Millisecond) {
			return
		}
		s.updateProgress(ctx, job, stage, now.Sub(start))
		reported, last = loaded, now
	}
}

func (s *service) updateProgress(ctx context.Context, job *TransferJob, stage JobStage, elapsed time.Duration) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	speed := int64(0)
	if elapsed > 0 {
		speed = int64(float64(job.BytesProcessed) / elapsed.Seconds())
	}
	updated, err := s.repo.UpdateIfStatus(ctx, job.ID, []JobStatus{
		JobStatusStaging,
		JobStatusQueued,
		JobStatusRunning,
		JobStatusCanceling,
	}, map[string]interface{}{
		"stage":           stage,
		"bytes_processed": job.BytesProcessed,
		"bytes_total":     job.BytesTotal,
		"progress":        job.Progress,
		"speed_bps":       speed,
	})
	if err == nil && updated {
		err = s.syncTaskRun(ctx, job.ID)
	}
	if err != nil {
		log.Printf("[TransferJob] progress persistence failed: job=%s error=%v", job.ID, err)
	}
}
