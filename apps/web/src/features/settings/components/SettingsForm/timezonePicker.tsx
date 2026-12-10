import { FormLabel } from "../../../../shared/components/FormField";
import { Combobox } from "../../../../shared/components/Combobox";
import { Button } from "../../../../shared/components/Button";
import { useId, useState } from "react";
import { bindStyles } from "../../../../shared/utils/classNames";
import {
  canonicalTimezone,
  timezoneSearchText,
} from "../../../../shared/utils/timezone";
import styles from "./timezonePicker.module.css";
const cx = bindStyles(styles);
const commonZones = [
  "UTC",
  "Asia/Tokyo",
  "Asia/Ho_Chi_Minh",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
  "Australia/Sydney",
];
const normalize = (value: string) => value.toLowerCase().replaceAll("_", " ");

export function TimezonePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  disabled?: boolean;
  onChange: (zone: string) => void;
}) {
  const id = useId();
  const [zones] = useState(() =>
    typeof Intl.supportedValuesOf === "function"
      ? Intl.supportedValuesOf("timeZone")
      : commonZones,
  );
  const [device] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  // Labels use canonical names; values retain the original identifier for BE fallback.
  const identifiers = new Map<string, string>();
  for (const zone of [value, device, ...zones, ...commonZones]) {
    if (zone && !identifiers.has(canonicalTimezone(zone)))
      identifiers.set(canonicalTimezone(zone), zone);
  }
  const options = [...identifiers.keys()].sort().map((label) => ({
    label,
    value: identifiers.get(label)!,
    searchText: normalize(timezoneSearchText(label)),
  }));
  return (
    <div className={cx("picker")}>
      <div className={cx("copy")}>
        <FormLabel htmlFor={id}>Timezone</FormLabel>
        <p id={id + "-hint"}>
          Timed tasks display in this timezone. Date-only tasks and saved
          history keep their dates. Changing timezone can finalize past days.
        </p>
      </div>
      <div className={cx("controls")}>
        <Combobox
          aria-describedby={id + "-hint"}
          id={id}
          disabled={disabled}
          value={value}
          options={options}
          onChange={onChange}
          filterOption={(option, query) =>
            (option.searchText ?? option.label).includes(normalize(query))
          }
          listLabel="Timezones"
          emptyMessage="No matching timezone."
        />
        <Button
          type="button"
          title={
            device ? `Device timezone: ${canonicalTimezone(device)}` : undefined
          }
          className={cx("device")}
          disabled={disabled || !device}
          onClick={() => onChange(device)}
        >
          Use device timezone
        </Button>
      </div>
    </div>
  );
}
