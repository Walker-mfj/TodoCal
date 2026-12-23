"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { Button } from "@digitalhome/ui/Button";
import { Alert } from "@digitalhome/ui/Alert";
import { handleBackgroundTask } from "@digitalhome/utils/handleBackgroundTask";
import { localDate, reportFor, type Ledger } from "./finance";

async function notify(integrated: boolean) {
  const title = "Expense";
  const options = {
    body: "Bạn đã chạm hạn mức chi tiêu tháng này.",
    tag: "digitalhome-expense-limit",
  };
  const sw =
    integrated &&
    navigator.serviceWorker &&
    (await navigator.serviceWorker.getRegistration("/"));
  if (sw)
    return sw.showNotification(title, {
      ...options,
      data: { url: "/expense" },
    });
  const alert = new Notification(title, options);
  alert.onclick = () => {
    window.focus();
    alert.close();
  };
}

// Only the open, signed-in tab has permission to evaluate this ledger.
// No amounts, categories or user identifiers leave the page.
export function BudgetNotices({
  ledger,
  integrated,
}: {
  ledger: Ledger;
  integrated: boolean;
}) {
  const [enabled, setEnabled] = useState(false);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const last = useRef(new Set<string>());
  const month = localDate().slice(0, 7);
  const budgets = useMemo(
    () => reportFor(ledger, month).budgets,
    [ledger, month],
  );
  const reached = useMemo(
    () =>
      budgets
        .filter((b) => b.spent >= BigInt(b.amount))
        .map((b) => month + "/" + b.categoryId),
    [budgets, month],
  );
  useEffect(() => {
    const crossed = reached.some((id) => !last.current.has(id));
    last.current = new Set(reached);
    if (enabled && crossed) {
      handleBackgroundTask(
        notify(integrated).catch(() => {
          setEnabled(false);
          setFailed(true);
        }),
      );
    }
  }, [enabled, integrated, reached]);
  if (!budgets.length) return null;
  const toggle = async () => {
    setFailed(false);
    if (enabled) {
      setEnabled(false);
      return;
    }
    setAsking(true);
    try {
      if (
        typeof Notification === "undefined" ||
        (await Notification.requestPermission()) !== "granted"
      )
        setFailed(true);
      else setEnabled(true);
    } catch {
      setFailed(true);
    } finally {
      setAsking(false);
    }
  };
  return (
    <Alert as="div" tone={reached.length ? "warning" : "info"} role="status">
      {reached.length
        ? `Đã chạm hạn mức tháng này ở ${reached.length} danh mục.`
        : "Chi tiêu tháng này vẫn trong hạn mức."}{" "}
      <Button
        variant="text"
        loading={asking}
        icon={enabled ? <BellOff size={16} /> : <Bell size={16} />}
        onClick={toggle}
      >
        {enabled
          ? "Tắt thông báo ngân sách"
          : "Báo khi chạm hạn mức trong phiên này"}
      </Button>
      {failed && (
        <p>
          Không thể gửi thông báo trên thiết bị. Bạn vẫn xem được cảnh báo trong
          ứng dụng.
        </p>
      )}
    </Alert>
  );
}
