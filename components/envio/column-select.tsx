"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const NONE = "__none__";

/** Picks one Planilha column; an empty value means no column chosen. */
export function ColumnSelect({
  id,
  value,
  headers,
  onChange,
  invalid = false,
  placeholder = "Escolha a coluna",
}: {
  id: string;
  value: string;
  headers: string[];
  onChange: (column: string) => void;
  invalid?: boolean;
  placeholder?: string;
}): React.ReactElement {
  return (
    <Select value={value || NONE} onValueChange={(next) => onChange(next === NONE ? "" : next)}>
      <SelectTrigger id={id} aria-invalid={invalid} className="w-full aria-invalid:border-red-500">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{placeholder}</SelectItem>
        {headers.map((header) => (
          <SelectItem key={header} value={header}>
            {header}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
