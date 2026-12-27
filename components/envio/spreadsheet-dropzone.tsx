"use client";

import { useState } from "react";
import { FileSpreadsheet, Loader2 } from "lucide-react";

import { SPREADSHEET_ACCEPT } from "@/lib/spreadsheet-upload";

interface SpreadsheetDropzoneProps {
  id: string;
  loading?: boolean;
  onFileSelect: (file: File) => void | Promise<void>;
}

/** Shared drag-and-drop / click file picker for .xlsx, .xls, and .csv spreadsheets. */
export function SpreadsheetDropzone({
  id,
  loading = false,
  onFileSelect,
}: SpreadsheetDropzoneProps): React.ReactElement {
  const [dragging, setDragging] = useState(false);

  return (
    <label
      htmlFor={id}
      className={`flex cursor-pointer flex-col items-center gap-4 rounded-lg border-2 border-dashed p-8 text-center transition-colors duration-150 ${
        dragging
          ? "border-ring bg-muted/50"
          : "border-border hover:border-ring/60"
      }`}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const dropped = e.dataTransfer?.files?.[0];
        if (dropped) void onFileSelect(dropped);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
    >
      {loading ? (
        <Loader2
          className="size-10 animate-spin motion-reduce:animate-none text-muted-foreground"
          aria-hidden
        />
      ) : (
        <FileSpreadsheet aria-hidden className="size-12 text-primary" strokeWidth={1.25} />
      )}
      <span>
        <span className="block text-sm font-medium">Clique ou arraste a planilha aqui</span>
        <span className="mt-1 block text-xs text-muted-foreground">
          Arquivo .xlsx, .xls ou .csv, com até 10 MB
        </span>
      </span>
      <input
        id={id}
        type="file"
        accept={SPREADSHEET_ACCEPT}
        className="sr-only"
        onChange={(e) => {
          const selected = e.target.files?.[0];
          e.target.value = "";
          if (selected) void onFileSelect(selected);
        }}
      />
    </label>
  );
}
