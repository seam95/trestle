import React from "react"

import type { ProviderLoginState } from "@pialo/contracts"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { SETTINGS_CONTROL_CLUSTER_CLASS } from "@/components/sections/shared/SettingsSection"
import { useI18n } from "@/lib/i18n"

export interface ProviderLoginDialogProps {
  login: ProviderLoginState
  onReply: (value: string) => Promise<void>
  onCancel: () => Promise<void>
  onDismiss: () => void
}

export const ProviderLoginDialog: React.FC<ProviderLoginDialogProps> = ({
  login,
  onReply,
  onCancel,
  onDismiss,
}) => {
  const { t } = useI18n()
  const [value, setValue] = React.useState("")
  const [selectValue, setSelectValue] = React.useState("")
  const [sending, setSending] = React.useState(false)

  const prompt = login.prompt
  const pending = login.status === "pending"
  const selected = prompt?.type === "select" ? selectValue : value

  const submit = async () => {
    if (!selected) return
    setSending(true)
    try {
      await onReply(selected)
      setValue("")
      setSelectValue("")
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="tr-tile rounded-lg p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h3 className="typography-ui-label font-medium text-foreground">
            {login.provider} · {login.method === "oauth" ? "OAuth" : t("settings.providers.page.auth.apiKeyLabel")}
          </h3>
          <p className="typography-meta text-muted-foreground">
            {login.status === "completed"
              ? t("settings.providers.page.toast.oauthCompleted")
              : login.status === "failed"
                ? login.error ?? t("settings.providers.page.auth.oauth.error.declined")
                : login.status === "cancelled"
                  ? t("settings.providers.page.actions.cancel")
                  : login.message ?? t("settings.providers.page.auth.oauth.waiting")}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={login.status === "pending" ? onCancel : onDismiss}>
          {login.status === "pending" ? t("settings.providers.page.actions.cancel") : t("settings.providers.page.actions.complete")}
        </Button>
      </div>

      {login.authUrl ? (
        <div className="mt-3 flex flex-col gap-2">
          <a dir="ltr" className="typography-meta break-all text-[var(--primary-text)] underline" href={login.authUrl} target="_blank" rel="noreferrer">
            {login.authUrl}
          </a>
          {login.deviceCode ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="typography-meta text-muted-foreground">{t("settings.providers.page.auth.oauth.deviceCodeLabel")}</span>
              <code dir="ltr" className="tr-tile-inset rounded-sm px-2 py-0.5 typography-code">{login.deviceCode}</code>
            </div>
          ) : null}
        </div>
      ) : null}

      {pending && !prompt && login.loginId.startsWith("mcplogin_") && Boolean(login.authUrl) ? (
        <div className="mt-3 space-y-2">
          <p className="typography-meta text-muted-foreground">{t("settings.providers.page.auth.oauth.pasteRedirectHint")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="text"
              className={SETTINGS_CONTROL_CLUSTER_CLASS}
              value={value}
              placeholder={t("settings.providers.page.auth.oauth.pasteRedirectPlaceholder")}
              onChange={(event) => setValue(event.target.value)}
            />
            <Button size="sm" disabled={!value.trim() || sending} onClick={() => void submit()}>
              {t("settings.providers.page.actions.continue")}
            </Button>
          </div>
        </div>
      ) : null}

      {pending && prompt ? (
        <div className="mt-3 space-y-2">
          <p className="typography-meta text-muted-foreground">{prompt.message}</p>
          <div className="flex flex-wrap items-center gap-2">
            {prompt.type === "select" ? (
              <Select value={selectValue} onValueChange={setSelectValue}>
                <SelectTrigger className={SETTINGS_CONTROL_CLUSTER_CLASS} aria-label={prompt.message}>
                  <SelectValue>
                    {(current) => prompt.options.find((option) => option.id === current)?.label ?? t("settings.providers.page.auth.field.other")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {prompt.options.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                type={prompt.type === "secret" ? "password" : "text"}
                className={SETTINGS_CONTROL_CLUSTER_CLASS}
                value={value}
                placeholder={prompt.placeholder ?? t("settings.providers.page.auth.apiKeyPlaceholder")}
                onChange={(event) => setValue(event.target.value)}
              />
            )}
            <Button size="sm" disabled={!selected || sending} onClick={() => void submit()}>
              {t("settings.providers.page.actions.continue")}
            </Button>
          </div>
        </div>
      ) : null}

      {!pending && login.error ? (
        <p className="mt-2 typography-meta text-[var(--status-error)]">{login.error}</p>
      ) : null}
    </div>
  )
}
