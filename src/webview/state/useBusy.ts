/**
 * Which of a panel's actions are running, so each button can show it and refuse a second
 * press.
 *
 * `whileBusy` both sets and clears the flag. A caller that sets the flag by hand around an
 * `await` can leave a button disabled until the next reload, because an early return or a
 * throw skips the line that clears the flag. The keys are a union per caller, so
 * `busy.has("subimt")` fails to compile and does not read as "not busy".
 */
import { useCallback, useState } from "react";

export function useBusy<Key extends string>() {
  const [busy, setBusy] = useState<ReadonlySet<Key>>(new Set<Key>());

  const whileBusy = useCallback(
    async <T>(key: Key, work: () => Promise<T>): Promise<T> => {
      setBusy(current => new Set(current).add(key));
      try {
        return await work();
      } finally {
        setBusy(current => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
      }
    },
    []
  );

  return { busy, whileBusy };
}
