"use client";

import { useState, useSyncExternalStore, type SubmitEvent } from "react";
import { HardDrive, Plus, ReceiptText, Trash2, Wallet } from "lucide-react";
import { Alert } from "@digitalhome/ui/Alert";
import { Button, IconButton } from "@digitalhome/ui/Button";
import { ContentCard } from "@digitalhome/ui/ContentCard";
import { FormField } from "@digitalhome/ui/FormField";
import { Input } from "@digitalhome/ui/Input";
import { LoadingPage } from "@digitalhome/ui/LoadingPage";
import { Select } from "@digitalhome/ui/Select";
import {
  categories,
  expensesForMonth,
  parseAmount,
  parseLedger,
  storageKey,
  validDate,
  type Expense,
} from "./ledger";
import styles from "./ExpenseBook.module.css";

const money = new Intl.NumberFormat("vi-VN", {
  style: "currency",
  currency: "VND",
});
const options = categories.map((label) => ({ value: label, label }));

function read() {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return ""; // Treat blocked storage as unreadable, never as an empty ledger.
  }
}

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(storageKey, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(storageKey, refresh);
  };
}

export function ExpenseBook() {
  const raw = useSyncExternalStore(subscribe, read, () => undefined);
  if (raw === undefined) return <LoadingPage label="Đang mở sổ chi tiêu…" />;
  const entries = parseLedger(raw);
  if (!entries)
    return (
      <main className={styles["book"]}>
        <Alert tone="error" role="alert">
          Không thể đọc sổ chi tiêu. Hãy kiểm tra quyền lưu dữ liệu của trình
          duyệt. Dữ liệu cũ vẫn được giữ nguyên.
        </Alert>
      </main>
    );
  return <Ledger entries={entries} snapshot={raw} />;
}

function Ledger({
  entries,
  snapshot,
}: {
  entries: Expense[];
  snapshot: string | null;
}) {
  const [today] = useState(() => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 10);
  });
  const [month, setMonth] = useState(today.slice(0, 7));
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const visible = expensesForMonth(entries, month);
  const total = visible.reduce((sum, entry) => sum + BigInt(entry.amount), 0n);
  const months = new Set([
    month,
    today.slice(0, 7),
    ...entries.map((item) => item.date.slice(0, 7)),
  ]);

  function save(next: Expense[]) {
    if (snapshot !== read()) {
      window.dispatchEvent(new Event(storageKey));
      setError("Sổ đã thay đổi ở cửa sổ khác. Hãy kiểm tra và thử lại.");
      return false;
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      setError(
        "Không thể lưu thay đổi. Hãy kiểm tra dung lượng và quyền lưu dữ liệu của trình duyệt.",
      );
      return false;
    }
    // The browser sends storage events only to other windows.
    window.dispatchEvent(new Event(storageKey));
    setError("");
    setRemoving(null);
    return true;
  }

  function add(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    function field(name: string) {
      const value = data.get(name);
      return typeof value === "string" ? value.trim() : "";
    }
    const amount = parseAmount(field("amount"));
    const date = field("date");
    const category = field("category");
    if (!amount) {
      setError(
        "Vui lòng nhập số tiền bằng số nguyên lớn hơn 0, không dùng dấu phân cách.",
      );
      form.querySelector<HTMLInputElement>('input[name="amount"]')?.focus();
      return;
    }
    if (!validDate(date)) {
      setError("Vui lòng chọn ngày chi hợp lệ.");
      return;
    }
    if (!categories.includes(category)) {
      setError("Vui lòng chọn danh mục.");
      return;
    }
    const entry = {
      id: crypto.randomUUID(),
      amount,
      date,
      category,
      note: field("note"),
    };
    if (save([entry, ...entries])) {
      form.reset();
      setMonth(date.slice(0, 7));
    }
  }

  return (
    <main className={styles["book"]}>
      <header className={styles["header"]}>
        <h1>
          <Wallet aria-hidden="true" />
          Sổ chi tiêu
        </h1>
        <span>
          <HardDrive aria-hidden="true" size={16} />
          Chỉ lưu trên trình duyệt này
        </span>
      </header>

      <section className={styles["summary"]} aria-label="Tổng kết tháng">
        <div>
          <h2>Tổng chi</h2>
          <output aria-label="Tổng chi">{money.format(total)}</output>
        </div>
        <Select
          aria-label="Tháng hiển thị"
          value={month}
          options={[...months]
            .sort()
            .reverse()
            .map((value) => ({
              value,
              label: `Tháng ${value.slice(5)}/${value.slice(0, 4)}`,
            }))}
          onChange={(event) => {
            setMonth(event.target.value);
            setRemoving(null);
          }}
        />
      </section>

      {error && (
        <Alert tone="error" role="alert">
          {error}
        </Alert>
      )}

      <div className={styles["columns"]}>
        <ContentCard layout="panel" className={styles["panel"]}>
          <h2>Thêm khoản chi</h2>
          <form onSubmit={add}>
            <FormField label="Số tiền (₫)">
              <Input
                name="amount"
                inputMode="numeric"
                autoComplete="off"
                required
                placeholder="Ví dụ 45000"
              />
            </FormField>
            <FormField label="Danh mục">
              <Select name="category" options={options} />
            </FormField>
            <FormField label="Ngày chi">
              <Input
                name="date"
                type="date"
                required
                defaultValue={today}
                max="9999-12-31"
              />
            </FormField>
            <FormField label="Ghi chú">
              <Input
                name="note"
                maxLength={160}
                placeholder="Không bắt buộc"
                autoComplete="off"
              />
            </FormField>
            <Button
              variant="solid"
              color="primary"
              type="submit"
              icon={<Plus size={18} aria-hidden="true" />}
            >
              Lưu khoản chi
            </Button>
          </form>
        </ContentCard>
        <ContentCard layout="panel" className={styles["panel"]}>
          <h2>
            Khoản chi trong tháng <span>{visible.length}</span>
          </h2>
          {!visible.length ? (
            <div className={styles["empty"]}>
              <ReceiptText size={38} strokeWidth={1.5} aria-hidden="true" />
              <p>Chưa có khoản chi nào trong tháng này.</p>
            </div>
          ) : (
            <ul className={styles["list"]}>
              {visible.map((item) => {
                const title = item.note || item.category;
                return (
                  <li key={item.id}>
                    <div>
                      <strong>{title}</strong>
                      <small>
                        {item.note && item.category + " · "}
                        <time dateTime={item.date}>
                          {item.date.split("-").reverse().join("/")}
                        </time>
                      </small>
                    </div>
                    <strong>{money.format(item.amount)}</strong>
                    <IconButton
                      aria-label={`Xóa ${title}`}
                      icon={<Trash2 size={16} aria-hidden="true" />}
                      onClick={() => setRemoving(item.id)}
                    />
                    {removing === item.id && (
                      <div className={styles["confirm"]}>
                        <span>Xóa khoản chi này?</span>
                        <Button onClick={() => setRemoving(null)}>Hủy</Button>
                        <Button
                          color="danger"
                          variant="solid"
                          onClick={() => {
                            save(
                              entries.filter((entry) => entry.id !== item.id),
                            );
                          }}
                        >
                          Xác nhận xóa
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </ContentCard>
      </div>
    </main>
  );
}
