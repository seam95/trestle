import React from "react"

import type { WebSearchOutput } from "@/lib/chat/websearch"

export interface WebSearchResultsProps {
  output: WebSearchOutput
  providerId?: string | null
}

export const WebSearchResults: React.FC<WebSearchResultsProps> = ({ output }) => (
  <div className="flex flex-col gap-1">
    {output.results.map((result, index) => (
      <a
        key={`${result.url ?? "result"}-${index}`}
        href={result.url}
        target="_blank"
        rel="noreferrer"
        className="typography-meta break-all text-primary underline"
      >
        {result.title ?? result.url ?? ""}
      </a>
    ))}
  </div>
)
