import { FormLabel } from "../../../../shared/components/formField/formField";
import { Combobox } from "../../../../shared/components/combobox/combobox";
import { Button } from "../../../../shared/components/button/button";
import { useEffect, useId, useState } from "react";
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
  const [zones, setZones] = useState(commonZones);
  const [device, setDevice] = useState("");
  useEffect(() => {
    setDevice(Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (typeof Intl.supportedValuesOf === "function") {
      setZones(Intl.supportedValuesOf("timeZone"));
    }
  }, []);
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
      <FormLabel htmlFor={id}>Timezone</FormLabel>
      <Combobox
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
        className={cx("device", true)}
        disabled={disabled || !device}
        onClick={() => onChange(device)}
      >
        Use device timezone
      </Button>
      {device && (
        <small className={cx("hint")}>
          Device: {canonicalTimezone(device)}. Apply with Save changes.
        </small>
      )}
    </div>
  );
}
