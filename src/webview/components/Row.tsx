/**
 * One row of the tree: its rail gutter, then content indented past the rails.
 *
 * The four row kinds share the gutter and differ only in what they put beside it, so each
 * is a small component of its own over a common `RowShell`.
 *
 * The pills are in a group of their own, so the Config setting can move the whole set to the
 * far side without reordering anything else. The group is emitted first either way, and
 * `order` in the stylesheet moves it. Swapping the elements here would create a second
 * ordering that has to match the first.
 */
import type { LineCount } from "#git/lineCounts";
import type { Row as ModelRow, UICommit } from "#ui/renderModel";
import { memo } from "react";
import { classes } from "../classes";
import type { GraphLayout } from "../graph/layout.mjs";
import { railGeometry, type RowKind } from "../graph/rails.mjs";
import { trunkBehindBadge } from "../model/badges.mjs";
import { gotoDescription, gotoTarget } from "../model/commits.mjs";
import { Button } from "./Button";
import { Badge, BranchPills, Pill, YouAreHere } from "./Pills";
import { RailFillers, RailGutter } from "./Rails";

/**
 * An abbreviated commit hash.
 *
 * Its size follows the body text and is not a fixed 11px. A reader who scales the text up is
 * scaling what they read, and the sha is part of that.
 */
function Sha({ value }: { value: string }) {
  return (
    <span className="sha flex-none font-[monospace] text-sha leading-none text-muted">
      {value}
    </span>
  );
}

/**
 * When the commit was made, beside its hash, while the Config setting is on.
 *
 * The text arrives formatted and is not formatted here, because `CommitRow` is memoised and
 * the age depends on the clock as well as on the commit. A `now` prop would change on every
 * render, and every row would draw its rails again. `Tree` holds the one clock read and passes
 * a string, which stays the same for the years-old commits that make up most of a tree.
 */
function CommitDate({ label }: { label: string }) {
  return (
    <span className="commitdate flex-none font-[monospace] text-sha leading-none text-muted">
      {label}
    </span>
  );
}

/**
 * How many lines the commit added and removed, beside its hash, while the Config setting is
 * on. The counts use the hash's own typeface, and the colours that a diff gives the two kinds
 * of line.
 */
function LineCounts({ count }: { count: LineCount }) {
  return (
    <span
      className="linecounts flex-none font-[monospace] text-sha leading-none whitespace-nowrap"
      title={`${count.added} ${count.added === 1 ? "line" : "lines"} added, ${count.removed} removed`}
    >
      <span className="text-add">{`+${count.added}`}</span>{" "}
      <span className="text-del">{`−${count.removed}`}</span>
    </span>
  );
}

type RowShellProps = {
  layout: GraphLayout;
  rowIndex: number;
  kind: RowKind;
  isHead: boolean;
  rowHeight: number;
  className: string;
  sha?: string;
  onClick?: () => void;
  onContextMenu?: (event: React.MouseEvent) => void;
  /**
   * The row's action, rendered beside the content and not inside it. `graph.css` explains
   * what the clipped content does to a control placed inside it.
   */
  trailing?: React.ReactNode;
  children: React.ReactNode;
};

function RowShell({
  layout,
  rowIndex,
  kind,
  isHead,
  rowHeight,
  className,
  sha,
  onClick,
  onContextMenu,
  trailing,
  children,
}: RowShellProps) {
  const rails = railGeometry(layout, rowIndex, kind, isHead, rowHeight);
  return (
    <div
      className={classes("group/row", className)}
      data-sha={sha}
      onClick={onClick}
      onContextMenu={onContextMenu}
    >
      <RailGutter rails={rails} />
      <RailFillers centres={rails.bottomLaneCentres} />
      <div
        className="content"
        style={{ "--lane": rails.indentLane } as React.CSSProperties}
      >
        {children}
      </div>
      {trailing ? <div className="trailing">{trailing}</div> : null}
    </div>
  );
}

/** Shown on hover, so it does not distract from the subject until the reader wants it. */
function GotoButton({
  onGoto,
  description,
  disabled = false,
}: {
  onGoto: () => void;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <Button
      size="small"
      disabled={disabled}
      // `invisible` rather than `hidden`, so the row's width does not change when it appears.
      className="goto-btn invisible flex-none group-hover/row:visible"
      title={description}
      onClick={event => {
        event.stopPropagation();
        onGoto();
      }}
    >
      Goto
    </Button>
  );
}

