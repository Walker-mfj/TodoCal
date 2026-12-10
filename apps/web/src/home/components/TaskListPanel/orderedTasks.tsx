"use client";
import { GripVertical } from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type PointerEvent,
} from "react";
import { TaskRow } from "../../../features/tasks";
import { Button } from "../../../shared/components/Button";
import type { Group, Task } from "../../../shared/api/domainTypes";
import styles from "./index.module.css";

import {
  combinedOrder,
  saveOrder,
  useTaskOrder,
} from "../../hooks/useTaskOrder";

export function OrderedTasks({
  calendar = false,
  owner,
  insertion,
  items,
  zone,
  groups,
  disabled,
  complete,
  hiddenView = false,
  setListVisibility,
  onOpen,
}: {
  calendar?: boolean;
  owner: string;
  insertion?: { before: string | null; row: ReactElement } | undefined;
  items: Task[];
  zone: string;
  groups: Group[];
  disabled: boolean;
  hiddenView?: boolean;
  setListVisibility?: (task: Task, hide: boolean) => Promise<void>;
  complete: (task: Task) => void | Promise<unknown>;
  onOpen: (task: Task) => void;
}) {
  const order = useTaskOrder(owner);
  const [drag, setDrag] = useState<{
    source: string;
    grabY: number;
    offset: number;
    height: number;
    target: string | null;
  } | null>(null);
  const settling = useRef<{ element: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const drop = settling.current;
    if (!drop) return;
    settling.current = null;
    if (
      !drop.element.isConnected ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const distance = drop.top - drop.element.getBoundingClientRect().top;
    const animation = drop.element.animate(
      [
        { transform: `translateY(${distance}px)` },
        { transform: "translateY(0)" },
      ],
      { duration: 160, easing: "ease-out" },
    );
    return () => animation.cancel();
  }, [order, drag]);
  const visible = new Map(
    items.map((task) => [
      calendar ? task.id : (task.seriesId ?? task.id),
      task,
    ]),
  );
  const combined = combinedOrder(order, items, calendar);
  const ids = combined.filter((id) => visible.has(id));

  function move(source: string, target: string | undefined) {
    if (
      !target ||
      source === target ||
      !visible.has(source) ||
      !visible.has(target)
    )
      return;
    const reordered = ids.slice();
    reordered.splice(ids.indexOf(source), 1);
    reordered.splice(ids.indexOf(target), 0, source);
    // Reorder only visible slots so filtered-out tasks keep their positions.
    const slots = reordered.values();
    const next = combined.map((id) =>
      visible.has(id) ? slots.next().value! : id,
    );
    saveOrder(owner, next);
  }

  function targetAt(event: PointerEvent<HTMLButtonElement>) {
    return (
      document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-task-order-id]")?.dataset[
        "taskOrderId"
      ] ?? null
    );
  }

  const sourceIndex = drag ? ids.indexOf(drag.source) : -1;
  const targetIndex = drag?.target ? ids.indexOf(drag.target) : sourceIndex;
  const rows: ReactElement[] = ids.map((id, index) => {
    const task = visible.get(id)!;
    let offset = 0;
    if (drag) {
      if (id === drag.source) offset = drag.offset;
      else if (sourceIndex < index && index <= targetIndex)
        offset = -drag.height;
      else if (targetIndex <= index && index < sourceIndex)
        offset = drag.height;
    }
    return (
      <div
        key={id}
        data-dragging={drag ? "true" : undefined}
        data-lifted={drag?.source === id ? "true" : undefined}
        style={{ "--row-offset": `${offset}px` } as CSSProperties}
        data-unschedule-target={(calendar && !disabled) || undefined}
        data-task-order-id={id}
        className={
          drag?.target === id && drag.source !== id
            ? styles["drop-target"]
            : undefined
        }
      >
        <div className={styles["moving-row"]}>
          <TaskRow
            task={task}
            zone={zone}
            groups={groups}
            disabled={disabled}
            hiddenView={hiddenView}
            setListVisibility={setListVisibility}
            draggable={calendar}
            summarizeSeries={!calendar}
            onComplete={complete}
            onOpen={() => onOpen(task)}
            reorderHandle={
              ids.length > 1 && (
                <Button
                  className={styles["reorder-handle"]}
                  aria-label={`Reorder ${task.title}`}
                  title="Drag to reorder, or use the up and down arrow keys"
                  onPointerDown={(e) => {
                    if (!e.isPrimary || e.button !== 0) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const bounds = e.currentTarget
                      .closest("[data-task-order-id]")!
                      .getBoundingClientRect();
                    setDrag({
                      source: id,
                      target: id,
                      grabY: e.clientY - bounds.top,
                      height: bounds.height,
                      offset: 0,
                    });
                  }}
                  onPointerMove={(e) => {
                    if (
                      !drag ||
                      !e.currentTarget.hasPointerCapture(e.pointerId)
                    )
                      return;
                    const target = targetAt(e);
                    const top = e.currentTarget
                      .closest("[data-task-order-id]")!
                      .getBoundingClientRect().top;
                    setDrag({
                      ...drag,
                      target,
                      offset: e.clientY - top - drag.grabY,
                    });
                  }}
                  onPointerUp={(e) => {
                    if (
                      drag &&
                      e.currentTarget.hasPointerCapture(e.pointerId)
                    ) {
                      const element = e.currentTarget.closest<HTMLElement>(
                        "[data-task-order-id]",
                      )!.firstElementChild as HTMLElement;
                      settling.current = {
                        element,
                        top: element.getBoundingClientRect().top,
                      };
                      move(id, targetAt(e) ?? undefined);
                    }
                    setDrag(null);
                  }}
                  onLostPointerCapture={() => setDrag(null)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setDrag(null);
                      return;
                    }
                    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                    e.preventDefault();
                    move(id, ids[index + (e.key === "ArrowUp" ? -1 : 1)]);
                  }}
                >
                  <GripVertical size={16} aria-hidden="true" />
                </Button>
              )
            }
          />
        </div>
      </div>
    );
  });
  if (insertion) {
    const index =
      insertion.before === null ? -1 : ids.indexOf(insertion.before);
    rows.splice(index < 0 ? rows.length : index, 0, insertion.row);
  }
  return rows;
}
