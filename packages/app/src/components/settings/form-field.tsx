import * as React from "react"
import type { TFunction } from "i18next"
import type { FieldValues, Path, PathValue, UseFormReturn } from "react-hook-form"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { FormDialogHint } from "@/components/ui/form-dialog"

interface BaseFormFieldProps<TFieldValues extends FieldValues> {
  form: UseFormReturn<TFieldValues>
  name: Path<TFieldValues>
  label: string
  description?: string
  required?: boolean
  disabled?: boolean
  className?: string
}

interface FormInputProps<TFieldValues extends FieldValues> extends BaseFormFieldProps<TFieldValues> {
  action?: React.ReactNode
  type?: "text" | "number" | "email" | "url" | "password"
  placeholder?: string
  min?: number
  max?: number
  step?: number
}

interface FormSelectProps<TFieldValues extends FieldValues> extends BaseFormFieldProps<TFieldValues> {
  placeholder?: string
  options: Array<{ label: string; value: string }>
}

interface FormTextareaProps<TFieldValues extends FieldValues> extends BaseFormFieldProps<TFieldValues> {
  placeholder?: string
  rows?: number
}

function getTranslatedErrorMessage(t: TFunction, error: unknown): string | undefined {
  if (!error || typeof error !== "object") {
    return undefined
  }

  const rawMessage = "message" in error ? error.message : undefined
  if (typeof rawMessage !== "string") {
    return undefined
  }

  return rawMessage.startsWith("settingsValidation.")
    ? t(rawMessage.slice("settingsValidation.".length))
    : rawMessage
}

function useFieldError<TFieldValues extends FieldValues>(form: UseFormReturn<TFieldValues>, name: Path<TFieldValues>) {
  const { t } = useTranslation("settingsValidation")
  return getTranslatedErrorMessage(t, form.formState.errors[name])
}

/** Label above the control. Help text stays available from the info icon while errors remain visible. */
function Field({ id, label, required, description, action, error, className, children }: {
  id: string
  label: string
  required?: boolean
  description?: string
  action?: React.ReactNode
  error?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      {label && (
        <div className="flex min-h-5 flex-wrap items-center gap-1">
          <Label htmlFor={id} className="flex flex-wrap items-baseline gap-x-1 gap-y-0 leading-5">
            {label}
            {required && <span aria-hidden="true" className="text-negative">*</span>}
          </Label>
          {description && <FormDialogHint ariaLabel={description}>{description}</FormDialogHint>}
          {action && <div className="ml-auto">{action}</div>}
        </div>
      )}
      {children}
      {error
        ? <p role="alert" id={`${id}-hint`} className="max-w-[52ch] text-xs leading-5 text-negative [overflow-wrap:anywhere]">{error}</p>
        : description && <span id={`${id}-hint`} className="sr-only">{description}</span>}
    </div>
  )
}

/**
 * 表单输入字段
 */
export function FormInput<TFieldValues extends FieldValues>({
  form,
  name,
  label,
  description,
  required,
  disabled,
  action,
  type = "text",
  placeholder,
  min,
  max,
  step,
  className,
}: FormInputProps<TFieldValues>) {
  const error = useFieldError(form, name)
  return (
    <Field id={name} label={label} required={required} description={description} error={error} className={className} action={action}>
      <Input
        id={name}
        type={type}
        className={cn(type === "number" && "max-w-40 tabular-nums")}
        placeholder={placeholder}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        // Stops browsers from filling saved sign-in passwords into service credentials.
        autoComplete={type === "password" ? "new-password" : undefined}
        aria-invalid={!!error}
        aria-required={required}
        aria-describedby={description || error ? `${name}-hint` : undefined}
        {...form.register(name, { valueAsNumber: type === "number" })}
      />
    </Field>
  )
}

/**
 * 表单开关字段
 */
export function FormSwitch<TFieldValues extends FieldValues>({
  form,
  name,
  label,
  description,
  disabled,
  className,
}: BaseFormFieldProps<TFieldValues>) {
  const value = form.watch(name)

  return (
    <div className={cn("flex min-w-0 max-w-xl items-center justify-between gap-4 py-1.5", className)}>
      <div className="flex min-w-0 items-center gap-1">
        <Label htmlFor={name}>{label}</Label>
        {description && <FormDialogHint ariaLabel={description}>{description}</FormDialogHint>}
        {description && <span id={`${name}-hint`} className="sr-only">{description}</span>}
      </div>
      <Switch
        id={name}
        className="shrink-0"
        aria-describedby={description ? `${name}-hint` : undefined}
        checked={!!value}
        disabled={disabled}
        onCheckedChange={(checked) => form.setValue(
          name,
          checked as PathValue<TFieldValues, Path<TFieldValues>>,
          { shouldDirty: true, shouldValidate: true },
        )}
      />
    </div>
  )
}

/**
 * 表单选择字段
 */
export function FormSelect<TFieldValues extends FieldValues>({
  form,
  name,
  label,
  description,
  required,
  disabled,
  placeholder,
  options,
  className,
}: FormSelectProps<TFieldValues>) {
  const error = useFieldError(form, name)
  const value = form.watch(name)

  return (
    <Field id={name} label={label} required={required} description={description} error={error} className={className}>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(val) => form.setValue(
          name,
          val as PathValue<TFieldValues, Path<TFieldValues>>,
          { shouldDirty: true, shouldValidate: true },
        )}
      >
        <SelectTrigger
          id={name}
          className="w-full"
          aria-invalid={!!error}
          aria-required={required}
          aria-describedby={description || error ? `${name}-hint` : undefined}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

/**
 * 表单文本域字段
 */
export function FormTextarea<TFieldValues extends FieldValues>({
  form,
  name,
  label,
  description,
  required,
  disabled,
  placeholder,
  rows = 3,
  className,
}: FormTextareaProps<TFieldValues>) {
  const error = useFieldError(form, name)
  return (
    <Field id={name} label={label} required={required} description={description} error={error} className={className}>
      <Textarea
        id={name}
        placeholder={placeholder}
        rows={rows}
        disabled={disabled}
        aria-invalid={!!error}
        aria-required={required}
        aria-describedby={description || error ? `${name}-hint` : undefined}
        {...form.register(name)}
      />
    </Field>
  )
}
