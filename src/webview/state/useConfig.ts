/**
 * The Config drawer's choices, applied to the document.
 *
 * The sizes are custom properties on `:root`, so the rules that use them stay in the
 * stylesheet, and no row needs an inline style that each render would have to rewrite.
 * `pillSide` and `wrapRows` are body classes for the same reason: what they change is pure
 * CSS.
 *
 * The page's Content Security Policy allows a script to set them. The policy blocks style
 * *attributes* in served markup, not the style property set from a script.
 *
 * A layout effect applies them, not an ordinary effect, so the properties are in place
 * before the browser paints. An ordinary effect draws the tree at the default size and then
 * resizes it, which flashes on every reload for anyone who changed a size.
 */
import { useCallback, useLayoutEffect, useState } from "react";
import { rowHeightFor } from "../graph/rails.mjs";
import {
  badgeFontFor,
  CONFIG_DEFAULTS,
  pillMaxWidth,
  type Config,
} from "../model/config.mjs";
import { loadConfig, saveConfig } from "../storage";

export function useConfig() {
  const [config, setConfig] = useState<Config>(loadConfig);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--text-font", `${config.textFont}px`);
    root.style.setProperty("--pill-font", `${config.pillFont}px`);
    root.style.setProperty(
      "--badge-font",
      `${badgeFontFor(config.pillFont)}px`
    );
    root.style.setProperty(
      "--pill-max-width",
      pillMaxWidth(config.pillMaxChars)
    );
    // The row has to grow with the text, and the rail SVG is drawn to exactly this
    // height. Larger type in a 26px row left the dots above their own subjects and the
    // lines short of the next row. The stylesheet reads the variable and the graph reads
    // `rowHeightFor` directly, so both change together.
    root.style.setProperty(
      "--row-height",
      `${rowHeightFor(config.textFont)}px`
    );
    document.body.classList.toggle("pills-right", config.pillSide === "right");
    document.body.classList.toggle("wrap-rows", config.wrapRows);
  }, [config]);

  const update = useCallback((changes: Partial<Config>) => {
    setConfig(current => {
      const next = { ...current, ...changes };
      saveConfig(next);
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    saveConfig(CONFIG_DEFAULTS);
    setConfig({ ...CONFIG_DEFAULTS });
  }, []);

  return {
    config,
    update,
    reset,
    rowHeight: rowHeightFor(config.textFont),
  };
}
