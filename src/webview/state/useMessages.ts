/**
 * The message box's state. `model/messages.mts` holds the rules, and this hook adds the one
 * thing that a reducer cannot: the clock that clears an info message.
 */
import { useCallback, useEffect, useReducer, useState } from "react";
import { NO_MESSAGES, reduceMessages } from "../model/messages.mjs";

/** How long a success or info message stays, once nothing holds it. */
const INFO_DURATION = 4_000;

export function useMessages() {
  const [messages, dispatch] = useReducer(reduceMessages, NO_MESSAGES);
  /** True while the pointer or the keyboard focus is on the info message. */
  const [held, setHeld] = useState(false);

  /**
   * The clock restarts when the hold ends, so a reader who moves away gets the full time
   * again and not whatever was left when they arrived.
   */
  const info = messages.info;
  useEffect(() => {
    if (!info || held) {
      return;
    }
    const timer = setTimeout(
      () => dispatch({ type: "expire", id: info.id }),
      INFO_DURATION
    );
    return () => clearTimeout(timer);
  }, [info, held]);

  /**
   * Report an outcome. An error stays until it is dismissed, and `command` is the `git` or `gh`
   * command whose output it is, which **Copy** includes.
   */
  const showMessage = useCallback(
    (text: string, isError = true, command?: string) =>
      dispatch(
        isError ? { type: "error", text, command } : { type: "info", text }
      ),
    []
  );
  const dismissError = useCallback(() => dispatch({ type: "dismiss" }), []);
  const stepError = useCallback(
    (by: 1 | -1) => dispatch({ type: "step", by }),
    []
  );

  return { messages, showMessage, dismissError, stepError, holdInfo: setHeld };
}
