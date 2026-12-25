import * as React from "react"
import { Loader2, Upload, X, Paintbrush } from "lucide-react"
import { Button } from "@easyssh/app/components/ui/button"
import { Input } from "@easyssh/app/components/ui/input"
import { Label } from "@easyssh/app/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@easyssh/app/components/ui/select"
import { useClientAuth } from "@easyssh/app/components/client-auth-provider"
import { useSystemConfig } from "@easyssh/app/contexts/system-config-context"
import { ownerApi } from "../../lib/api/owner"
import { toast } from "sonner"
import { FormDialogHint } from "@easyssh/app/components/ui/form-dialog"
import { useTranslation } from "react-i18next"
import { getErrorMessage } from "@easyssh/app/lib/error-utils"

const timezones = [
  ["Asia/Shanghai", "timezoneOptionAsiaShanghai"],
  ["Asia/Tokyo", "timezoneOptionAsiaTokyo"],
  ["Asia/Hong_Kong", "timezoneOptionAsiaHongKong"],
  ["America/New_York", "timezoneOptionAmericaNewYork"],
  ["America/Los_Angeles", "timezoneOptionAmericaLosAngeles"],
  ["Europe/London", "timezoneOptionEuropeLondon"],
  ["Europe/Paris", "timezoneOptionEuropeParis"],
  ["UTC", "timezoneOptionUTC"],
] as const

