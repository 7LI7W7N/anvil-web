import { Crosshair, GripVertical, Pencil, Plus, Trash2 } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import SpringCheck from "../components/reactbits/SpringCheck/SpringCheck";
import type { Todo } from "../lib/protocol";
import { usePalette } from "../shell/colors";
import { refreshTodos, setFocusTarget, todoActions, useFocusTarget, useTodos } from "./todoStore";

const MAX_TEXT = 500;
const EDGE_PX = 32;

/** Focus a control inside a row once React has put the (possibly moved) row back in the DOM. */
function focusRow(list: HTMLElement | null, id: string, control: string) {
  requestAnimationFrame(() => list?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] [data-fk="${control}"]`)?.focus());
}

function EditField({ initial, onDone }: { initial: string; onDone: (text: string | null) => void }) {
  const [v, setV] = useState(initial);
  // Enter unmounts the input, which can fire blur too: finish once.
  const finished = useRef(false);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    onDone(save ? v.trim() : null);
  };
  return (
    <input
      autoFocus
      aria-label="Edit to-do"
      value={v}
      maxLength={MAX_TEXT}
      onChange={(e) => setV(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(true);
        else if (e.key === "Escape") finish(false);
      }}
      className="field cursor-target min-w-[7rem] flex-1 border border-line bg-bg px-2 text-[16px] sm:text-sm pointer-coarse:h-11"
    />
  );
}

/** To-do half of the Focus pane: the server-saved list (same on desktop and phone). */
export function FocusTodos() {
  const { todos, loaded, failed } = useTodos();
  const targetId = useFocusTarget();
  const pal = usePalette();
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const list = useRef<HTMLUListElement>(null);

  const doneCount = todos.filter((t) => t.done).length;
  const openCount = todos.length - doneCount;

  const add = () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    void todoActions.add(t);
  };

  const move = (id: string, by: -1 | 1, control: string) => {
    const ids = todos.map((t) => t.id);
    const from = ids.indexOf(id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= ids.length) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    void todoActions.reorder(ids);
    setNote(`Moved to position ${to + 1} of ${ids.length}`);
    focusRow(list.current, id, control);
  };

  const onRowKey = (e: KeyboardEvent<HTMLLIElement>, id: string) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.target instanceof HTMLInputElement) return;
    e.preventDefault();
    move(id, e.key === "ArrowUp" ? -1 : 1, e.target instanceof HTMLElement ? (e.target.dataset.fk ?? "grip") : "grip");
  };

  /** Pointer drag from the grip: the row follows the pointer, the others slide aside; the new order is saved on release. */
  const startDrag = (e: PointerEvent<HTMLButtonElement>, index: number) => {
    const ul = list.current;
    if (!ul || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    const rows = [...ul.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
    const row = rows[index];
    if (!row) return;
    const tops = rows.map((r) => r.offsetTop);
    const heights = rows.map((r) => r.offsetHeight);
    const mine = heights[index] ?? 0;
    const startY = e.clientY - ul.getBoundingClientRect().top + ul.scrollTop;
    let clientY = e.clientY;
    let to = index;
    let raf = 0;
    row.style.transition = "none";
    row.dataset.dragging = "";

    const update = () => {
      const dy = clientY - ul.getBoundingClientRect().top + ul.scrollTop - startY;
      row.style.transform = `translateY(${dy}px)`;
      const center = (tops[index] ?? 0) + mine / 2 + dy;
      to = rows.filter((_, i) => i !== index && (tops[i] ?? 0) + (heights[i] ?? 0) / 2 < center).length;
      rows.forEach((r, i) => {
        if (i === index) return;
        const shift = index < to && i > index && i <= to ? -mine : index > to && i >= to && i < index ? mine : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : "";
      });
    };
    // Scrolls the list while the pointer rests near its top or bottom edge.
    const autoScroll = () => {
      const r = ul.getBoundingClientRect();
      const v = clientY < r.top + EDGE_PX ? -Math.ceil((r.top + EDGE_PX - clientY) / 4) : clientY > r.bottom - EDGE_PX ? Math.ceil((clientY - (r.bottom - EDGE_PX)) / 4) : 0;
      if (v) {
        ul.scrollTop += v;
        update();
      }
      raf = requestAnimationFrame(autoScroll);
    };
    const onMove = (ev: globalThis.PointerEvent) => {
      clientY = ev.clientY;
      update();
    };
    const end = (save: boolean) => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      // Snap back with no slide: the reorder moves the rows in the DOM, so an animated reset would start from the wrong spot.
      for (const r of rows) {
        r.style.transition = "none";
        r.style.transform = "";
      }
      requestAnimationFrame(() => rows.forEach((r) => (r.style.transition = "")));
      delete row.dataset.dragging;
      if (!save || to === index) return;
      const ids = rows.map((r) => r.dataset.id ?? "");
      ids.splice(to, 0, ...ids.splice(index, 1));
      void todoActions.reorder(ids);
      setNote(`Moved to position ${to + 1} of ${ids.length}`);
    };
    const onUp = () => end(true);
    const onCancel = () => end(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    raf = requestAnimationFrame(autoScroll);
  };

  const finishEdit = (t: Todo, value: string | null) => {
    setEditing(null);
    if (value && value !== t.text) void todoActions.rename(t.id, value);
    focusRow(list.current, t.id, "text");
  };

  return (
    <div className="flex min-w-0 flex-col gap-3 p-4 sm:p-5">
      <div className="flex min-h-8 items-center justify-between gap-3 pointer-coarse:min-h-11">
        <div className="eyebrow">To-do</div>
        <div className="flex items-center gap-2">
          <span className="t-meta font-mono">{openCount} open</span>
          {doneCount > 0 ? (
            <button type="button" onClick={() => void todoActions.clearDone()} className="ghost cursor-target h-8 px-2.5 pointer-coarse:h-11 pointer-coarse:px-3">
              Clear done ({doneCount})
            </button>
          ) : null}
        </div>
      </div>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          aria-label="New to-do"
          value={text}
          maxLength={MAX_TEXT}
          onChange={(e) => setText(e.target.value)}
          placeholder="Add a task"
          enterKeyHint="done"
          className="field cursor-target min-w-0 flex-1 border border-line bg-bg px-2.5 text-[16px] sm:text-sm pointer-coarse:h-11"
        />
        <button type="submit" aria-label="Add to-do" disabled={!text.trim()} className="cta cursor-target grid size-[34px] shrink-0 place-items-center pointer-coarse:size-11">
          <Plus size={16} aria-hidden />
        </button>
      </form>

      {!loaded ? (
        failed ? (
          <div className="flex items-center justify-between gap-3">
            <p className="t-meta m-0">Could not load the list.</p>
            <button type="button" onClick={() => void refreshTodos()} className="ghost cursor-target h-8 px-2.5 pointer-coarse:h-11 pointer-coarse:px-3">
              Retry
            </button>
          </div>
        ) : (
          <p className="t-meta m-0">Loading…</p>
        )
      ) : todos.length === 0 ? (
        <p className="t-meta m-0">Nothing to do. Add a task above.</p>
      ) : (
        <ul ref={list} className="relative m-0 max-h-[22rem] list-none overflow-x-hidden overflow-y-auto p-0">
          {todos.map((t, i) => {
            const focused = t.id === targetId && !t.done;
            return (
              <li
                key={t.id}
                data-id={t.id}
                onKeyDown={(e) => onRowKey(e, t.id)}
                className="group relative flex flex-wrap items-center gap-x-1 border-t border-line py-0.5 first:border-t-0 data-[dragging]:z-10 data-[dragging]:bg-raised motion-safe:transition-transform motion-safe:duration-150"
              >
                <button
                  type="button"
                  data-fk="grip"
                  aria-label={`Reorder ${t.text}: drag, or Alt with arrow keys`}
                  onPointerDown={(e) => startDrag(e, i)}
                  className="cursor-target grid h-8 w-5 shrink-0 cursor-grab touch-none place-items-center text-faint hover:text-heading active:cursor-grabbing pointer-coarse:h-11 pointer-coarse:w-11"
                >
                  <GripVertical size={14} aria-hidden />
                </button>
                <SpringCheck
                  data-fk="check"
                  label={null}
                  ariaLabel={t.text}
                  checked={t.done}
                  onChange={(done) => void todoActions.setDone(t.id, done)}
                  color="var(--color-muted)"
                  fillColor="var(--color-accent)"
                  checkColor={pal.checkInk}
                  boxSize={18}
                  boxRadius={0}
                  fontSize={14}
                  strike="none"
                  className="cursor-target size-8 shrink-0 justify-center gap-0! min-h-0! pointer-coarse:size-11"
                />
                {editing === t.id ? (
                  <EditField initial={t.text} onDone={(v) => finishEdit(t, v)} />
                ) : (
                  <button
                    type="button"
                    data-fk="text"
                    title="Double-click or press Enter to edit"
                    onClick={(e) => e.detail === 0 && setEditing(t.id)}
                    onDoubleClick={() => setEditing(t.id)}
                    className={`t-row min-w-[7rem] flex-1 touch-manipulation py-1.5 text-left pointer-coarse:min-h-11 [overflow-wrap:anywhere] ${t.done ? "text-faint line-through" : ""}`}
                  >
                    {t.text}
                  </button>
                )}
                <div className="ml-auto flex shrink-0">
                  {t.done ? null : (
                    <button
                      type="button"
                      data-fk="target"
                      aria-pressed={focused}
                      aria-label={focused ? "Stop focusing on this" : "Focus on this"}
                      title={focused ? "Focusing on this" : "Focus on this"}
                      onClick={() => setFocusTarget(focused ? null : t.id)}
                      className={`cursor-target grid size-8 place-items-center hover:text-heading pointer-coarse:size-11 ${focused ? "text-accent-soft" : "text-faint pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100"}`}
                    >
                      <Crosshair size={15} aria-hidden />
                    </button>
                  )}
                  <button
                    type="button"
                    data-fk="edit"
                    aria-label="Edit"
                    title="Edit"
                    onClick={() => setEditing(t.id)}
                    className="cursor-target grid size-8 place-items-center text-faint hover:text-heading pointer-coarse:size-11 pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100"
                  >
                    <Pencil size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    data-fk="delete"
                    aria-label="Delete"
                    title="Delete"
                    onClick={() => void todoActions.remove(t.id)}
                    className="cursor-target grid size-8 place-items-center text-faint hover:text-err pointer-coarse:size-11 pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100"
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {failed && loaded ? <p className="t-meta m-0">Offline: showing the last list received.</p> : null}
      <div role="status" className="sr-only">
        {note}
      </div>
    </div>
  );
}
