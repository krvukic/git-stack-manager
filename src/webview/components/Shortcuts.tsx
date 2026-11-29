/**
 * The keyboard shortcuts. `model/shortcuts.mjs` carries the table, and `Shortcuts` draws it.
 */
import { SHORTCUTS } from "../model/shortcuts.mjs";
import { TableSection } from "./TableSection";

export function Shortcuts() {
  return (
    <div id="keys-body">
      {SHORTCUTS.map(group => (
        // The cells are wider than the legend's. A row of key caps needs more space between
        // the caps and the sentence than a single badge does.
        <TableSection
          heading={group.heading}
          cellGap="[&_td]:pr-3"
          key={group.heading}
        >
          {(group.rows ?? group.keys).map(shortcut => (
            <tr key={shortcut.what}>
              <td className="whitespace-nowrap">
                {/*
                  The key caps are joined by a space, because two caps with nothing between
                  them touch. `↑ k` reads as alternatives, and `↑k` reads as a chord.
                */}
                {shortcut.keys.map((key, index) => (
                  <span key={key}>
                    {index > 0 ? " " : null}
                    <kbd className="inline-block min-w-5 rounded-sm border border-b-2 border-edge bg-input px-1.5 py-px text-center font-[monospace] text-meta/key text-fg">
                      {key}
                    </kbd>
                  </span>
                ))}
              </td>
              <td className="text-body">{shortcut.what}</td>
            </tr>
          ))}
        </TableSection>
      ))}
      {/*
        Typing into the message editor must never trigger a shortcut. That is the one rule that
        is easier to state than to see in the table. The note has a maximum width because it is
        a paragraph, and a line as wide as the drawer is hard to follow back to its start.
      */}
      <div className="max-w-160 text-meta text-muted">
        Keys are ignored while a text field has focus, so the message editor and
        the commit form work normally. Navigation skips the trunk tip, bases,
        and hidden-commit rows, since only commits have actions.
      </div>
    </div>
  );
}
