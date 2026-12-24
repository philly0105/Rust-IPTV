import { useCallback } from 'react';
import { useSearchParams } from 'react-router';

/**
 * One of a page's choices (the chip that is on) in the URL, so that a reload, Back and the same page of
 * one source keep it. The first choice is the default and stays out of the URL, as does anything else.
 */
export function useUrlChoice<T extends string>(name: string, choices: readonly T[]): [T, (value: T) => void] {
  const [params, setParams] = useSearchParams();
  const asked = params.get(name);
  const first = choices[0]!;
  const choose = useCallback(
    (value: T) =>
      setParams(
        (was) => {
          const next = new URLSearchParams(was);
          if (value === first) next.delete(name);
          else next.set(name, value);
          return next;
        },
        { replace: true },
      ),
    [setParams, name, first],
  );
  return [choices.find((c) => c === asked) ?? first, choose];
}
