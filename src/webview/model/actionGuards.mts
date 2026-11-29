/**
 * Whether an action can run, for the button and the key that both offer it.
 *
 * Absorb and Undo each run from a button and from a key, and the two checks were written
 * separately. `WorkingCopy` disabled Absorb on a conflict, while `useKeyboard` also required
 * something dirty to absorb. The checks agreed only because the working copy block renders
 * when something is dirty, so the button never existed in the case that the key rejected. A
 * caller can drop that guarantee without a change to either file. With one predicate per
 * action, the button and the key read the same expression.
 */
import type { RenderModel } from "#ui/renderModel";

/**
 * Absorb needs modified files to attribute. A paused rebase makes Absorb unsafe, because
 * Absorb rewrites the commits that git is in the middle of replaying.
 */
export function canAbsorb(model: RenderModel): boolean {
  return model.uncommitted.length > 0 && !model.conflict;
}

/**
 * Undo restores refs only, so it stays available during a conflict. A rebase that stopped is
 * when a reader needs Undo most. A checkpoint exists exactly when the label is set.
 */
export function canUndo(model: RenderModel): boolean {
  return Boolean(model.undoLabel);
}
