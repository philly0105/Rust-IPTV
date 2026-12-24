import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

/**
 * A page's search text mirrored into `?q=`, so a reload or Back keeps what the user typed. It is held
 * here too, so typing never waits on the router. Every keystroke replaces the URL's entry.
 */
export function useUrlSearch(): [string, (value: string) => void] {
  const [params, setParams] = useSearchParams();
  const inUrl = params.get('q') ?? '';
  const [search, setSearch] = useState(inUrl);
  useEffect(() => setSearch(inUrl), [inUrl]);
  const update = useCallback(
    (value: string) => {
      setSearch(value);
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value) next.set('q', value);
          else next.delete('q');
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  return [search, update];
}
