package app

type DesktopSFTPPathInput struct {
	ServerID string `json:"serverId"`
	Path     string `json:"path"`
}

type DesktopSFTPRenameInput struct {
	ServerID string `json:"serverId"`
	OldPath  string `json:"oldPath"`
	NewPath  string `json:"newPath"`
}

type DesktopSFTPWriteFileInput struct {
	ServerID   string `json:"serverId"`
	Path       string `json:"path"`
	Content    string `json:"content"`
	CreateOnly bool   `json:"createOnly"`
}

type DesktopSFTPChmodInput struct {
	ServerID string `json:"serverId"`
	Path     string `json:"path"`
	Mode     string `json:"mode"`
}

type DesktopSFTPDownloadFileInput struct {
	ServerID  string `json:"serverId"`
	Path      string `json:"path"`
	LocalPath string `json:"localPath"`
	TaskID    string `json:"taskId,omitempty"`
}

type DesktopSFTPBatchDeleteInput struct {
	ServerID string   `json:"serverId"`
	Paths    []string `json:"paths"`
}

type DesktopSFTPBatchDownloadInput struct {
	ServerID        string   `json:"serverId"`
	Paths           []string `json:"paths"`
	LocalPath       string   `json:"localPath"`
	ExcludePatterns []string `json:"excludePatterns,omitempty"`
	TaskID          string   `json:"taskId,omitempty"`
}

type DesktopSFTPDirectTransferInput struct {
	SourceServerID   string                `json:"sourceServerId"`
	SourcePath       string                `json:"sourcePath"`
	TargetServerID   string                `json:"targetServerId"`
	TargetPath       string                `json:"targetPath"`
	TaskID           string                `json:"taskId,omitempty"`
	SourceCredential *DesktopSSHCredential `json:"sourceCredential,omitempty"`
	TargetCredential *DesktopSSHCredential `json:"targetCredential,omitempty"`
}

type DesktopSFTPAuthenticateInput struct {
	ServerID             string                  `json:"serverId"`
	AuthMethod           DesktopServerAuthMethod `json:"authMethod"`
	Secret               string                  `json:"secret"`
	Password             string                  `json:"password,omitempty"`
	PrivateKey           string                  `json:"privateKey,omitempty"`
	PrivateKeyPassphrase string                  `json:"privateKeyPassphrase,omitempty"`
}

type DesktopSFTPFileInfo struct {
	Operation           *DesktopSFTPChangeResult `json:"operation,omitempty"`
	MetadataUnavailable bool                     `json:"metadata_unavailable,omitempty"`
	RefreshError        string                   `json:"refresh_error,omitempty"`
	Name                string                   `json:"name"`
	Path                string                   `json:"path"`
	Size                int64                    `json:"size"`
	Mode                uint32                   `json:"mode"`
	ModTime             string                   `json:"mod_time"`
	IsDir               bool                     `json:"is_dir"`
	IsLink              bool                     `json:"is_link"`
	LinkTarget          string                   `json:"link_target,omitempty"`
	Permission          string                   `json:"permission,omitempty"`
}

type DesktopSFTPDirectoryListResult struct {
	Path    string                `json:"path"`
	Files   []DesktopSFTPFileInfo `json:"files"`
	Parent  string                `json:"parent,omitempty"`
	CanRead bool                  `json:"can_read"`
}

type DesktopSFTPBatchOperationError struct {
	Path    string `json:"path"`
	Error   string `json:"error"`
	Message string `json:"message"`
}

type DesktopSFTPBatchDeleteResult struct {
	Operation *DesktopSFTPChangeResult         `json:"operation,omitempty"`
	Effects   DesktopSFTPDeleteEffects         `json:"effects"`
	Success   []string                         `json:"success"`
	Failed    []DesktopSFTPBatchOperationError `json:"failed"`
	Total     int                              `json:"total"`
}

type DesktopSFTPDirectTransferResult struct {
	Success bool   `json:"success"`
	TaskID  string `json:"task_id"`
	Message string `json:"message"`
}

type DesktopSFTPDiskUsageResult struct {
	Path         string  `json:"path"`
	Total        int64   `json:"total"`
	Used         int64   `json:"used"`
	Available    int64   `json:"available"`
	UsagePercent float64 `json:"usage_percent"`
}
