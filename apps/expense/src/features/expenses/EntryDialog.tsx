import { useId, useState, type SubmitEvent } from "react";
import { ArrowLeftRight, PiggyBank, Tags, Trash2, Wallet } from "lucide-react";
import { ApiError } from "@digitalhome/api-client";
import { Alert } from "@digitalhome/ui/Alert";
import { Button } from "@digitalhome/ui/Button";
import { Dialog } from "@digitalhome/ui/Dialog";
import { Fieldset } from "@digitalhome/ui/Fieldset";
import { FormField } from "@digitalhome/ui/FormField";
import { FormRow } from "@digitalhome/ui/FormLayout";
import { Input } from "@digitalhome/ui/Input";
import { Select } from "@digitalhome/ui/Select";
import { handleBackgroundTask } from "@digitalhome/utils/handleBackgroundTask";
import { parseAmount, validDate } from "./ledger";
import {
  directions,
  localDate,
  money,
  showMonth,
  walletKinds,
  type Command,
  type Editor,
  type Ledger,
  type LedgerRequest,
  type Transaction,
} from "./finance";
import styles from "./EntryDialog.module.css";

const icons = {
  transaction: ArrowLeftRight,
  delete: Trash2,
  wallet: Wallet,
  category: Tags,
  budget: PiggyBank,
};
const titles = {
  transaction: "Thêm giao dịch",
  delete: "Xóa giao dịch",
  wallet: "Thêm ví",
  category: "Thêm danh mục",
  budget: "Đặt ngân sách",
};
const labels = {
  transaction: "Lưu giao dịch",
  delete: "Xác nhận xóa",
  wallet: "Lưu ví",
  category: "Lưu danh mục",
  budget: "Lưu ngân sách",
};
const choice = ({ id, name }: { id: string; name: string }) => ({
  value: id,
  label: name,
});
const kinds = Object.entries(directions).map(([value, label]) => ({
  value,
  label,
}));

function commandFor(
  data: FormData,
  editor: Editor,
  ownerId: string,
  ledger: Ledger,
  month: string,
): Command | string {
  function read(key: string) {
    const value = data.get(key);
    return typeof value === "string" ? value.trim() : "";
  }
  const base = { ownerId, revision: ledger.revision };
  const name = read("name");
  const kind = read("kind");
  const amount = parseAmount(read("amount"));
  if ((editor.type === "wallet" || editor.type === "category") && !name)
    return "Hãy nhập tên.";
  const sameName = (item: { name: string }) =>
    item.name.toLocaleLowerCase("vi-VN") === name.toLocaleLowerCase("vi-VN");
  const invalidAmount =
    "Hãy nhập số tiền nguyên dương, không dùng dấu phân cách.";
  switch (editor.type) {
    case "delete":
      return { ...base, type: "deleteTransaction", id: editor.entry.id };
    case "wallet": {
      if (kind !== "bank" && kind !== "cash" && kind !== "ewallet")
        return "Hãy chọn loại ví.";
      if (ledger.wallets.some(sameName))
        return "Tên ví đã được dùng. Hãy chọn tên khác.";
      const openingBalance = read("amount") === "0" ? 0 : amount;
      if (openingBalance === null)
        return "Số dư ban đầu phải là số nguyên từ 0 trở lên.";
      return {
        ...base,
        type: "addWallet",
        wallet: { name, kind, openingBalance },
      };
    }
    case "category":
      if (kind !== "expense" && kind !== "income")
        return "Hãy chọn loại danh mục.";
      if (ledger.categories.some((c) => c.kind === kind && sameName(c)))
        return "Danh mục đã tồn tại. Hãy chọn tên khác.";
      return {
        ...base,
        type: "addCategory",
        category: { name, kind, color: read("color") },
      };
    case "budget":
      if (!amount) return invalidAmount;
      return {
        ...base,
        type: "setBudget",
        budget: {
          month,
          categoryId: editor.budget?.categoryId ?? read("categoryId"),
          amount,
        },
      };
    case "transaction": {
      if (!amount) return invalidAmount;
      if (kind !== "expense" && kind !== "income" && kind !== "transfer")
        return "Hãy chọn loại giao dịch.";
      const date = read("date");
      if (!validDate(date)) return "Ngày giao dịch không hợp lệ.";
      const walletId = read("walletId");
      const toWalletId = read("toWalletId");
      if (kind === "transfer" && toWalletId === walletId)
        return "Ví nhận phải khác ví chuyển.";
      const transaction: Omit<Transaction, "id"> = {
        kind,
        date,
        amount,
        walletId,
        note: read("note"),
        ...(kind === "transfer"
          ? { toWalletId }
          : { categoryId: read("categoryId") }),
      };
      return editor.entry
        ? {
            ...base,
            type: "updateTransaction",
            transaction: { ...transaction, id: editor.entry.id },
          }
        : { ...base, type: "addTransaction", transaction };
    }
  }
}

