import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@digitalhome/design-tokens/tokens.css";
import "@digitalhome/design-tokens/reset.css";
import styles from "./layout.module.css";

export const metadata: Metadata = {
  title: "Sổ chi tiêu",
  description: "Ghi lại từng khoản chi và xem tổng chi theo tháng.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi">
      <body className={styles["body"]}>{children}</body>
    </html>
  );
}
