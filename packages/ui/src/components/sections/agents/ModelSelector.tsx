import React from "react"

import { Input } from "@/components/ui/input"

export interface ModelSelectorProps {
  providerId: string
  modelId: string
  onChange: (providerId: string, modelId: string) => void
  directory?: string
  className?: string
  dropdownPortalToBody?: boolean
}

export const ModelSelector: React.FC<ModelSelectorProps> = ({
  providerId,
  modelId,
  onChange,
  className,
}) => (
  <Input
    inputSize="compact"
    className={className}
    value={providerId && modelId ? `${providerId}/${modelId}` : ""}
    placeholder="provider/model"
    onChange={(event) => {
      const [provider, model] = event.target.value.split("/")
      onChange(provider ?? "", model ?? "")
    }}
  />
)
