/**
 * 镜像列表组件
 */

import { useMemo, useState } from "react"
import { Copy, Package, Search, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { toast } from "sonner"
import type { DockerContainer, DockerImage } from "../types"
import { getComposeInfo } from "../types"

interface ImageListProps {
  images: DockerImage[]
  containers?: DockerContainer[]
}

interface ComposeMapping {
  project: string
  service: string
}

interface ComposeProjectMeta {
  project: string
  services: string[]
  configFiles: string[]
}

interface ImageComposeMeta {
  projects: ComposeProjectMeta[]
}

interface ComposeProjectGroup {
  project: string
  images: DockerImage[]
}

const COMPOSE_CONFIG_FILES_LABEL = 'com.docker.compose.project.config_files'
const MAX_VISIBLE_MAPPINGS = 2

function getImageRowKey(image: DockerImage) {
  return `${image.id}:${image.repository}:${image.tag}`
}

function sortImages(images: DockerImage[]): DockerImage[] {
  return images.slice().sort((a, b) => {
    const repoA = (a.repository || '').toLowerCase()
    const repoB = (b.repository || '').toLowerCase()
    const repoCmp = repoA.localeCompare(repoB)
    if (repoCmp !== 0) return repoCmp

    const tagA = (a.tag || '').toLowerCase()
    const tagB = (b.tag || '').toLowerCase()
    const tagCmp = tagA.localeCompare(tagB)
    if (tagCmp !== 0) return tagCmp

    return (a.id || '').localeCompare(b.id || '')
  })
}

function parseComposeConfigFiles(rawValue?: string): string[] {
  if (!rawValue) return []
  return rawValue
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

function normalizeImageID(imageID?: string): string {
  if (!imageID) return ''
  return imageID.trim().replace(/^sha256:/, '')
}

function isContainerUsingImage(container: DockerContainer, image: DockerImage): boolean {
  const containerImage = container.image?.trim()
  if (!containerImage) {
    return false
  }

  const repository = image.repository?.trim()
  const tag = image.tag?.trim()

  if (repository && repository !== '<none>') {
    const expectedWithTag = tag && tag !== '<none>' ? `${repository}:${tag}` : repository

    if (containerImage === expectedWithTag) {
      return true
    }

    // Docker 默认 tag 为 latest，容器配置里可能只写仓库名
    if (tag === 'latest' && containerImage === repository) {
      return true
    }

    // 容器使用 digest 引用时，形如 repo@sha256:...
    if (containerImage.startsWith(`${repository}@`)) {
      return true
    }
  }

  const containerImageID = normalizeImageID(container.imageId)
  const imageID = normalizeImageID(image.id)
  if (containerImageID && imageID) {
    return (
      containerImageID === imageID
      || containerImageID.startsWith(imageID)
      || imageID.startsWith(containerImageID)
    )
  }

  return false
}

export function ImageList({
  images,
  containers = [],
}: ImageListProps) {
  const { t } = useTranslation("terminal")
  const [query, setQuery] = useState("")
  const normalizedQuery = query.trim().toLowerCase()

  // 格式化大小
  const formatSize = (bytes: number) => {
    if (bytes === 0) return '0 B'
    const k = 1024
    const sizes = ['B', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`
  }

  // 格式化时间
  const formatDate = (timestamp: number) => {
    if (!timestamp) return '-'
    const date = new Date(timestamp * 1000)
    return date.toLocaleDateString()
  }

  // 建立镜像到 Compose 项目/服务/配置文件的映射
  const composeMappingByImage = useMemo(() => {
    const result = new Map<string, ImageComposeMeta>()

    images.forEach((image) => {
      const projectMap = new Map<string, { services: Set<string>; configFiles: Set<string> }>()

      containers.forEach((container) => {
        if (!isContainerUsingImage(container, image)) {
          return
        }

        const composeInfo = getComposeInfo(container.labels || {})
        if (!composeInfo.isCompose || !composeInfo.project || !composeInfo.service) {
          return
        }

        let projectMeta = projectMap.get(composeInfo.project)
        if (!projectMeta) {
          projectMeta = {
            services: new Set<string>(),
            configFiles: new Set<string>(),
          }
          projectMap.set(composeInfo.project, projectMeta)
        }
        projectMeta.services.add(composeInfo.service)

        const configFiles = parseComposeConfigFiles(container.labels?.[COMPOSE_CONFIG_FILES_LABEL])
        configFiles.forEach((filePath) => projectMeta.configFiles.add(filePath))
      })

      const projects = Array.from(projectMap.entries()).map(([project, meta]) => {
        return {
          project,
          services: Array.from(meta.services).sort((a, b) => a.localeCompare(b)),
          configFiles: Array.from(meta.configFiles).sort((a, b) => a.localeCompare(b)),
        }
      })
      projects.sort((a, b) => a.project.localeCompare(b.project))

      result.set(getImageRowKey(image), {
        projects,
      })
    })

    return result
  }, [images, containers])

  const filteredImages = useMemo(() => {
    if (!normalizedQuery) return images
    return images.filter((image) => {
      const ref = `${image.repository || ""}:${image.tag || ""}`.toLowerCase()
      if (ref.includes(normalizedQuery) || (image.id || "").toLowerCase().includes(normalizedQuery)) {
        return true
      }
      const meta = composeMappingByImage.get(getImageRowKey(image))
      return Boolean(meta?.projects.some(p =>
        p.project.toLowerCase().includes(normalizedQuery)
        || p.services.some(s => s.toLowerCase().includes(normalizedQuery)),
      ))
    })
  }, [images, normalizedQuery, composeMappingByImage])

  const totalSize = useMemo(() => filteredImages.reduce((sum, img) => sum + (img.size || 0), 0), [filteredImages])

  // Compose 项目分组
  const composeProjectGroups = useMemo(() => {
    const groupMap = new Map<string, DockerImage[]>()

    filteredImages.forEach((image) => {
      const imageMeta = composeMappingByImage.get(getImageRowKey(image))
      const projects = imageMeta?.projects ?? []

      projects.forEach((projectMeta) => {
        const groupImages = groupMap.get(projectMeta.project) ?? []
        groupImages.push(image)
        groupMap.set(projectMeta.project, groupImages)
      })
    })

    const groups: ComposeProjectGroup[] = Array.from(groupMap.entries()).map(([project, groupImages]) => ({
      project,
      images: sortImages(groupImages),
    }))
    groups.sort((a, b) => a.project.localeCompare(b.project))

    return groups
  }, [filteredImages, composeMappingByImage])

  // 未归属任何 Compose 项目的镜像
  const ungroupedImages = useMemo(() => {
    return sortImages(filteredImages.filter((image) => {
      const imageMeta = composeMappingByImage.get(getImageRowKey(image))
      return !imageMeta || imageMeta.projects.length === 0
    }))
  }, [filteredImages, composeMappingByImage])

  const renderImageCard = (image: DockerImage, project?: string) => {
    const imageRowKey = getImageRowKey(image)
    const composeMeta = composeMappingByImage.get(imageRowKey)

    let mappings: ComposeMapping[] = []
    let composeFiles: string[] = []

    if (project) {
      const projectMeta = composeMeta?.projects.find((item) => item.project === project)
      if (projectMeta) {
        mappings = projectMeta.services.map((service) => ({ project: projectMeta.project, service }))
        composeFiles = projectMeta.configFiles
      }
    } else if (composeMeta) {
      composeMeta.projects.forEach((projectMeta) => {
        projectMeta.services.forEach((service) => {
          mappings.push({ project: projectMeta.project, service })
        })
        projectMeta.configFiles.forEach((filePath) => {
          if (!composeFiles.includes(filePath)) {
            composeFiles.push(filePath)
          }
        })
      })
    }

    const visibleMappings = mappings.slice(0, MAX_VISIBLE_MAPPINGS)
    const hiddenMappings = mappings.length - visibleMappings.length
    const firstComposeFile = composeFiles[0]
    const hiddenComposeFiles = composeFiles.length - (firstComposeFile ? 1 : 0)

    const fullRef = image.tag && image.tag !== "<none>"
      ? `${image.repository || "<none>"}:${image.tag}`
      : (image.repository || image.id.slice(0, 12))

    return (
      <div
        key={`${project || "plain"}:${imageRowKey}`}
        className="min-w-0 border-b border-border/60 px-1.5 py-1.5 last:border-b-0 hover:bg-surface-hover focus-within:bg-surface-hover motion-safe:transition-colors"
      >
        {/* 仓库:标签 + 复制 */}
        <div className="flex items-center gap-1.5">
          <Package className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate font-mono text-xs" title={fullRef}>
            {image.repository || "<none>"}
          </span>
          {image.tag && image.tag !== "<none>" && (
            <span className="max-w-[35%] shrink-0 truncate rounded bg-muted px-1 py-px font-mono text-[10px] text-muted-foreground" title={image.tag}>
              {image.tag}
            </span>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
                aria-label={t("dockerCopyImage")}
                onClick={() => {
                  void navigator.clipboard?.writeText(fullRef).then(
                    () => toast.success(t("dockerCopied", { label: t("dockerImageName") })),
                    () => toast.error(t("dockerCopyFailed")),
                  )
                }}
              >
                <Copy className="size-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t("dockerCopyImage")}</TooltipContent>
          </Tooltip>
        </div>

        {/* 详情 */}
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pl-5 text-[11px] tabular-nums text-muted-foreground">
          <span title={image.id}>{image.id.slice(0, 12)}</span>
          <span>{formatSize(image.size)}</span>
          <span>{formatDate(image.created)}</span>
        </div>

        {/* Compose 映射 */}
        {mappings.length > 0 && (
          <div className="mt-1.5 pl-5 space-y-1">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground flex-wrap">
              <span className="opacity-70">{t('dockerImageComposeMapping')}:</span>
              {visibleMappings.map((mapping) => (
                <span
                  key={`${mapping.project}:${mapping.service}`}
                  className="inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-xs"
                >
                  {mapping.project}/{mapping.service}
                </span>
              ))}
              {hiddenMappings > 0 && (
                <span className="text-xs">
                  {t('dockerImageComposeMore', { count: hiddenMappings })}
                </span>
              )}
            </div>

            {firstComposeFile && (
              <div
                className="text-xs text-muted-foreground truncate"
                title={composeFiles.join(', ')}
              >
                <span className="opacity-70">{t('dockerImageComposeFiles')}:</span>{' '}
                <span className="font-mono">{firstComposeFile}</span>
                {hiddenComposeFiles > 0 && (
                  <span className="ml-1">
                    {t('dockerImageComposeMore', { count: hiddenComposeFiles })}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  if (images.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-6 text-muted-foreground">
        <Package className="h-8 w-8 mb-2 opacity-50" />
        <span className="text-sm">{t('dockerNoImages')}</span>
      </div>
    )
  }

  return (
    <div className="flex flex-col">
      {/* 搜索与统计 */}
      <div className="sticky top-0 z-10 mb-2 space-y-1.5 border-b bg-background/95 pb-2 pt-0.5 backdrop-blur-sm">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t("dockerSearchImagesPlaceholder")}
            aria-label={t("dockerSearchImagesPlaceholder")}
            className="h-7 pl-7 pr-7 text-xs md:text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t("dockerClearSearch")}
              className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
        <div className="flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
          <span>{t("dockerImagesCount", { count: filteredImages.length })}</span>
          <span>{formatSize(totalSize)}</span>
        </div>
      </div>

      {filteredImages.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-6 text-muted-foreground">
          <Package className="mb-2 size-7 opacity-40" />
          <span className="text-xs">{t("dockerNoMatchingImages")}</span>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {composeProjectGroups.map((group) => (
            <section key={group.project} className="overflow-hidden rounded-md border border-border/60">
              <div className="flex items-center justify-between gap-2 bg-muted/35 px-2 py-1 text-xs">
                <span className="truncate font-medium" title={group.project}>{group.project}</span>
                <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                  {group.images.length}
                </span>
              </div>
              <div className="flex flex-col">
                {group.images.map((image) => renderImageCard(image, group.project))}
              </div>
            </section>
          ))}

          {ungroupedImages.length > 0 && (
            <section className="overflow-hidden rounded-md border border-border/60">
              <div className="flex items-center justify-between gap-2 bg-muted/35 px-2 py-1 text-xs text-muted-foreground">
                <span className="truncate font-medium">{t("dockerImageGroupUnassigned")}</span>
                <span className="shrink-0 text-[11px] tabular-nums">{ungroupedImages.length}</span>
              </div>
              <div className="flex flex-col">
                {ungroupedImages.map((image) => renderImageCard(image))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
