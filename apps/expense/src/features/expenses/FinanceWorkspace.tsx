"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ChartColumn,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  Landmark,
  LayoutDashboard,
  Pencil,
  PiggyBank,
  Plus,
  ReceiptText,
  Trash2,
  Wallet,
} from "lucide-react";
import { Alert } from "@digitalhome/ui/Alert";
import { Button, IconButton } from "@digitalhome/ui/Button";
import { CardHeading, ContentCard } from "@digitalhome/ui/ContentCard";
import { LoadingPage } from "@digitalhome/ui/LoadingPage";
import { Select } from "@digitalhome/ui/Select";
import { handleBackgroundTask } from "@digitalhome/utils/handleBackgroundTask";
import { subscribeToFocusAndVisibility } from "@digitalhome/utils/focusAndVisibility";
import { EntryDialog } from "./EntryDialog";
import { Breakdown, Reports, Trend } from "./Reports";
import {
  directions,
  localDate,
  money,
  percentage,
  reportFor,
  selectableMonths,
  shiftMonth,
  walletKinds,
  type Editor,
  type Ledger,
  type LedgerRequest,
  type Report,
} from "./finance";
import styles from "./FinanceWorkspace.module.css";

const pages = [
  { title: "Tổng quan", icon: LayoutDashboard },
  { title: "Giao dịch", icon: ReceiptText },
  { title: "Ví và danh mục", icon: Wallet },
  { title: "Ngân sách", icon: PiggyBank },
  { title: "Báo cáo", icon: ChartColumn },
] as const;

type Page = (typeof pages)[number]["title"];
type Props = {
  owner: string;
  request: LedgerRequest;
  renderNotices?: (ledger: Ledger) => ReactNode;
};
type PanelProps = {
  ledger: Ledger;
  report: Report;
  open: (editor: Editor) => void;
};

export function FinanceWorkspace(props: Props) {
  return <Workspace key={props.owner} {...props} />;
}

