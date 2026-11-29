/**
 * What the Config drawer sets: where the pills are, how large the text is, and whether
 * merged branches are deleted.
 *
 * `storage.ts` keeps the choice across page loads. The tree is rebuilt on every refresh, so
 * a choice kept for the session only would return to the default within seconds. Sizes are
 * numbers of pixels and not names, because the useful range differs per display, and a
 * three-step scale would always be wrong for someone.
 */

export type PillSide = "left" | "right";
/** What clicking a filename does: open it as it is now, or open its diff. */
export type FileClick = "file" | "diff";

export type Config = {
  pillSide: PillSide;
  textFont: number;
  pillFont: number;
  /**
   * The characters that a branch pill or badge may show before it is clipped.
   * `PILL_MAX_CHARS_RANGE.max` means no limit at all.
   *
   * The cap is a count and not a width, because the limit that a reader wants is "about this
   * many letters", whatever the pill slider is set to. `pillMaxWidth` turns the count into
   * the CSS value.
   */
  pillMaxChars: number;
  wrapRows: boolean;
  fileClick: FileClick;
  /** Print when each commit was made, beside its hash. `commitDate.mts` owns the wording. */
  showDate: boolean;
  /** Print how many lines each commit added and removed, beside its hash. */
  showLineCounts: boolean;
  /** Dim a commit whose author email differs from `git config user.email`. */
  dimOtherAuthors: boolean;
  /** Open a new pull request as a draft, on a branch with no stored choice of its own. */
  draftByDefault: boolean;
  /** Delete a local branch once its pull request merges at the branch's tip. */
  deleteMergedBranches: boolean;
};

/** Named for the drawer's old title, since renaming the key would reset every stored choice. */
export const CONFIG_KEY = "gsm.design";

export const CONFIG_DEFAULTS: Config = {
  pillSide: "left",
  textFont: 13,
  pillFont: 11,
  pillMaxChars: 24,
  wrapRows: false,
  fileClick: "file",
  showDate: false,
  showLineCounts: false,
  dimOtherAuthors: false,
  draftByDefault: false,
  deleteMergedBranches: false,
};

export const TEXT_FONT_RANGE = { min: 10, max: 20 } as const;
export const PILL_FONT_RANGE = { min: 8, max: 18 } as const;
/**
 * The cap's range. Twelve characters is about two words, the least that distinguishes one
 * branch from another. The ceiling is the off position and not a wide cap.
 */
export const PILL_MAX_CHARS_RANGE = { min: 12, max: 48 } as const;

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, Math.round(value)));
}

/**
 * Adopt a stored config field by field, clamping the numbers.
 *
 * A value from a future version, or a hand-edited one, must never make the tree unusable,
 * so `parseConfig` trusts no stored value. An unrecognised string leaves the default in
 * place, and `clamp` moves a size outside the slider's range back into it.
 */
export function parseConfig(stored: unknown): Config {
  const config = { ...CONFIG_DEFAULTS };
  if (typeof stored !== "object" || stored === null) {
    return config;
  }
  const fields = stored as Record<string, unknown>;
  if (fields.pillSide === "left" || fields.pillSide === "right") {
    config.pillSide = fields.pillSide;
  }
  if (typeof fields.wrapRows === "boolean") {
    config.wrapRows = fields.wrapRows;
  }
  if (typeof fields.showDate === "boolean") {
    config.showDate = fields.showDate;
  }
  if (typeof fields.showLineCounts === "boolean") {
    config.showLineCounts = fields.showLineCounts;
  }
  if (typeof fields.dimOtherAuthors === "boolean") {
    config.dimOtherAuthors = fields.dimOtherAuthors;
  }
  if (typeof fields.draftByDefault === "boolean") {
    config.draftByDefault = fields.draftByDefault;
  }
  if (typeof fields.deleteMergedBranches === "boolean") {
    config.deleteMergedBranches = fields.deleteMergedBranches;
  }
  if (fields.fileClick === "file" || fields.fileClick === "diff") {
    config.fileClick = fields.fileClick;
  }
  if (Number.isFinite(fields.textFont)) {
    config.textFont = clamp(
      fields.textFont as number,
      TEXT_FONT_RANGE.min,
      TEXT_FONT_RANGE.max
    );
  }
  if (Number.isFinite(fields.pillFont)) {
    config.pillFont = clamp(
      fields.pillFont as number,
      PILL_FONT_RANGE.min,
      PILL_FONT_RANGE.max
    );
  }
  if (Number.isFinite(fields.pillMaxChars)) {
    config.pillMaxChars = clamp(
      fields.pillMaxChars as number,
      PILL_MAX_CHARS_RANGE.min,
      PILL_MAX_CHARS_RANGE.max
    );
  }
  return config;
}

/** A badge's font is one pixel smaller than the pill's, the ratio that the fixed sizes had. */
export function badgeFontFor(pillFont: number): number {
  return Math.max(7, pillFont - 1);
}

/**
 * The cap as a CSS `max-width`, in characters of whatever font the capsule is in.
 *
 * The unit is `ch` and not pixels, because a pill and a badge are set in different fonts at
 * different sizes. The browser resolves `ch` against the element that reads the property,
 * not the `:root` that the property is written to, so one value caps each element at its own
 * characters.
 */
export function pillMaxWidth(pillMaxChars: number): string {
  return pillMaxChars >= PILL_MAX_CHARS_RANGE.max
    ? "none"
    : `${pillMaxChars}ch`;
}
