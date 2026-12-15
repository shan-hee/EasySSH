package app

func desktopSFTPTaskCenterType(kind desktopSFTPTaskKind) string {
	switch kind {
	case desktopSFTPTaskUpload:
		return "sftp_upload"
	case desktopSFTPTaskDownload:
		return "sftp_download"
	case desktopSFTPTaskDelete:
		return "sftp_recursive_delete"
	case desktopSFTPTaskDeleteEntry:
		return "sftp_delete"
	case desktopSFTPTaskMkdir:
		return "sftp_mkdir"
	case desktopSFTPTaskRename:
		return "sftp_rename"
	case desktopSFTPTaskChmod:
		return "sftp_chmod"
	case desktopSFTPTaskWrite:
		return "sftp_write"
	default:
		return "sftp_transfer"
	}
}

func desktopSFTPTaskCenterTitle(kind desktopSFTPTaskKind) string {
	switch kind {
	case desktopSFTPTaskUpload:
		return "SFTP 上传"
	case desktopSFTPTaskDownload:
		return "SFTP 下载"
	case desktopSFTPTaskDelete:
		return "SFTP 递归删除"
	case desktopSFTPTaskDeleteEntry:
		return "SFTP 删除"
	case desktopSFTPTaskMkdir:
		return "SFTP 创建目录"
	case desktopSFTPTaskRename:
		return "SFTP 重命名"
	case desktopSFTPTaskChmod:
		return "SFTP 修改权限"
	case desktopSFTPTaskWrite:
		return "SFTP 保存文件"
	default:
		return "SFTP 跨服务器传输"
	}
}

func desktopSFTPTaskTotalCount(kind desktopSFTPTaskKind, total int64) int {
	if (kind == desktopSFTPTaskDelete || kind == desktopSFTPTaskDeleteEntry) && total > 0 {
		return int(total)
	}
	return 1
}