function TransactionFields({
  ledger,
  entry,
  month,
}: {
  ledger: Ledger;
  entry: Transaction | undefined;
  month: string;
}) {
  const [kind, setKind] = useState(entry?.kind ?? "expense");
  const [walletId, setWalletId] = useState(
    entry?.walletId ?? ledger.wallets[0]?.id,
  );
  const today = localDate();
  const date = today.startsWith(month) ? today : month + "-01";
  return (
    <>
      <FormRow>
        <FormField label="Loại giao dịch">
          <Select
            name="kind"
            value={kind}
            options={kinds}
            onChange={(e) => setKind(e.target.value as Transaction["kind"])}
          />
        </FormField>
        <FormField label="Số tiền (₫)">
          <Input
            name="amount"
            inputMode="numeric"
            defaultValue={entry?.amount}
            autoComplete="off"
            required
          />
        </FormField>
      </FormRow>
      <FormRow>
        <FormField label={kind === "transfer" ? "Ví chuyển" : "Ví"}>
          <Select
            name="walletId"
            value={walletId}
            onChange={(e) => setWalletId(e.target.value)}
            options={ledger.wallets.map(choice)}
            required
          />
        </FormField>
        {kind === "transfer" ? (
          <FormField label="Ví nhận">
            <Select
              name="toWalletId"
              defaultValue={entry?.toWalletId}
              options={ledger.wallets
                .filter((w) => w.id !== walletId)
                .map(choice)}
              required
            />
          </FormField>
        ) : (
          <FormField label="Danh mục">
            <Select
              key={kind}
              name="categoryId"
              defaultValue={entry?.categoryId}
              options={ledger.categories
                .filter((c) => c.kind === kind)
                .map(choice)}
              required
            />
          </FormField>
        )}
      </FormRow>
      <FormField label="Ngày giao dịch">
        <Input
          name="date"
          type="date"
          min="0001-01-01"
          max="9999-12-31"
          defaultValue={entry?.date ?? date}
          required
        />
      </FormField>
      <FormField label="Ghi chú">
        <Input
          name="note"
          defaultValue={entry?.note}
          maxLength={280}
          placeholder="Không bắt buộc"
        />
      </FormField>
    </>
  );
}

type Props = {
  owner: string;
  ledger: Ledger;
  editor: Editor;
  month: string;
  request: LedgerRequest;
  dismiss: () => void;
  saved: (data: Ledger, command: Command) => void;
  reload: () => void;
};

