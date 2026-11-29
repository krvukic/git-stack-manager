/**
 * Which click asks for a tab that does not take focus, and what to call the key that asks.
 *
 * The modifier key differs by platform. macOS defines Control-click as the secondary click,
 * so a rule that accepted both modifiers everywhere would turn a right-click into an open.
 * Command is the modifier on macOS, and Control is the modifier on Linux and Windows. VS
 * Code's own keybindings split the platforms the same way.
 *
 * The user agent is an argument and is not read here. So a test can check the rule without a
 * browser, and the webview keeps its one `navigator` read at its edge.
 */

/** A mouse event's modifier flags, which are all that these functions need from the event. */
export type ClickModifiers = {
  metaKey: boolean;
  ctrlKey: boolean;
};

function onMac(userAgent: string): boolean {
  return /Mac|iPhone|iPad|iPod/.test(userAgent);
}

/** True when the click asked for a background tab: Command on a Mac, Control elsewhere. */
export function opensInBackground(
  event: ClickModifiers,
  userAgent: string
): boolean {
  return onMac(userAgent) ? event.metaKey : event.ctrlKey;
}

/** The modifier's name for a tooltip, in the form that the reader's own keyboard prints. */
export function backgroundModifierName(userAgent: string): string {
  return onMac(userAgent) ? "⌘" : "Ctrl";
}