type CommitRowProps = {
  commit: UICommit;
  layout: GraphLayout;
  rowIndex: number;
  rowHeight: number;
  isSelected: boolean;
  /** The Config drawer's *Other authors' commits*: dim a commit somebody else wrote. */
  dimForeign: boolean;
  /** When the commit was made, or empty while the Config setting hides it. */
  dateLabel: string;
  /** The commit's line counts, or null while the setting hides them or the read is pending. */
  lineCount: LineCount | null;
  onSelect: (commit: UICommit) => void;
  onContextMenu: (event: React.MouseEvent, commit: UICommit) => void;
  onGoto: (commit: UICommit) => void;
  onOpenUrl: (url: string) => void;
};

/**
 * Memoised on the commit and its row position. The three row components below are memoised
 * too, each on its row.
 *
 * The rails are the expensive part of a row, and most renders of the tree change few rows:
 * moving the selection changes two. React skips a row only when each prop is identical to the
 * one before. `reuseRows` keeps the commit objects identical, and `Tree` states the rule for
 * the callbacks.
 */
export const CommitRow = memo(function CommitRow({
  commit,
  layout,
  rowIndex,
  rowHeight,
  isSelected,
  dimForeign,
  dateLabel,
  lineCount,
  onSelect,
  onContextMenu,
  onGoto,
  onOpenUrl,
}: CommitRowProps) {
  // `foreign` dims the subject. It applies only while the setting is on, so a shared branch
  // does not look broken by default.
  const foreign = dimForeign && !commit.isMine;
  // Where Goto would go. The button describes that target, and is disabled when another
  // worktree holds the branch. The trunk row below follows the same contract.
  const goto = gotoTarget(commit);
  return (
    <RowShell
      layout={layout}
      rowIndex={rowIndex}
      kind="commit"
      isHead={commit.isHead}
      rowHeight={rowHeight}
      className={classes("row clickable", isSelected && "selected")}
      sha={commit.sha}
      onClick={() => onSelect(commit)}
      onContextMenu={event => onContextMenu(event, commit)}
      trailing={
        commit.isHead ? null : (
          <GotoButton
            onGoto={() => onGoto(commit)}
            disabled={Boolean(goto.heldBy)}
            description={gotoDescription(commit)}
          />
        )
      }
    >
      <span className="pillgroup">
        {(commit.branchDetails ?? []).map(branch => (
          <BranchPills
            key={branch.name}
            branch={branch}
            onOpenUrl={onOpenUrl}
          />
        ))}
      </span>
      <span
        className={foreign ? "subject foreign" : "subject"}
        title={
          foreign ? `${commit.subject} — ${commit.authorName}` : commit.subject
        }
      >
        {commit.subject}
      </span>
      <Sha value={commit.shortSha} />
      {lineCount ? <LineCounts count={lineCount} /> : null}
      {dateLabel ? <CommitDate label={dateLabel} /> : null}
      {commit.isHead ? <YouAreHere /> : null}
    </RowShell>
  );
});

/**
 * The trunk tip.
 *
 * Its Goto reaches this row's commit through `trunkBranch`, the local branch that reaches
 * trunk, because `git switch origin/main` detaches HEAD and does not put you on main. Goto
 * fast-forwards a branch that is behind the ref, so the destination is the row that was
 * clicked and not the commit where the branch was last left. `Repository.gotoTrunk` owns that
 * part. In a checkout where no local branch reaches trunk, the row offers no Goto at all.
 *
 * When another worktree has that branch checked out, git refuses the switch. The button
 * stays visible but disabled, and names the directory that holds the branch. A missing button
 * looks like a bug in the row, but the path shows where to look.
 *
 * The badge shows how far that local branch is behind this row. The branch has a pill of its
 * own. The pill is on this row while the branch is level, and on a `BaseRow` further down once
 * a fetch leaves the branch behind. But only this row's Goto can bring the branch level, so the
 * count is beside that Goto. Goto is absent once HEAD is already on the branch, where the
 * switch would change nothing. The badge's own wording then points to Pull, which is the only
 * way left to move the branch.
 */
