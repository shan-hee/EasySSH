package app

import (
	"strconv"
	"testing"
	"time"
)

func TestFileTaskAdmissionProtectsLiveAndSettlingWork(t *testing.T) {
	var table desktopFileTasks
	now := time.Now()
	for i := range desktopFileTaskCapacity {
		id := strconv.Itoa(i)
		if err := table.admitLocked(now, id); err != nil {
			t.Fatal(err)
		}
		table.tasks[id] = &desktopSFTPTask{}
	}
	if table.admitLocked(now, "new") == nil {
		t.Fatal("lost a live task at capacity")
	}
	prior := table.tasks["0"]
	prior.EndedAt = now.Format(time.RFC3339Nano)
	prior.endedAt = now.Add(-2 * time.Hour)
	prior.settling = true
	if table.admitLocked(now, "new") == nil {
		t.Fatal("evicted task during settlement")
	}
	prior.settling = false
	if err := table.admitLocked(now, "new"); err != nil {
		t.Fatal(err)
	}
	if table.tasks["0"] != nil || len(table.tasks) != desktopFileTaskCapacity-1 {
		t.Fatal("did not reclaim exactly the expired record")
	}
	if table.admitLocked(now, "1") == nil {
		t.Fatal("duplicate task accepted")
	}
}
