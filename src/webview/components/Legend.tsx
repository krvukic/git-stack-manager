/**
 * The legend: every pill and badge that the tree can draw, and what each one means.
 *
 * The components that draw the tree build each sample from a real branch detail. So when a
 * badge's colour, glyph, or wording changes, the legend's sample changes with it. The
 * character cap clips nothing here either: `graph.css` scopes it to `.row`, and a legend that
 * abbreviated its own examples would explain less than it shows.
 */
import type { UIBranch } from "#ui/renderModel";
import { trunkBehindBadge } from "../model/badges.mjs";
import { legendGroups, type LegendRow } from "../model/legend.mjs";
import { Badge, BranchPills, Pill } from "./Pills";
import { TableSection } from "./TableSection";

/**
 * One row's sample, drawn by the component that draws it in the tree.
 *
 * Trunk's behind badge is built here and not in `legend.mts`, which the unit suite loads as
 * source. Node strips the types from `legend.mts` instead of compiling it, and a value import
 * of a sibling `.mts` module does not resolve that way. The legend carries the arguments, and
 * the badge itself comes from the same function that the trunk row calls.
 */
function LegendSample({
  row,
  onOpenUrl,
}: {
  row: LegendRow;
  onOpenUrl: (url: string) => void;
}) {
  if (row.pill) {
    return <Pill label={row.pill.label} variant={row.pill.variant} />;
  }
  if (row.trunkBehind) {
    const { branch, behind, trunkRef, isCheckedOut } = row.trunkBehind;
    const badge = trunkBehindBadge(branch, behind, trunkRef, isCheckedOut);
    return badge ? <Badge {...badge} /> : null;
  }
  return <BranchPills branch={row.branch as UIBranch} onOpenUrl={onOpenUrl} />;
}

/**
 * The samples carry real pull request badges, which are clickable in the tree. Here the
 * badges have no URL, so `onOpenUrl` is a no-op. It is left unconnected on purpose.
 */
export function Legend() {
  const noop = () => {};
  return (
    <div id="legend-body">
      {legendGroups().map(group => (
        <TableSection
          heading={group.heading}
          cellGap="[&_td]:pr-2"
          key={group.heading}
        >
          {group.rows.map(row => (
            <tr key={row.what}>
              <td className="whitespace-nowrap">
                <LegendSample row={row} onOpenUrl={noop} />
              </td>
              <td className="text-body">{row.what}</td>
              <td className="text-meta text-muted">{row.why}</td>
            </tr>
          ))}
        </TableSection>
      ))}
    </div>
  );
}