export const TrunkTipRow = memo(function TrunkTipRow({
  row,
  headBranch,
  layout,
  rowIndex,
  rowHeight,
  onGotoTrunk,
}: {
  row: Extract<ModelRow, { type: "trunk-tip" }>;
  /** The branch that HEAD is on, or null while HEAD is detached. */
  headBranch: string | null;
  layout: GraphLayout;
  rowIndex: number;
  rowHeight: number;
  onGotoTrunk: () => void;
}) {
  const heldBy = row.trunkBranchWorktree;
  const isCheckedOut =
    Boolean(row.trunkBranch) && headBranch === row.trunkBranch;
  const canGoto = Boolean(row.trunkBranch) && !row.isHead && !isCheckedOut;
  const behind = trunkBehindBadge(
    row.trunkBranch,
    row.trunkBranchBehind,
    row.trunkRef,
    isCheckedOut
  );
  return (
    <RowShell
      layout={layout}
      rowIndex={rowIndex}
      kind="trunk-tip"
      isHead={row.isHead}
      rowHeight={rowHeight}
      className={classes("row", canGoto && !heldBy && "clickable")}
      trailing={
        canGoto ? (
          <GotoButton
            onGoto={onGotoTrunk}
            disabled={Boolean(heldBy)}
            description={
              heldBy
                ? `${row.trunkBranch} is checked out in ${heldBy}`
                : row.trunkBranchBehind
                  ? `Check out ${row.trunkBranch} and fast-forward it to ${row.trunkRef}`
                  : `Check out ${row.trunkBranch}`
            }
          />
        ) : null
      }
    >
      <span className="pillgroup">
        <Pill label={row.trunkRef} variant="trunk" />
        {row.trunkBranchAtTip && row.trunkBranch ? (
          <Pill label={row.trunkBranch} />
        ) : null}
        {behind ? <Badge {...behind} /> : null}
      </span>
      <span className="subject text-muted" title={row.subject}>
        {row.subject}
      </span>
      <Sha value={row.shortSha} />
      {row.isHead ? <YouAreHere /> : null}
    </RowShell>
  );
});

/**
 * A commit on trunk below the tip: where a stack forked, where the local trunk branch was
 * left when trunk advanced, where HEAD is, or any mix of the three.
 *
 * Only two branches get a pill here: the trunk branch, and the branch that HEAD is on. Any
 * other branch with commits has a row of its own. The trunk branch's Goto is a plain checkout
 * and not the trunk row's fast-forward, because this row names the commit that the branch is
 * on.
 */
export const BaseRow = memo(function BaseRow({
  row,
  headBranch,
  layout,
  rowIndex,
  rowHeight,
  onGotoBranch,
}: {
  row: Extract<ModelRow, { type: "base" }>;
  /** The branch that HEAD is on, or null while HEAD is detached. */
  headBranch: string | null;
  layout: GraphLayout;
  rowIndex: number;
  rowHeight: number;
  onGotoBranch: (branch: string) => void;
}) {
  const branch = row.trunkBranch;
  const heldBy = row.trunkBranchWorktree;
  const canGoto = Boolean(branch) && !row.isHead && headBranch !== branch;
  return (
    <RowShell
      layout={layout}
      rowIndex={rowIndex}
      kind="base"
      isHead={row.isHead}
      rowHeight={rowHeight}
      className={classes("row", canGoto && !heldBy && "clickable")}
      trailing={
        canGoto && branch ? (
          <GotoButton
            onGoto={() => onGotoBranch(branch)}
            disabled={Boolean(heldBy)}
            description={
              heldBy
                ? `${branch} is checked out in ${heldBy}`
                : `Check out ${branch}`
            }
          />
        ) : null
      }
    >
      {branch || row.headBranch ? (
        <span className="pillgroup">
          {branch ? <Pill label={branch} /> : null}
          {row.headBranch ? <Pill label={row.headBranch} /> : null}
        </span>
      ) : null}
      <span className="subject text-muted" title={row.subject}>
        {row.subject}
      </span>
      <Sha value={row.shortSha} />
      {row.isForkPoint ? (
        <span className="basehint text-muted">(base — where you branched)</span>
      ) : null}
      {row.isHead ? <YouAreHere /> : null}
    </RowShell>
  );
});

/** Commits on trunk that are not drawn, or the point where a stack leaves trunk. */
export const EllipsisRow = memo(function EllipsisRow({
  row,
  layout,
  rowIndex,
  rowHeight,
}: {
  row: Extract<ModelRow, { type: "ellipsis" }>;
  layout: GraphLayout;
  rowIndex: number;
  rowHeight: number;
}) {
  return (
    <RowShell
      layout={layout}
      rowIndex={rowIndex}
      kind="ellipsis"
      isHead={false}
      rowHeight={rowHeight}
      className="row ellipsis-row"
    >
      <span className="ellipsis-label">
        {row.count === -1
          ? "not on trunk"
          : `${row.count} commit${row.count > 1 ? "s" : ""} hidden`}
      </span>
    </RowShell>
  );
});
