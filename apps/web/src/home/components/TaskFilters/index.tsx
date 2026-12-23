"use client";
import { FormLabel } from "../../../shared/components/FormField";
import { Input } from "../../../shared/components/Input";
import { Select } from "../../../shared/components/Select";
import { bindStyles } from "../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);
import { Search } from "lucide-react";
import type { Group } from "../../../shared/api/domainTypes";
export function TaskFilters({
  search,
  setSearch,
  setComposing,
  group,
  setGroup,
  priority,
  setPriority,
  status,
  setStatus,
  allGroups,
}: {
  search: string;
  setSearch: (value: string) => void;
  setComposing: (value: boolean) => void;
  group: string;
  setGroup: (value: string) => void;
  priority: string;
  setPriority: (value: string) => void;
  status: string;
  setStatus: (value: string) => void;
  allGroups: Group[];
}) {
  return (
    <div className={cx("filters")}>
      <FormLabel className={cx("search")}>
        <Search size={16} />
        <Input
          aria-label="Search tasks"
          placeholder="Search tasks…"
          value={search}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={(event) => {
            setComposing(false);
            setSearch(event.currentTarget.value);
          }}
          onBlur={() => setComposing(false)}
          onChange={(e) => setSearch(e.target.value)}
        />
      </FormLabel>
      <Select
        aria-label="Filter group"
        value={group}
        onChange={(e) => setGroup(e.target.value)}
      >
        <option value="">All groups</option>
        <option value="none">No group</option>
        {allGroups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Filter priority"
        value={priority}
        onChange={(e) => setPriority(e.target.value)}
      >
        <option value="">All priorities</option>
        {["low", "medium", "high"].map((p) => (
          <option key={p}>{p}</option>
        ))}
      </Select>
      <Select
        aria-label="Filter status"
        value={status}
        onChange={(e) => setStatus(e.target.value)}
      >
        <option value="">All statuses</option>
        <option value="incomplete">Active</option>
        <option value="complete">Completed</option>
      </Select>
    </div>
  );
}
