import { FocusTimer } from "./Pomodoro";
import { FocusTodos } from "./TodoWidget";

/** Home card: timer on the left, to-do list on the right (stacked on phones). */
export function FocusPane() {
  return (
    <section aria-label="Focus" className="glass grid min-w-0 min-[968px]:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <FocusTimer />
      <div className="min-w-0 border-t border-line min-[968px]:border-t-0 min-[968px]:border-l">
        <FocusTodos />
      </div>
    </section>
  );
}
