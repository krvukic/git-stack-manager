/**
 * The commit tree.
 *
 * `Tree` is memoised, so it draws only when one of its props is a new value or a new object.
 * Two rules keep the props the same from one render to the next:
 *
 * - `Tree` takes `rows` and not the model. Every read builds a new model, but `reuseRows`
 *   returns the same `rows` array when the read changed no row.
 * - The caller must pass the same callback functions on every render.
 *
 * So the tree draws nothing after a file save, or after a keystroke in the commit form.
 *
 * `layoutGraph` runs once per `rows` array, not once per row.
 */
import type { LineCount } from "#git/lineCounts";
import type { Row, UICommit } from "#ui/renderModel";
import { memo, useLayoutEffect, useMemo } from "react";
import { layoutGraph } from "../graph/layout.mjs";
import { LANE_WIDTH } from "../graph/rails.mjs";
import { commitDateLabel } from "../model/commitDate.mjs";
import { EmptyState } from "./Field";
import { BaseRow, CommitRow, EllipsisRow, TrunkTipRow } from "./Row";

export const Tree = memo(function Tree({
  rows,
  headBranch,
  emptyText,
  rowHeight,
  selectedSha,
  dimForeign,
  showDate,
  lineCounts,
  readAt,
  onSelect,
  onContextMenu,
  onGoto,
  onGotoTrunk,
  onGotoBranch,
  onOpenUrl,
}: {
  rows: Row[];
  /** The branch that HEAD is on, or null while HEAD is detached. */
  headBranch: string | null;
  /** The text shown in place of the tree while it has no rows. */
  emptyText: string;
  rowHeight: number;
  selectedSha: string | null;
  dimForeign: boolean;
  /** Print when each commit was made, beside its hash. */
  showDate: boolean;
  /** Each commit's line counts by sha, or null while the Config setting hides them. */
  lineCounts: ReadonlyMap<string, LineCount> | null;
  /**
   * When the model on screen was read, which every commit's age is measured against.
   * `useSmartlog` records it, and says why it is not read here.
   *
   * Zero while `showDate` is off. The time is new on every read, so passing it would draw the
   * tree again for dates that no row prints.
   */
  readAt: number;
  onSelect: (commit: UICommit) => void;
  onContextMenu: (event: React.MouseEvent, commit: UICommit) => void;
  onGoto: (commit: UICommit) => void;
  onGotoTrunk: () => void;
  onGotoBranch: (branch: string) => void;
  onOpenUrl: (url: string) => void;
}) {
  const layout = useMemo(() => layoutGraph(rows), [rows]);

  /**
   * Sets the shared text edge for `pills-right`, from the widest rail in this graph. Narrow
   * stacks then keep their text near the left, and are not indented for lanes that they do
   * not have. The arithmetic is the same as the indent of `.row .content`: lane * 18 + dot.
   *
   * The property is on `:root` because `.row .content` reads it by inheritance, and a wrapper
   * element here would have to join the tree's own layout to pass it down.
   */
  useLayoutEffect(() => {
    document.documentElement.style.setProperty(
      "--gutter",
      `${(layout.maxLane + 1) * LANE_WIDTH + 8}px`
    );
  }, [layout.maxLane]);

  if (!rows.length) {
    return <EmptyState>{emptyText}</EmptyState>;
  }

  return (
    <>
      {rows.map((row, rowIndex) => {
        if (row.type === "commit") {
          return (
            <CommitRow
              key={row.commit.sha}
              commit={row.commit}
              layout={layout}
              rowIndex={rowIndex}
              rowHeight={rowHeight}
              isSelected={row.commit.sha === selectedSha}
              dimForeign={dimForeign}
              dateLabel={
                showDate ? commitDateLabel(row.commit.date, readAt) : ""
              }
              lineCount={lineCounts?.get(row.commit.sha) ?? null}
              onSelect={onSelect}
              onContextMenu={onContextMenu}
              onGoto={onGoto}
              onOpenUrl={onOpenUrl}
            />
          );
        }
        if (row.type === "trunk-tip") {
          return (
            <TrunkTipRow
              key={`trunk-${row.sha}`}
              row={row}
              headBranch={headBranch}
              layout={layout}
              rowIndex={rowIndex}
              rowHeight={rowHeight}
              onGotoTrunk={onGotoTrunk}
            />
          );
        }
        if (row.type === "base") {
          return (
            <BaseRow
              key={`base-${row.sha}`}
              row={row}
              headBranch={headBranch}
              layout={layout}
              rowIndex={rowIndex}
              rowHeight={rowHeight}
              onGotoBranch={onGotoBranch}
            />
          );
        }
        return (
          <EllipsisRow
            key={`ellipsis-${rowIndex}`}
            row={row}
            layout={layout}
            rowIndex={rowIndex}
            rowHeight={rowHeight}
          />
        );
      })}
    </>
  );
});
