import { StreamdownTextPrimitive } from "@assistant-ui/react-streamdown"
import "katex/dist/katex.min.css"
import { cjk } from "@streamdown/cjk"
import { createCodePlugin, type ThemeInput } from "@streamdown/code"
import { math } from "@streamdown/math"
import { mermaid } from "./lazy-mermaid"
import type { MermaidOptions, StreamdownTranslations } from "streamdown"
import { useReducedMotion } from "motion/react"
import { useAuiState } from "@assistant-ui/react"
import { useTranslation } from "react-i18next"
import { StreamingText, streamingTextAnimation } from "./streaming-text"

export const STREAMDOWN_ZH_TRANSLATIONS: Partial<StreamdownTranslations> = {
  close: "关闭",
  copied: "已复制",
  copyCode: "复制代码",
  copyLink: "复制链接",
  copyTable: "复制表格",
  copyTableAsCsv: "复制为 CSV",
  copyTableAsMarkdown: "复制为 Markdown",
  copyTableAsTsv: "复制为 TSV",
  downloadDiagram: "下载图表",
  downloadDiagramAsMmd: "下载为 MMD",
  downloadDiagramAsPng: "下载为 PNG",
  downloadDiagramAsSvg: "下载为 SVG",
  downloadFile: "下载文件",
  downloadImage: "下载图片",
  downloadTable: "下载表格",
  downloadTableAsCsv: "下载为 CSV",
  downloadTableAsMarkdown: "下载为 Markdown",
  exitFullscreen: "退出全屏",
  openExternalLink: "打开外部链接",
  openLink: "打开链接",
  resetView: "重置视图",
  viewFullscreen: "全屏查看",
}

// CSS variables update already-highlighted code synchronously with the application theme.
const syntaxTheme: ThemeInput = {
  name: "easyssh-tokens",
  colors: { "editor.background": "var(--background)", "editor.foreground": "var(--foreground)" },
  tokenColors: [
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: "var(--muted-foreground)" }
    },
    {
      scope: ["keyword", "storage", "entity.name.tag"],
      settings: { foreground: "var(--primary)" }
    },
    {
      scope: ["string", "constant.numeric", "constant.language"],
      settings: { foreground: "var(--chart-2)" }
    },
    {
      scope: ["entity.name.function", "support.function"],
      settings: { foreground: "var(--chart-1)" }
    },
    { scope: ["entity.name.type", "support.type"], settings: { foreground: "var(--chart-3)" } },
    { scope: ["invalid"], settings: { foreground: "var(--destructive)" } }
  ]
}
const syntaxThemes: [ThemeInput, ThemeInput] = [syntaxTheme, syntaxTheme]
const code = createCodePlugin({ themes: syntaxThemes })
// Official assistant-ui Streamdown integration; shares the current part's stream state.
const plugins = { cjk, code, math, mermaid }
const diagramOptions: MermaidOptions = {
  config: {
    theme: "base",
    themeCSS: `
      .node rect, .node circle, .node ellipse, .node polygon, .node path, .actor {
        fill: var(--muted) !important; stroke: var(--border) !important;
      }
      .cluster rect { fill: var(--card) !important; stroke: var(--border) !important; }
      text, .label, .nodeLabel, .edgeLabel, .edgeLabel p, .messageText, .labelText {
        fill: var(--foreground) !important; color: var(--foreground) !important;
      }
      .edgeLabel, .edgeLabel p { background-color: var(--background) !important; }
      .flowchart-link, .messageLine0, .messageLine1, .actor-line {
        stroke: var(--muted-foreground) !important;
      }
      marker path { fill: var(--muted-foreground) !important; stroke: var(--muted-foreground) !important; }
    `
  }
}
export function MarkdownText() {
  const { i18n } = useTranslation("aiAssistant")
  const reducedMotion = useReducedMotion()
  const streaming = useAuiState((s) => s.message.status?.type === "running")
  const translations = i18n.language.toLowerCase().startsWith("zh") ? STREAMDOWN_ZH_TRANSLATIONS : undefined
  return (
    <StreamingText streaming={streaming}>
      <StreamdownTextPrimitive
        plugins={plugins}
        shikiTheme={syntaxThemes}
        mermaid={diagramOptions}
        tableMaxHeight={0}
        translations={translations}
        defer
        smooth={!reducedMotion}
        animated={streaming && !reducedMotion ? streamingTextAnimation : false}
        caret="block"
        className="assistant-prose w-full min-w-0 max-w-full text-sm leading-6 [overflow-wrap:anywhere] [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
      />
    </StreamingText>
  )
}
