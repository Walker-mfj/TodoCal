"use client";
import { useState, useSyncExternalStore, type SubmitEvent } from "react";
import { AppSwitcher } from "@digitalhome/ui/AppSwitcher";
import { BudgetNotices } from "../features/expenses/BudgetNotices";
import { CalendarDays, LogOut, Wallet } from "lucide-react";
import { ApiError } from "@digitalhome/api-client";
import { Button } from "@digitalhome/ui/Button";
import { Alert } from "@digitalhome/ui/Alert";
import { Input } from "@digitalhome/ui/Input";
import { FormField } from "@digitalhome/ui/FormField";
import { LoadingPage } from "@digitalhome/ui/LoadingPage";
import { handleBackgroundTask } from "@digitalhome/utils/handleBackgroundTask";
import { createSession } from "../features/account/session";
import { ExpenseBook } from "../features/expenses/ExpenseBook";
import { FinanceWorkspace } from "../features/expenses/FinanceWorkspace";
import styles from "./page.module.css";

const integrated = process.env["NEXT_PUBLIC_EXPENSE_INTEGRATED"] === "true";
const switcher = integrated ? (
  <AppSwitcher href="/" label="TodoCal" icon={CalendarDays} />
) : null;
export default function Page() {
  const [session] = useState(createSession);
  const account = useSyncExternalStore(
    session.subscribe,
    session.read,
    session.read,
  );
  const [local, setLocal] = useState(false);
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const email = data.get("email"),
      password = data.get("password");
    if (typeof email !== "string" || typeof password !== "string") return;
    setError("");
    setBusy(true);
    handleBackgroundTask(
      session
        .login(email.trim(), password, register)
        .then(() => setRegister(false))
        .catch((e: unknown) =>
          setError(
            e instanceof ApiError && e.status === 401
              ? "Email hoặc mật khẩu chưa đúng."
              : e instanceof ApiError && e.status === 409
                ? "Email này đã có tài khoản."
                : "Không thể kết nối tài khoản. Vui lòng thử lại.",
          ),
        )
        .finally(() => setBusy(false)),
    );
  }
  if (local)
    return (
      <>
        <nav className={styles["bar"]}>
          <Button variant="text" onClick={() => setLocal(false)}>
            Quay lại tài khoản
          </Button>
        </nav>
        <ExpenseBook />
      </>
    );
  if (account === "loading") return <LoadingPage label="Đang mở tài khoản…" />;
  if (typeof account !== "string") {
    const owner = account.user.id;
    return (
      <>
        <header className={styles["bar"]}>
          <strong>
            <Wallet size={21} aria-hidden="true" /> Expense
          </strong>
          {switcher}
          <span>{account.user.email}</span>
          <Button
            variant="text"
            icon={<LogOut size={16} />}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await session.logout(owner);
              } catch {
                setError("Không thể đăng xuất. Vui lòng thử lại.");
              } finally {
                setBusy(false);
              }
            }}
          >
            Đăng xuất
          </Button>
        </header>
        {error && (
          <Alert role="alert" tone="error">
            {error}
          </Alert>
        )}
        <FinanceWorkspace
          key={owner}
          owner={owner}
          request={account.request}
          renderNotices={(ledger) => (
            <BudgetNotices ledger={ledger} integrated={integrated} />
          )}
        />
      </>
    );
  }
  const label = register ? "Tạo tài khoản" : "Đăng nhập";
  return (
    <main className={styles["welcome"]}>
      <section className={styles["panel"]}>
        <strong>
          <Wallet size={24} aria-hidden="true" /> DigitalHome
        </strong>
        {switcher}
        <h1>Sổ thu chi</h1>
        <p>
          Dùng tài khoản TodoCal để theo dõi thu chi và ngân sách trên các thiết
          bị.
        </p>
        {account === "offline" ? (
          <Alert tone="warning" role="alert">
            Chưa kết nối được máy chủ.{" "}
            <Button onClick={session.restore}>Thử lại</Button>
          </Alert>
        ) : (
          <form onSubmit={submit}>
            <FormField label="Email">
              <Input
                type="email"
                name="email"
                required
                autoComplete="username"
                maxLength={254}
              />
            </FormField>
            <FormField
              label="Mật khẩu"
              hint={register ? "Dùng ít nhất 12 ký tự." : undefined}
            >
              <Input
                type="password"
                name="password"
                required
                autoComplete={register ? "new-password" : "current-password"}
                minLength={register ? 12 : 1}
                maxLength={128}
              />
            </FormField>
            {error && (
              <Alert tone="error" role="alert">
                {error}
              </Alert>
            )}
            <Button
              loading={busy}
              variant="solid"
              color="primary"
              type="submit"
            >
              {label}
            </Button>
            <Button
              type="button"
              variant="text"
              disabled={busy}
              onClick={() => {
                setRegister(!register);
                setError("");
              }}
            >
              {register ? "Đã có tài khoản? Đăng nhập" : "Tạo tài khoản"}
            </Button>
          </form>
        )}
        <aside>
          <Button
            onClick={() => {
              setError("");
              setLocal(true);
            }}
            disabled={busy}
          >
            Mở sổ trên thiết bị
          </Button>
          <small>
            Sổ này lưu riêng trên trình duyệt. Dữ liệu cũ không tự chuyển lên
            tài khoản.
          </small>
        </aside>
      </section>
    </main>
  );
}
