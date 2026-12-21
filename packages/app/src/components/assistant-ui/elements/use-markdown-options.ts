import { useTranslation } from "react-i18next"
import type { StreamdownProps } from "streamdown"

const chineseControls: StreamdownProps["translations"] = {
  close: "关闭",
  copied: "已复制",
  copyCode: "复制代码",
  copyLink: "复制链接",
  copyTable: "复制表格",
  copyTableAsCsv: "复制为 CSV",
  copyTableAsMarkdown: "复制为 Markdown",
  copyTableAsTsv: "复制为 TSV",
  downloadFile: "下载文件",
  downloadTable: "下载表格",
  downloadTableAsCsv: "下载 CSV",
  downloadTableAsMarkdown: "下载 Markdown",
  viewFullscreen: "全屏查看",
  exitFullscreen: "退出全屏",
}

export function useMarkdownOptions() {
  const { i18n } = useTranslation("aiAssistant")
  return {
    tableMaxHeight: "none",
    translations: i18n.language.startsWith("zh") ? chineseControls : undefined,
  }
}
