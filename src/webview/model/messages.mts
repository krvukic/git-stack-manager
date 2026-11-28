/**
 * What the message box holds: every error until it is dismissed, and the newest info message.
 *
 * A reducer apart from the component, so each rule is assertable without a tree: a new error
 * never moves the one on screen, a repeated error adds no entry, and a dismissal from the
 * middle lands on the error that took its place.
 */
export type BoxMessage = {
  id: number;
  text: string;
  /** The `git` or `gh` command that failed, when `text` is that command's output. */
  command: string | null;
};

export type MessageBoxState = {
  /** Oldest first. */
  errors: BoxMessage[];
  /** Index into `errors` of the one on screen. */
  shown: number;
  /** The success or info message on screen, which a timer clears. */
  info: BoxMessage | null;
  nextId: number;
};

export type MessageAction =
  | { type: "error"; text: string; command?: string | null | undefined }
  | { type: "info"; text: string }
  /** Dismiss the error on screen. */
  | { type: "dismiss" }
  | { type: "step"; by: 1 | -1 }
  /** Clear the info message, unless a newer one has replaced it. */
  | { type: "expire"; id: number };

export const NO_MESSAGES: MessageBoxState = {
  errors: [],
  shown: 0,
  info: null,
  nextId: 1,
};

export function reduceMessages(
  state: MessageBoxState,
  action: MessageAction
): MessageBoxState {
  switch (action.type) {
    case "error": {
      // A read that fails after every save would otherwise fill the box with one message.
      if (state.errors.some(error => error.text === action.text)) {
        return state;
      }
      const error = {
        id: state.nextId,
        text: action.text,
        command: action.command ?? null,
      };
      return {
        ...state,
        errors: [...state.errors, error],
        nextId: state.nextId + 1,
      };
    }
    case "info":
      return {
        ...state,
        info: { id: state.nextId, text: action.text, command: null },
        nextId: state.nextId + 1,
      };
    case "dismiss": {
      const errors = state.errors.filter((_, index) => index !== state.shown);
      return {
        ...state,
        errors,
        shown: Math.max(0, Math.min(state.shown, errors.length - 1)),
      };
    }
    case "step":
      return {
        ...state,
        shown: Math.max(
          0,
          Math.min(state.shown + action.by, state.errors.length - 1)
        ),
      };
    case "expire":
      return state.info?.id === action.id ? { ...state, info: null } : state;
  }
}

/**
 * What **Copy** puts on the clipboard. An error that is a command's output goes under the
 * command, as a terminal shows it, so a paste into a bug report reads on its own.
 */
export function copyText(message: BoxMessage): string {
  return message.command
    ? `$ ${message.command}\n${message.text}`
    : message.text;
}
