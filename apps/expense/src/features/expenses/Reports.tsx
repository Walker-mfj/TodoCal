import { Button } from "@digitalhome/ui/Button";
import { CardHeading, ContentCard } from "@digitalhome/ui/ContentCard";
import { money, percentage, showMonth, type Report } from "./finance";
import styles from "./Reports.module.css";

type Props = {
  report: Report;
  selectMonth: (value: string) => void;
};

export function Trend({ report, selectMonth }: Props) {
  const peak = report.trend.reduce((max, row) => {
    const greater = row.income > row.expense ? row.income : row.expense;
    return greater > max ? greater : max;
  }, 0n);
  return (
    <ContentCard layout="panel" className={styles["panel"]}>
      <CardHeading wrap>
        <h2>Thu chi theo tháng</h2>
        <div className={styles["legend"]}>
          <span>
            <i data-income />
            Thu
          </span>
          <span>
            <i />
            Chi
          </span>
        </div>
      </CardHeading>
      {peak === 0n ? (
        <p className={styles["empty"]}>
          Chưa có khoản thu hoặc chi trong 6 tháng qua.
        </p>
      ) : (
        <div className={styles["chart"]}>
          {report.trend.map((row) => {
            const description = `Tháng ${showMonth(row.month)}, thu ${money(row.income)}, chi ${money(row.expense)}`;
            return (
              <Button
                key={row.month}
                variant="text"
                aria-label={description}
                title={description}
                aria-pressed={row.month === report.month}
                onClick={() => selectMonth(row.month)}
              >
                <span className={styles["bars"]} aria-hidden="true">
                  <i
                    data-income
                    style={{ height: percentage(row.income, peak) + "%" }}
                  />
                  <i style={{ height: percentage(row.expense, peak) + "%" }} />
                </span>
                {showMonth(row.month).slice(0, 2) + "/" + row.month.slice(2, 4)}
              </Button>
            );
          })}
        </div>
      )}
    </ContentCard>
  );
}

export function Breakdown({
  report,
  kind,
}: {
  report: Report;
  kind: "income" | "expense";
}) {
  const groups = report.categories.filter(
    (c) => c.kind === kind && c.amount > 0n,
  );
  return (
    <ContentCard layout="panel" className={styles["panel"]}>
      <CardHeading>
        <h2>{kind === "income" ? "Nguồn thu" : "Chi theo danh mục"}</h2>
      </CardHeading>
      {!groups.length && (
        <p className={styles["empty"]}>
          Chưa có khoản {kind === "income" ? "thu" : "chi"} trong tháng.
        </p>
      )}
      <ul className={styles["groups"]}>
        {groups.map((group) => {
          const ratio = percentage(group.amount, report[kind]);
          return (
            <li key={group.id}>
              <div>
                <span>
                  {group.name} <small>{ratio.toLocaleString("vi-VN")}%</small>
                </span>
                <strong>{money(group.amount)}</strong>
              </div>
              <div className={styles["track"]}>
                <span
                  style={{ width: ratio + "%", backgroundColor: group.color }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </ContentCard>
  );
}

export function Reports({ report, selectMonth }: Props) {
  return (
    <>
      <div className={styles["pair"]}>
        <Trend report={report} selectMonth={selectMonth} />
        <ContentCard layout="panel" className={styles["panel"]}>
          <table className={styles["table"]}>
            <caption>Biến động số dư</caption>
            <thead>
              <tr>
                <th>Tháng</th>
                <th>Thu</th>
                <th>Chi</th>
                <th>Chênh lệch</th>
              </tr>
            </thead>
            <tbody>
              {[...report.trend].reverse().map((row) => (
                <tr key={row.month}>
                  <th scope="row">{showMonth(row.month)}</th>
                  <td>{money(row.income)}</td>
                  <td>{money(row.expense)}</td>
                  <td>{money(row.income - row.expense)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ContentCard>
      </div>
      <div className={styles["pair"]}>
        <Breakdown report={report} kind="expense" />
        <Breakdown report={report} kind="income" />
      </div>
    </>
  );
}
