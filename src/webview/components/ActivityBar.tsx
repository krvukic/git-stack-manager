/**
 * A thin moving bar along the top bar's lower edge, for as long as anything runs.
 *
 * It is the whole indication for work too short to name, such as the read after a file save.
 * The stripe fades in after a delay, so a read of a few milliseconds draws nothing at all.
 */
import { classes } from "../classes";
import { useActivitySlot } from "../state/useActivity";

export function ActivityBar() {
  const { busy } = useActivitySlot();
  return (
    <div
      id="activity-bar"
      aria-hidden
      // No height in the layout: the bar draws over the top bar's own border.
      className="relative z-1 -mt-px h-px flex-none overflow-hidden"
    >
      <div
        className={classes(
          "h-full w-1/3 bg-accent",
          busy
            ? "animate-activity opacity-100 transition-opacity delay-200"
            : "opacity-0"
        )}
      />
    </div>
  );
}
