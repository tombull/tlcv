import { diffLines } from "diff";
import { useMemo } from "react";

export interface DiffViewerProps {
  before: string;
  after: string;
  label?: string;
}

interface DiffRow {
  id: string;
  kind: "add" | "remove" | "context";
  text: string;
  oldLine?: number;
  newLine?: number;
}

function splitChangeLines(value: string): string[] {
  const normalized = value.replace(/\r\n/g, "\n");
  const parts = normalized.split("\n");
  if (parts.length > 0 && parts[parts.length - 1] === "") {
    parts.pop();
  }
  return parts;
}

export function DiffViewer({ before, after, label }: DiffViewerProps) {
  const { rows, addedCount, removedCount } = useMemo(() => {
    const normalizedBefore = before.replace(/\r\n/g, "\n");
    const normalizedAfter = after.replace(/\r\n/g, "\n");
    const changes = diffLines(normalizedBefore, normalizedAfter);

    const builtRows: DiffRow[] = [];
    let oldLine = 1;
    let newLine = 1;
    let added = 0;
    let removed = 0;

    for (const change of changes) {
      const lines = splitChangeLines(change.value);
      for (const text of lines) {
        if (change.added) {
          builtRows.push({
            id: `add-${newLine}-${added}`,
            kind: "add",
            text,
            newLine,
          });
          newLine += 1;
          added += 1;
        } else if (change.removed) {
          builtRows.push({
            id: `rem-${oldLine}-${removed}`,
            kind: "remove",
            text,
            oldLine,
          });
          oldLine += 1;
          removed += 1;
        } else {
          builtRows.push({
            id: `ctx-${oldLine}-${newLine}`,
            kind: "context",
            text,
            oldLine,
            newLine,
          });
          oldLine += 1;
          newLine += 1;
        }
      }
    }

    return { rows: builtRows, addedCount: added, removedCount: removed };
  }, [before, after]);

  const hasChanges = addedCount > 0 || removedCount > 0;

  return (
    <div className="overflow-hidden rounded-md border border-slate-200 bg-white">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
        <span className="truncate font-mono text-xs font-medium text-slate-600">
          {label ?? "Diff preview"}
        </span>
        {hasChanges ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white px-2 py-0.5 font-mono text-[11px] font-medium ring-1 ring-slate-200">
            <span className="text-emerald-700">+{addedCount}</span>
            <span className="text-slate-300">/</span>
            <span className="text-red-700">-{removedCount}</span>
            <span className="text-slate-500">
              {addedCount + removedCount === 1 ? "line" : "lines"}
            </span>
          </span>
        ) : (
          <span className="inline-flex shrink-0 items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500 ring-1 ring-slate-200">
            No changes
          </span>
        )}
      </div>

      <div className="max-h-80 overflow-auto font-mono text-xs leading-5">
        {rows.length === 0 ? (
          <div className="px-3 py-3 text-slate-400 italic">Empty file</div>
        ) : (
          <table className="w-full border-collapse">
            <tbody>
              {rows.map((row) => {
                const rowClass =
                  row.kind === "add"
                    ? "bg-emerald-50 text-emerald-950"
                    : row.kind === "remove"
                      ? "bg-red-50 text-red-950"
                      : "bg-white text-slate-700";
                const gutterClass =
                  row.kind === "add"
                    ? "bg-emerald-100/70 text-emerald-700"
                    : row.kind === "remove"
                      ? "bg-red-100/70 text-red-700"
                      : "bg-slate-50 text-slate-400";
                const prefix =
                  row.kind === "add" ? "+" : row.kind === "remove" ? "-" : " ";

                return (
                  <tr key={row.id} className={rowClass}>
                    <td
                      className={`w-9 select-none px-1.5 text-right text-[11px] ${gutterClass}`}
                    >
                      {row.oldLine ?? ""}
                    </td>
                    <td
                      className={`w-9 select-none border-r border-slate-200/70 px-1.5 text-right text-[11px] ${gutterClass}`}
                    >
                      {row.newLine ?? ""}
                    </td>
                    <td className="w-5 select-none pl-2 text-center font-semibold">
                      {prefix}
                    </td>
                    <td className="whitespace-pre-wrap break-words pr-3">
                      {row.text.length > 0 ? row.text : " "}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
