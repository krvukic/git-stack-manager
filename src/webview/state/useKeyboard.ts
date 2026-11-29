/**
 * Keyboard shortcuts, dispatched from the table that documents them.
 *
 * `shortcutActionsByKey` is built from `SHORTCUTS`. So a key cannot work while it is
 * unlisted, and a listed key cannot stop working. The previous version claimed this and did
 * not do it: the drawer read one list, and the handler was a `switch` written beside it that
 * could differ from the list.
 *
 * Each action's guard belongs to the action, not to the table. Pressing `a` with a clean
 * working copy has nothing to absorb, and `u` with no checkpoint has nothing to undo. Absorb
 * and Undo are also buttons, so `actionGuards` owns those two predicates, and the button and
 * the key both read it. A key that works while its button is disabled is a defect, not a
 * feature.
 */
import type { RenderModel, UICommit } from "#ui/renderModel";
import { useEffect } from "react";
import { canAbsorb, canUndo } from "../model/actionGuards.mjs";
import { commitsInOrder, findCommit } from "../model/commits.mjs";
import { shortcutActionsByKey } from "../model/shortcuts.mjs";

export type KeyboardActions = {
  model: RenderModel | null;
  selectedSha: string | null;
  onSelect: (sha: string) => void;
  onGoto: (commit: UICommit) => void;
  onAbsorb: () => void;
  onUndo: () => void;
  onRefresh: () => void;
  onToggleActivity: () => void;
  onToggleHelp: () => void;
  onCloseTopmost: () => void;
};

/** The controls that handle Enter themselves while they have focus. */
const ENTER_OWNERS = "button, a[href], select, summary, [role='button']";

/**
 * Whether the focused control handles Enter itself, so Goto must leave the key alone.
 *
 * Enter presses a focused button. If Goto took the key, it would cancel the press and check
 * out the selected commit: Enter on **Submit as pull request** would switch branches.
 */
function ownsEnter(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(ENTER_OWNERS) !== null;
}

export function useKeyboard(actions: KeyboardActions) {
  useEffect(() => {
    const byKey = shortcutActionsByKey();

    /**
     * Move the selection by `delta` rows. The move skips the rows that are not commits (the
     * trunk tip, bases, and ellipses), because only commits have actions.
     */
    const moveSelection = (delta: number) => {
      const model = actions.model;
      if (!model) {
        return;
      }
      const commits = commitsInOrder(model);
      if (!commits.length) {
        return;
      }
      const current = commits.findIndex(
        commit => commit.sha === actions.selectedSha
      );
      // With nothing selected, an initial Down starts at the top and Up at the end.
      const next =
        current < 0 ? (delta > 0 ? 0 : commits.length - 1) : current + delta;
      const target = commits[Math.max(0, Math.min(commits.length - 1, next))];
      if (!target) {
        return;
      }
      actions.onSelect(target.sha);
      document
        .querySelector(`[data-sha="${target.sha}"]`)
        ?.scrollIntoView({ block: "nearest" });
      // A clicked button keeps focus but shows no focus ring. Without this blur, `ownsEnter`
      // would leave the next Enter to that button: a clicked Submit would run again, on the
      // commit that the selection moved to.
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      // Leave typing alone: the panel holds a message editor.
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }
      const model = actions.model;
      if (!model) {
        return;
      }
      const action = byKey.get(event.key);
      if (!action) {
        return;
      }
      const selected = actions.selectedSha
        ? findCommit(model, actions.selectedSha)
        : null;

      switch (action) {
        case "selectAbove":
          event.preventDefault();
          moveSelection(-1);
          return;
        case "selectBelow":
          event.preventDefault();
          moveSelection(1);
          return;
        case "gotoSelected":
          if (ownsEnter(event.target)) {
            return;
          }
          if (selected && !selected.isHead) {
            event.preventDefault();
            actions.onGoto(selected);
          }
          return;
        case "absorb":
          if (canAbsorb(model)) {
            event.preventDefault();
            actions.onAbsorb();
          }
          return;
        case "undo":
          if (canUndo(model)) {
            event.preventDefault();
            actions.onUndo();
          }
          return;
        case "refresh":
          event.preventDefault();
          actions.onRefresh();
          return;
        case "toggleActivity":
          event.preventDefault();
          actions.onToggleActivity();
          return;
        case "toggleHelp":
          event.preventDefault();
          actions.onToggleHelp();
          return;
        case "closeTopmost":
          actions.onCloseTopmost();
          return;
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [actions]);
}