function Workspace({ owner, request, renderNotices }: Props) {
  const [ledger, setLedger] = useState<Ledger>();
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState<Page>("Tổng quan");
  const current = localDate().slice(0, 7);
  const [month, setMonth] = useState(current);
  const [dialog, setDialog] = useState<{ editor: Editor; snapshot: Ledger }>();
  const report = useMemo(
    () => ledger && reportFor(ledger, month),
    [ledger, month],
  );
  const publish = useCallback((incoming: Ledger) => {
    setLedger((previous) =>
      previous && previous.revision >= incoming.revision ? previous : incoming,
    );
    setFailed(false);
  }, []);
  const read = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const data = await request("/expenses", {
          owner,
          ...(signal && { signal }),
        });
        if (!signal?.aborted) publish(data);
      } catch {
        if (!signal?.aborted) setFailed(true);
      }
    },
    [owner, publish, request],
  );
  const reload = () => handleBackgroundTask(read());

  useEffect(() => {
    const controller = new AbortController();
    const load = () => handleBackgroundTask(read(controller.signal));
    const check = () => {
      if (document.visibilityState === "visible") load();
    };
    load();
    const unsubscribe = subscribeToFocusAndVisibility(check);
    window.addEventListener("online", check);
    return () => {
      controller.abort();
      window.removeEventListener("online", check);
      unsubscribe();
    };
  }, [read]);

  const error = failed && (
    <Alert as="div" tone="error" role="alert">
      Không thể cập nhật sổ. Kiểm tra kết nối và thử lại.{" "}
      <Button onClick={reload}>Tải lại</Button>
    </Alert>
  );
  if (!ledger || !report)
    return failed ? (
      <main className={styles["workspace"]}>{error}</main>
    ) : (
      <LoadingPage label="Đang mở sổ chi tiêu…" />
    );

  const open = (editor: Editor) => setDialog({ editor, snapshot: ledger });
  const props = { ledger, report, open };
  const previous = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  return (
    <main className={styles["workspace"]}>
      <nav className={styles["menu"]} aria-label="Sổ tài khoản">
        {pages.map(({ title, icon: Icon }) => (
          <Button
            key={title}
            icon={<Icon aria-hidden="true" size={17} />}
            variant={page === title ? "filled" : "text"}
            color={page === title ? "primary" : "default"}
            aria-current={page === title ? "page" : undefined}
            onClick={() => setPage(title)}
          >
            {title}
          </Button>
        ))}
      </nav>
      <div className={styles["heading"]}>
        <h1>{page}</h1>
        <div className={styles["period"]}>
          <IconButton
            aria-label="Tháng trước"
            icon={<ChevronLeft size={18} />}
            disabled={!previous}
            onClick={() => setMonth(previous)}
          />
          <Select
            aria-label="Tháng hiển thị"
            value={month}
            options={selectableMonths(ledger, month, current)}
            onChange={(e) => setMonth(e.target.value)}
          />
          <IconButton
            aria-label="Tháng sau"
            icon={<ChevronRight size={18} />}
            disabled={!next}
            onClick={() => setMonth(next)}
          />
        </div>
        <Button
          variant="solid"
          color="primary"
          icon={<Plus size={18} aria-hidden="true" />}
          onClick={() => open({ type: "transaction" })}
        >
          Thêm giao dịch
        </Button>
      </div>
      {renderNotices?.(ledger)}
      {error}
      <div className={styles["summary"]}>
        <div>
          <span>
            <Wallet size={18} aria-hidden="true" />
            Số dư cuối tháng
          </span>
          <output aria-label="Số dư cuối tháng">{money(report.balance)}</output>
        </div>
        <div>
          <span>
            <ArrowDownLeft size={18} aria-hidden="true" />
            Tổng thu
          </span>
          <output aria-label="Tổng thu" data-kind="income">
            {money(report.income)}
          </output>
        </div>
        <div>
          <span>
            <ArrowUpRight size={18} aria-hidden="true" />
            Tổng chi
          </span>
          <output aria-label="Tổng chi">{money(report.expense)}</output>
        </div>
      </div>
      {page === "Tổng quan" && (
        <>
          <div className={styles["columns"]}>
            <Trend report={report} selectMonth={setMonth} />
            <Breakdown report={report} kind="expense" />
          </div>
          <Transactions {...props} showAll={() => setPage("Giao dịch")} />
        </>
      )}
      {page === "Giao dịch" && <Transactions {...props} />}
      {page === "Ví và danh mục" && <Accounts {...props} />}
      {page === "Ngân sách" && <Budgets {...props} />}
      {page === "Báo cáo" && <Reports report={report} selectMonth={setMonth} />}
      {dialog && (
        <EntryDialog
          owner={owner}
          month={month}
          ledger={dialog.snapshot}
          request={request}
          editor={dialog.editor}
          reload={reload}
          dismiss={() => setDialog(undefined)}
          saved={(updated, command) => {
            publish(updated);
            setDialog(undefined);
            if (
              command.type === "updateTransaction" ||
              command.type === "addTransaction"
            ) {
              setMonth(command.transaction.date.slice(0, 7));
              if (page !== "Tổng quan") setPage("Giao dịch");
            }
          }}
        />
      )}
    </main>
  );
}

function Transactions({
  ledger,
  report,
  open,
  showAll,
}: PanelProps & { showAll?: () => void }) {
  const entries = showAll
    ? report.transactions.slice(0, 5)
    : report.transactions;
  const walletNames = new Map(ledger.wallets.map((w) => [w.id, w.name]));
  const categories = new Map(ledger.categories.map((c) => [c.id, c]));
  return (
    <ContentCard layout="panel" className={styles["panel"]}>
      <CardHeading wrap>
        <h2>{showAll ? "Giao dịch gần đây" : "Giao dịch trong tháng"}</h2>
        {showAll && report.transactions.length > entries.length && (
          <Button variant="text" color="primary" onClick={showAll}>
            Xem tất cả ({report.transactions.length})
          </Button>
        )}
      </CardHeading>
      {!entries.length && (
        <p className={styles["empty"]}>Tháng này chưa có giao dịch.</p>
      )}
      <ul className={styles["list"]}>
        {entries.map((entry) => {
          const { kind, amount, note } = entry;
          const category = entry.categoryId && categories.get(entry.categoryId);
          const title = note || (category && category.name) || directions[kind];
          const wallet = walletNames.get(entry.walletId);
          const target = entry.toWalletId && walletNames.get(entry.toWalletId);
          const Icon =
            kind === "transfer"
              ? ArrowLeftRight
              : kind === "income"
                ? ArrowDownLeft
                : ArrowUpRight;
          return (
            <li key={entry.id} className={styles["transaction"]}>
              <span className={styles["symbol"]} data-kind={kind}>
                <Icon size={18} aria-hidden="true" />
              </span>
              <div>
                <strong>{title}</strong>
                <small>
                  {entry.date.split("-").reverse().join("/")} · {wallet}
                  {target && " → " + target}
                  {note && category && " · " + category.name}
                </small>
              </div>
              <strong data-kind={kind}>
                {kind === "income" ? "+" : kind === "expense" ? "−" : ""}
                {money(amount)}
              </strong>
              <span className={styles["actions"]}>
                <IconButton
                  aria-label={`Sửa ${title}`}
                  icon={<Pencil size={16} />}
                  onClick={() => open({ type: "transaction", entry })}
                />
                <IconButton
                  aria-label={`Xóa ${title}`}
                  icon={<Trash2 size={16} />}
                  onClick={() => open({ type: "delete", entry })}
                />
              </span>
            </li>
          );
        })}
      </ul>
    </ContentCard>
  );
}

