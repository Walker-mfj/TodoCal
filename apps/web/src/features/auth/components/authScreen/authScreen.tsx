"use client";
import { Alert } from "../../../../shared/components/alert/alert";
import { FormField } from "../../../../shared/components/formField/formField";
import { Input } from "../../../../shared/components/input/input";
import { Button } from "../../../../shared/components/button/button";

import { LoadingPage } from "../../../../shared/components/loadingPage/loadingPage";

import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./authScreen.module.css";
const cx = bindStyles(styles);

import { ValidatedForm } from "../../../../shared/components/validatedForm/validatedForm";
import { useState } from "react";
import Image from "next/image";
import todoCalLogo from "../../../../../assets/brand/todocalLogo.png";
import calendarCheckmark from "../../../../../assets/brand/calendarCheckmark.png";
import { useSession } from "../sessionProvider/sessionProvider";
import { ApiError, errorMessage } from "../../../../shared/api/apiClient";
export function AuthScreen() {
  const { authenticate, loading, expired, connected } = useSession();
  const [register, setRegister] = useState(false),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (loading) return <LoadingPage />;
  return (
    <main className={cx("auth-page")}>
      <section className={cx("auth-intro")}>
        <div className={cx("brand auth-brand")} role="img" aria-label="TodoCal">
          <Image
            className={cx("brand-wordmark")}
            src={todoCalLogo}
            alt=""
            width={252}
            height={66}
          />
          <span className={cx("brand-dark-wordmark")} aria-hidden="true">
            <span className={cx("brand-mark")}>
              <Image src={calendarCheckmark} alt="" width={36} height={36} />
            </span>
            <span>TodoCal</span>
          </span>
        </div>
        <p className={cx("eyebrow")}>A little progress, every day.</p>
        <h1>
          Make room for
          <br />
          what matters.
        </h1>
        <p>
          Plan your week. Find your focus.
          <br />
          See how far you’ve come.
        </p>
        <div className={cx("auth-days")} aria-hidden="true">
          {["M", "T", "W", "T", "F"].map((d, i) => (
            <span key={i} className={cx(i < 3 ? "done" : "")}>
              {i < 3 ? "✓" : d}
            </span>
          ))}
        </div>
        <small>Your tasks, your pace. Pomodoro is always optional.</small>
      </section>
      <section className={cx("auth-form")}>
        <p className={cx("eyebrow")}>YOUR TODOCAL STARTS HERE</p>
        <h2>{register ? "Create your account" : "Welcome back"}</h2>
        <p className={cx("muted")}>
          {register
            ? "One place for plans and progress."
            : "Sign in to your personal workspace."}
        </p>
        {expired && (
          <Alert tone="info" role="status">
            Your session expired. Sign in to resume your draft.
          </Alert>
        )}
        {!connected && (
          <Alert tone="info">
            Connection unavailable. Check that the API is running.
          </Alert>
        )}
        <ValidatedForm
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              await authenticate(email, password, register);
            } catch (err) {
              setError(
                err instanceof ApiError ? err.message : errorMessage(err),
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <FormField label="Email">
            <Input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FormField>
          <FormField label="Password">
            <Input
              type="password"
              minLength={register ? 12 : 1}
              maxLength={128}
              required
              autoComplete={register ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
          {register && <small>Use at least 12 characters.</small>}
          {error && (
            <Alert tone="error" role="alert">
              {error}
            </Alert>
          )}
          <Button
            color="primary"
            variant="solid"
            className={cx("wide")}
            disabled={busy}
            loading={Boolean(busy)}
          >
            {register ? "Create account" : "Sign in"}
          </Button>
        </ValidatedForm>
        <Button
          className={cx("text-button", true)}
          onClick={() => {
            setRegister(!register);
            setError("");
          }}
        >
          {register ? "Already have an account? Sign in" : "Create an account"}
        </Button>
      </section>
    </main>
  );
}