export function AccountProfile() {
  const { t: common } = useTranslation("common")
  const { t: tAccount } = useTranslation("accountSettings")
  const { user, refreshUser, updatePreferences } = useClientAuth()
  const { config } = useSystemConfig()
  // 个人信息表单状态
  const [profileForm, setProfileForm] = React.useState({
    username: "",
    email: "",
  })
  const [profileLoading, setProfileLoading] = React.useState(false)

  // 头像上传状态
  const [avatarFile, setAvatarFile] = React.useState<File | null>(null)
  const [avatarPreview, setAvatarPreview] = React.useState<string>("")
  const fileInputRef = React.useRef<HTMLInputElement>(null)

  // 个人偏好状态（时区）
  const [preferencesForm, setPreferencesForm] = React.useState({
    timezone: "",
  })
  const [preferencesLoading, setPreferencesLoading] = React.useState(false)

  const [generating, setGenerating] = React.useState(false)
  const generation = React.useRef<AbortController | null>(null)
  const timezone = user?.timezone || config?.default_timezone || "Asia/Shanghai"
  const resetProfile = React.useCallback(() => {
    generation.current?.abort()
    setGenerating(false)
    setProfileForm({ username: user?.username ?? "", email: user?.email ?? "" })
    setAvatarFile(null)
    setAvatarPreview(user?.avatar ?? "")
  }, [user?.username, user?.email, user?.avatar])

  React.useEffect(() => {
    resetProfile()
    return () => generation.current?.abort()
  }, [resetProfile])
  React.useEffect(() => { setPreferencesForm({ timezone }) }, [timezone])
  React.useEffect(() => {
    if (!avatarFile) return
    const preview = URL.createObjectURL(avatarFile)
    setAvatarPreview(preview)
    return () => URL.revokeObjectURL(preview)
  }, [avatarFile])

  // 处理头像文件选择
  const handleAvatarSelect = React.useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return

    // 验证文件类型
    if (!file.type.startsWith('image/')) {
      toast.error(tAccount("avatarFileTypeError"))
      return
    }

    // 验证文件大小（限制 5MB）
    if (file.size > 5 * 1024 * 1024) {
      toast.error(tAccount("avatarFileSizeError"))
      return
    }

    setAvatarFile(file)
  }, [tAccount])

  // 清空头像预览（不立即保存）
  const handleRemoveAvatar = React.useCallback(() => {
    setAvatarFile(null)
    setAvatarPreview("")
  }, [])

  // 生成 DiceBear 头像
  const handleGenerateDiceBearAvatar = async () => {
    const request = new AbortController()
    generation.current = request
    setGenerating(true)
    try {
      const seed = Math.random().toString(36).slice(2)
      const response = await fetch(`https://api.dicebear.com/7.x/notionists-neutral/svg?seed=${seed}`, { signal: request.signal })
      if (!response.ok) throw new Error()
      const svg = await response.text()
      if (request.signal.aborted) return
      const bytes = new TextEncoder().encode(svg)
      const base64 = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""))
      setAvatarPreview(`data:image/svg+xml;base64,${base64}`)
      setAvatarFile(null)
      toast.success(tAccount("avatarGenerateSuccess"))
    } catch {
      if (!request.signal.aborted) toast.error(tAccount("avatarGenerateFailed"))
    } finally {
      if (generation.current === request) setGenerating(false)
    }
  }

  // 压缩图片
  const compressImage = (file: File, maxWidth: number, maxHeight: number): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = (e) => {
        const img = document.createElement('img')
        img.onload = () => {
          const canvas = document.createElement('canvas')
          let width = img.width
          let height = img.height

          // 计算缩放比例（保持宽高比，缩放到正方形）
          const size = Math.min(maxWidth, maxHeight)
          if (width > height) {
            if (width > size) {
              height = (height * size) / width
              width = size
            }
          } else {
            if (height > size) {
              width = (width * size) / height
              height = size
            }
          }

          canvas.width = width
          canvas.height = height

        const ctx = canvas.getContext('2d')
        if (!ctx) {
          reject(new Error("Failed to get canvas context"))
          return
        }

          // 绘制白色背景（避免透明背景转 JPEG 变黑）
          ctx.fillStyle = '#FFFFFF'
          ctx.fillRect(0, 0, width, height)
          ctx.drawImage(img, 0, 0, width, height)

          // 转换为 base64（JPEG 格式，质量 0.6 降低文件大小）
          const base64 = canvas.toDataURL('image/jpeg', 0.6)

          // 检查 base64 大小（如果超过 500KB 则进一步降低质量）
          if (base64.length > 500 * 1024) {
            const smallerBase64 = canvas.toDataURL('image/jpeg', 0.4)
            resolve(smallerBase64)
          } else {
            resolve(base64)
          }
        }
        img.onerror = () => reject(new Error("Image load failed"))
        img.src = e.target?.result as string
      }
      reader.onerror = () => reject(new Error("File read failed"))
      reader.readAsDataURL(file)
    })
  }

  // 保存个人信息：资料接口整体替换，语言与时区沿用当前值
  const handleSaveProfile = React.useCallback(async () => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!emailRegex.test(profileForm.email.trim())) {
      toast.error(tAccount("toastInvalidEmail"))
      return
    }

    setProfileLoading(true)
    try {
      const avatar = avatarFile ? await compressImage(avatarFile, 128, 128) : avatarPreview
      await ownerApi.updateProfile({
        username: profileForm.username.trim(),
        email: profileForm.email.trim(),
        avatar,
        language: user?.language,
        timezone: user?.timezone,
      })
      await refreshUser()
      setAvatarFile(null)
      setAvatarPreview(avatar)
      toast.success(tAccount("toastProfileSaved"))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, tAccount("toastSaveFailed")))
    } finally {
      setProfileLoading(false)
    }
  }, [profileForm, avatarFile, avatarPreview, refreshUser, tAccount, user?.language, user?.timezone])

  // 保存个人偏好（时区）
  const handleSavePreferences = React.useCallback(async () => {
    if (!updatePreferences || preferencesLoading) return
    if (!preferencesForm.timezone) {
      toast.error(tAccount("toastTimezoneRequired"))
      return
    }

    setPreferencesLoading(true)
    try {
      await updatePreferences({ timezone: preferencesForm.timezone })
      toast.success(tAccount("toastPreferencesSaved"))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, tAccount("toastSaveFailed")))
    } finally {
      setPreferencesLoading(false)
    }
  }, [preferencesForm, preferencesLoading, tAccount, updatePreferences])
  const dirty = profileForm.username !== user?.username || profileForm.email !== user?.email || avatarPreview !== (user?.avatar ?? "")
  const busy = profileLoading || preferencesLoading || generating || !user
  const changedTimezone = preferencesForm.timezone !== timezone

  return (
    <div className="space-y-6">
      <form className="space-y-5" onSubmit={event => {
        event.preventDefault()
        if (!busy && dirty) void handleSaveProfile()
      }}>
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            disabled={busy}
            aria-label={tAccount("avatarUpload")}
            onClick={() => fileInputRef.current?.click()}
            className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-full border bg-muted text-lg font-semibold focus-visible:outline-2 focus-visible:outline-ring"
          >
            {avatarPreview
              ? <img src={avatarPreview} alt={tAccount("avatarPreviewAlt")} className="size-full object-cover" />
              : profileForm.username.trim().slice(0, 1).toUpperCase() || "?"}
          </button>
          <input ref={fileInputRef} type="file" accept="image/*" onChange={handleAvatarSelect} hidden />
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => fileInputRef.current?.click()}>
                <Upload />{tAccount("avatarUpload")}
              </Button>
              <FormDialogHint ariaLabel={tAccount("avatarSupportHint")}>{tAccount("avatarSupportHint")}</FormDialogHint>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleGenerateDiceBearAvatar()}>
                {generating ? <Loader2 className="animate-spin" /> : <Paintbrush />}{tAccount("avatarGenerate")}
              </Button>
              {avatarPreview && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={handleRemoveAvatar}>
                <X />{tAccount("avatarRemove")}
              </Button>}
            </div>
          </div>
        </div>
        <div className="grid gap-4 @xl/account:grid-cols-2">
          <div className="min-w-0 space-y-2">
            <Label htmlFor="username">{tAccount("usernameLabel")}</Label>
            <Input id="username" required autoComplete="username" disabled={busy} value={profileForm.username}
              placeholder={tAccount("usernamePlaceholder")} onChange={e => setProfileForm({ ...profileForm, username: e.target.value })} />
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="email">{tAccount("emailLabel")}</Label>
            <Input id="email" type="email" required autoComplete="email" disabled={busy} value={profileForm.email}
              placeholder={tAccount("emailPlaceholder")} onChange={e => setProfileForm({ ...profileForm, email: e.target.value })} />
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {dirty && <Button type="button" variant="ghost" disabled={busy} onClick={resetProfile}>{common("cancel")}</Button>}
          <Button type="submit" disabled={busy || !dirty || !profileForm.username.trim()}>
            {profileLoading && <Loader2 className="animate-spin" />}{tAccount("saveProfileButton")}
          </Button>
        </div>
      </form>
      <section className="space-y-4 pt-2">
        <h4 className="text-sm font-semibold">{tAccount("preferencesTitle")}</h4>
        <div className="space-y-2">
          <Label htmlFor="timezone">{tAccount("timezoneLabel")}</Label>
          <Select value={preferencesForm.timezone} disabled={busy || !updatePreferences} onValueChange={timezone => setPreferencesForm({ timezone })}>
            <SelectTrigger id="timezone" className="w-full"><SelectValue placeholder={tAccount("timezonePlaceholder")} /></SelectTrigger>
            <SelectContent>
              {!timezones.some(([zone]) => zone === timezone) && <SelectItem value={timezone}>{timezone}</SelectItem>}
              {timezones.map(([zone, key]) => <SelectItem key={zone} value={zone}>{tAccount(key)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {changedTimezone && <Button variant="ghost" disabled={busy} onClick={() => setPreferencesForm({ timezone })}>{common("cancel")}</Button>}
          <Button disabled={busy || !changedTimezone || !updatePreferences} onClick={() => void handleSavePreferences()}>
            {preferencesLoading && <Loader2 className="animate-spin" />}{tAccount("savePreferencesButton")}
          </Button>
        </div>
      </section>
    </div>
  )
}