function Accounts({ ledger, report, open }: PanelProps) {
  return (
    <div className={styles["columns"]}>
      <ContentCard layout="panel" className={styles["panel"]}>
        <CardHeading wrap>
          <h2>Ví của tôi</h2>
          <Button
            icon={<Plus size={16} aria-hidden="true" />}
            onClick={() => open({ type: "wallet" })}
          >
            Thêm ví
          </Button>
        </CardHeading>
        <ul className={styles["list"]}>
          {ledger.wallets.map((wallet) => (
            <li key={wallet.id}>
              <div>
                <Landmark size={16} aria-hidden="true" /> {wallet.name}
                <small>{walletKinds[wallet.kind]}</small>
              </div>
              <strong>{money(report.balances.get(wallet.id) ?? 0n)}</strong>
            </li>
          ))}
        </ul>
      </ContentCard>
      <ContentCard layout="panel" className={styles["panel"]}>
        <CardHeading wrap>
          <h2>Danh mục</h2>
          <Button
            icon={<Plus size={16} aria-hidden="true" />}
            onClick={() => open({ type: "category" })}
          >
            Thêm danh mục
          </Button>
        </CardHeading>
        <ul className={styles["list"]}>
          {ledger.categories.map((category) => (
            <li key={category.id}>
              <span>
                <i
                  className={styles["dot"]}
                  style={{ backgroundColor: category.color }}
                />
                {category.name}
              </span>
              <small>{directions[category.kind]}</small>
            </li>
          ))}
        </ul>
      </ContentCard>
    </div>
  );
}

function Budgets({ ledger, report, open }: PanelProps) {
  const categories = ledger.categories.filter((c) => c.kind === "expense");
  return (
    <ContentCard layout="panel" className={styles["panel"]}>
      <CardHeading wrap>
        <h2>Hạn mức theo danh mục</h2>
        {report.budgets.length < categories.length && (
          <Button
            icon={<CirclePlus size={16} aria-hidden="true" />}
            onClick={() => open({ type: "budget" })}
          >
            Đặt ngân sách
          </Button>
        )}
      </CardHeading>
      {!report.budgets.length && (
        <p className={styles["empty"]}>Chưa đặt hạn mức chi cho tháng này.</p>
      )}
      <ul className={styles["list"]}>
        {report.budgets.map((budget) => {
          const category = categories.find((c) => c.id === budget.categoryId);
          const left = BigInt(budget.amount) - budget.spent;
          const ratio = percentage(budget.spent, BigInt(budget.amount));
          return (
            <li key={budget.categoryId}>
              <div className={styles["budget"]}>
                <strong>{category?.name}</strong>
                <span>
                  {money(budget.spent)} / {money(budget.amount)}
                </span>
                <div className={styles["meter"]}>
                  <span
                    style={{
                      width: Math.min(ratio, 100) + "%",
                      backgroundColor:
                        left < 0n
                          ? "var(--color-danger-text)"
                          : category?.color,
                    }}
                  />
                </div>
                <small data-kind={left < 0n ? "expense" : undefined}>
                  {left < 0n ? "Vượt " + money(-left) : "Còn " + money(left)}
                </small>
              </div>
              <IconButton
                aria-label={"Sửa hạn mức " + category?.name}
                icon={<Pencil size={16} />}
                onClick={() => open({ type: "budget", budget })}
              />
            </li>
          );
        })}
      </ul>
    </ContentCard>
  );
}
