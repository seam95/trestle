import * as React from 'react'

export function useUiBlockNotDrawn(errors: readonly string[] | null, onNotDrawn?: (errors: string[]) => void): void {
  React.useEffect(() => {
    if (errors) onNotDrawn?.([...errors])
  }, [errors, onNotDrawn])
}
