import { useId, useState } from "react";

export interface TagListInputProps {
  label?: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
}

export function TagListInput({
  label,
  values,
  onChange,
  placeholder = "Add item and press Enter...",
}: TagListInputProps) {
  const [draft, setDraft] = useState("");
  const inputId = useId();

  function addItems(raw: string) {
    const parts = raw
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    if (parts.length === 0) {
      return;
    }

    const existing = new Set(values.map((v) => v.toLowerCase()));
    const next = [...values];
    for (const part of parts) {
      const key = part.toLowerCase();
      if (!existing.has(key)) {
        existing.add(key);
        next.push(part);
      }
    }
    onChange(next);
    setDraft("");
  }

  function removeItem(item: string) {
    onChange(values.filter((v) => v !== item));
  }

  return (
    <div className="space-y-1.5">
      {label && (
        <label
          htmlFor={inputId}
          className="block text-xs font-medium text-slate-700"
        >
          {label}
        </label>
      )}

      {values.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {values.map((item) => (
            <span
              key={item}
              className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-800 ring-1 ring-slate-200"
            >
              <span>{item}</span>
              <button
                type="button"
                aria-label={`Remove ${item}`}
                onClick={() => removeItem(item)}
                className="cursor-pointer rounded-full px-0.5 text-slate-400 hover:text-slate-700"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex gap-1.5">
        <input
          id={inputId}
          type="text"
          value={draft}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              addItems(draft);
            }
          }}
          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 shadow-2xs focus:border-blue-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => addItems(draft)}
          disabled={draft.trim().length === 0}
          className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Add
        </button>
      </div>
    </div>
  );
}
