/**
 * Rail coordinates for one row, as data and not as SVG elements.
 *
 * The geometry is separate from the drawing, so a test can assert it directly and needs no
 * rendered document. A test can check that a fork curve clears the text, and that the indent
 * covers every lane that a rail touches. The row component turns `Rails` into `<line>`,
 * `<path>`, and `<circle>`.
 *
 * Everything scales with the row height, which the Config drawer changes. The rails are an
 * absolutely positioned SVG of exactly that height. When a row grew for larger type while the
 * SVG stayed at 26px, the dots were drawn above their own subjects and the lines stopped short
 * of the next row.
 */
import type { Edge, GraphLayout } from "./layout.mjs";

/** Horizontal distance between lane centres. */
export const LANE_WIDTH = 18;

/** What a row draws at its own lane, which sets the node's shape. */
export type RowKind = "commit" | "trunk-tip" | "base" | "ellipsis";

export type Line = { x: number; y1: number; y2: number };

/** A fork curve. It leaves the child lane along the top edge and descends in the parent's lane. */
export type Curve = { fromX: number; toX: number; turnY: number; endY: number };

export type Node = {
  cx: number;
  cy: number;
  radius: number;
  /** The class that the stylesheet paints the node with. */
  variant: "trunkdot" | "hollow" | "head" | "plain";
  /** Radius of the focus halo behind the dot, or null when this row is not HEAD. */
  haloRadius: number | null;
};

export type Rails = {
  width: number;
  height: number;
  lines: Line[];
  curves: Curve[];
  node: Node | null;
  /**
   * The lane that the row's content is indented past. It is the rightmost lane that a rail
   * occupies anywhere in this row, not only at the middle where the text is.
   */
  indentLane: number;
  /**
   * X centres of lanes whose line reaches the bottom edge. A wrapped row is taller than the
   * drawn SVG, so each of these lanes gets a filler strip that carries the line down to the
   * next row.
   */
  bottomLaneCentres: number[];
};

export function centerX(lane: number): number {
  return lane * LANE_WIDTH + LANE_WIDTH / 2;
}

/**
 * Row height for a text size. The ratio comes from the default, 26px for 13px text. The
 * floor keeps a dot from outgrowing its row at the smallest sizes.
 */
export function rowHeightFor(textFont: number): number {
  return Math.max(22, Math.round(textFont * 2));
}

/**
 * Where a fork curve turns from vertical to horizontal: a quarter of the row, so the
 * bend finishes inside the gutter rather than at text height.
 */
function forkTurnY(rowHeight: number): number {
  return rowHeight / 4;
}

/** Grows with the row but stays under half of it, or a dot would cover its whole lane. */
function dotRadius(rowHeight: number): number {
  return Math.min(7, Math.max(4.5, rowHeight * 0.21));
}

function nodeVariant(kind: RowKind, isHead: boolean): Node["variant"] {
  if (kind === "trunk-tip") {
    return "trunkdot";
  }
  if (kind === "base") {
    return "hollow";
  }
  return isHead ? "head" : "plain";
}

/**
 * The rails for row `rowIndex`.
 *
 * Each edge contributes to the rows it spans: the bottom half at the child row, full
 * verticals through the middle, and either a straight top half or a fork curve at the
 * parent row.
 *
 * The indent has to clear the rightmost lane that a rail occupies ANYWHERE in the row, not
 * only at the middle line where the text is. That was not always the rule. The fork curve
 * used to hold the child lane until mid-row and only then sweep left. Its excursion was a
 * bulge near y=0 that the text passed under, and counting it pushed merge rows a lane too far
 * right. The curve now runs horizontally along the row's top edge from the child lane to the
 * parent lane, which keeps it clear of the text vertically. But that run crosses every lane
 * between the two. A base that collected three stacks drew curves from lanes 1, 2, and 3
 * while it indented for lane 0, so all three curves crossed the subject beside it.
 */
export function railGeometry(
  layout: GraphLayout,
  rowIndex: number,
  kind: RowKind,
  isHead: boolean,
  rowHeight: number
): Rails {
  const { laneAtRow, maxLane, edges } = layout;
  // `layoutGraph` assigns a lane to every row, so the lookup misses only for a row outside
  // the graph. Lane 0 is the trunk column, which draws no indent.
  const ownLane = laneAtRow[rowIndex] ?? 0;
  const middleY = rowHeight / 2;
  const turnY = forkTurnY(rowHeight);
  const radius = dotRadius(rowHeight);

  const lines: Line[] = [];
  const curves: Curve[] = [];
  const lanesToBottom = new Set<number>();
  let rightmostLane = ownLane;

  const spans = (edge: Edge) =>
    rowIndex >= edge.childRow && rowIndex <= edge.parentRow;

  for (const edge of edges) {
    if (!spans(edge)) {
      continue;
    }
    // The rightmost lane this edge reaches in this row, at any height.
    let laneUsed: number;
    if (rowIndex === edge.childRow) {
      lines.push({ x: centerX(edge.childLane), y1: middleY, y2: rowHeight });
      lanesToBottom.add(edge.childLane);
      laneUsed = edge.childLane;
    } else if (rowIndex === edge.parentRow) {
      if (edge.childLane === edge.parentLane) {
        lines.push({ x: centerX(edge.parentLane), y1: 0, y2: middleY });
        laneUsed = edge.parentLane;
      } else {
        // Both control points are in the PARENT lane, so the curve leaves the child lane
        // along the row's top edge and reaches the parent lane before it descends. That
        // keeps the curve clear of the text vertically, because every control-point pair
        // that turns *within* the child lane crosses the text. But the horizontal run then
        // spans every lane from child to parent, and the indent covers them.
        curves.push({
          fromX: centerX(edge.childLane),
          toX: centerX(edge.parentLane),
          turnY,
          endY: middleY,
        });
        laneUsed = Math.max(edge.childLane, edge.parentLane);
      }
    } else {
      lines.push({ x: centerX(edge.childLane), y1: 0, y2: rowHeight });
      lanesToBottom.add(edge.childLane);
      laneUsed = edge.childLane;
    }
    rightmostLane = Math.max(rightmostLane, laneUsed);
  }

  const node: Node | null =
    kind === "ellipsis"
      ? null
      : {
          cx: centerX(ownLane),
          cy: middleY,
          // A hollow base dot has a stroke, and half of the stroke lies outside the radius.
          // So the dot is drawn slightly smaller, to look the same size as a filled one.
          radius: kind === "base" ? radius - 0.5 : radius,
          variant: nodeVariant(kind, isHead),
          haloRadius: isHead ? radius + 3 : null,
        };

  return {
    width: (maxLane + 1) * LANE_WIDTH,
    height: rowHeight,
    lines,
    curves,
    node,
    indentLane: rightmostLane,
    bottomLaneCentres: [...lanesToBottom].map(centerX),
  };
}