export function EntryDialog({
  owner,
  ledger,
  editor,
  month,
  request,
  dismiss,
  saved,
  reload,
}: Props) {
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [retry, setRetry] = useState<{ body: Command; key: string } | null>(
    null,
  );
  const { type } = editor;
  const descriptions = {
    transaction: "Nhập số tiền bằng đồng Việt Nam.",
    wallet: "Số dư ban đầu được tính vào tổng số dư của các ví.",
    category: "Chọn màu để nhận diện danh mục trong báo cáo.",
    budget: "Hạn mức chi theo danh mục cho tháng " + showMonth(month) + ".",
    delete:
      editor.type === "delete"
        ? "Xóa giao dịch " +
          money(editor.entry.amount) +
          " ngày " +
          editor.entry.date.split("-").reverse().join("/") +
          "? Bạn không thể hoàn tác."
        : "",
  };
  const title =
    editor.type === "transaction" && editor.entry
      ? "Sửa giao dịch"
      : titles[type];

  async function submit({ body, key }: { body: Command; key: string }) {
    setBusy(true);
    setError("");
    try {
      const updated = await request("/expenses", {
        method: "POST",
        owner,
        key,
        body,
      });
      saved(updated, body);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status >= 500 || e.status === 408) {
        setRetry({ body, key });
        setError(
          "Chưa xác nhận được kết quả. Thử lại để kiểm tra giao dịch mà không ghi trùng.",
        );
      } else {
        setRetry(null);
        if (e.status === 409) {
          setConflict(true);
          setError(
            "Sổ đã thay đổi. Đóng cửa sổ này và kiểm tra dữ liệu mới trước khi sửa lại.",
          );
          reload();
        } else if (e.status === 401 || e.status === 403) {
          setError("Phiên làm việc đã thay đổi. Vui lòng đăng nhập lại.");
        } else {
          setError("Không thể lưu. Kiểm tra dữ liệu và thử lại.");
        }
      }
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || conflict) return;
    if (retry) return handleBackgroundTask(submit(retry));
    const body = commandFor(
      new FormData(e.currentTarget),
      editor,
      owner,
      ledger,
      month,
    );
    if (typeof body === "string") setError(body);
    else handleBackgroundTask(submit({ body, key: crypto.randomUUID() }));
  }

  return (
    <Dialog
      icon={icons[type]}
      title={title}
      description={descriptions[type]}
      busy={busy}
      onDismiss={() => {
        if (retry) reload();
        dismiss();
      }}
      cancelLabel={conflict || retry ? "Đóng" : "Hủy"}
      destructive={type === "delete"}
      actions={
        !conflict && (
          <Button
            type="submit"
            form={formId}
            color={type === "delete" ? "danger" : "primary"}
            variant="solid"
            loading={busy}
          >
            {retry ? "Thử lại" : labels[type]}
          </Button>
        )
      }
    >
      <form id={formId} className={styles["form"]} onSubmit={onSubmit}>
        {error && (
          <Alert tone="error" role="alert">
            {error}
          </Alert>
        )}
        <Fieldset disabled={busy || !!retry || conflict}>
          {editor.type === "transaction" && (
            <TransactionFields
              ledger={ledger}
              month={month}
              entry={editor.entry}
            />
          )}
          {editor.type === "wallet" && (
            <>
              <FormField label="Tên ví">
                <Input name="name" maxLength={60} required />
              </FormField>
              <FormField label="Loại ví">
                <Select
                  name="kind"
                  options={Object.entries(walletKinds).map(
                    ([value, label]) => ({ value, label }),
                  )}
                />
              </FormField>
              <FormField label="Số dư ban đầu (₫)">
                <Input
                  name="amount"
                  inputMode="numeric"
                  defaultValue="0"
                  required
                />
              </FormField>
            </>
          )}
          {editor.type === "category" && (
            <>
              <FormField label="Tên danh mục">
                <Input name="name" maxLength={60} required />
              </FormField>
              <FormField label="Loại danh mục">
                <Select
                  name="kind"
                  options={kinds.filter((kind) => kind.value !== "transfer")}
                />
              </FormField>
              <FormField label="Màu danh mục">
                <Input
                  name="color"
                  type="color"
                  defaultValue={ledger.categories[0]?.color}
                  required
                />
              </FormField>
            </>
          )}
          {editor.type === "budget" && (
            <>
              <FormField label="Danh mục">
                <Select
                  name="categoryId"
                  defaultValue={editor.budget?.categoryId}
                  disabled={!!editor.budget}
                  options={ledger.categories
                    .filter(
                      (c) =>
                        c.kind === "expense" &&
                        (editor.budget ||
                          !ledger.budgets.some(
                            (b) => b.month === month && b.categoryId === c.id,
                          )),
                    )
                    .map(choice)}
                  required
                />
              </FormField>
              <FormField label="Hạn mức (₫)">
                <Input
                  name="amount"
                  inputMode="numeric"
                  defaultValue={editor.budget?.amount}
                  required
                />
              </FormField>
            </>
          )}
        </Fieldset>
      </form>
    </Dialog>
  );
}
