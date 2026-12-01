import * as React from 'react';

import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useFileSearchStore } from '@/stores/useFileSearchStore';
import { buildCommandPaletteFileSearchKey, scoreCommandPaletteFiles } from '@/components/ui/commandPaletteFilesState';

const FILE_LIMIT = 10;

export function usePaletteFileSearch(input: { enabled: boolean; directory: string; query: string }) {
  const debounced = useDebouncedValue(input.query, 150);
  const searchFiles = useFileSearchStore((state) => state.searchFiles);
  const [results, setResults] = React.useState<Array<{ name: string; path: string; relativePath: string }>>([]);
  const [resultsKey, setResultsKey] = React.useState('');

  React.useEffect(() => {
    const trimmed = debounced.trim();
    if (!input.enabled || !input.directory || !trimmed) {
      setResults([]);
      setResultsKey('');
      return;
    }
    let cancelled = false;
    const key = buildCommandPaletteFileSearchKey(input.directory, trimmed);
    searchFiles(input.directory, trimmed, FILE_LIMIT, { type: 'file' })
      .then((hits) => {
        if (cancelled) return;
        setResults(hits.map((hit) => ({ name: hit.name, path: hit.path, relativePath: hit.relativePath })));
        setResultsKey(key);
      })
      .catch(() => {
        if (cancelled) return;
        setResults([]);
        setResultsKey('');
      });
    return () => { cancelled = true; };
  }, [debounced, input.directory, input.enabled, searchFiles]);

  const trimmed = debounced.trim();
  const scored = React.useMemo(
    () => scoreCommandPaletteFiles(
      results,
      trimmed,
      buildCommandPaletteFileSearchKey(input.directory, trimmed),
      resultsKey,
    ),
    [input.directory, results, resultsKey, trimmed],
  );
  return { scored };
}
