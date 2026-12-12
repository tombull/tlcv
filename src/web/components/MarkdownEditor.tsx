import { useId, useState } from "react";
import Markdown from "react-markdown";

export interface MarkdownEditorProps {
  label?: string;
  value: string;
  onChange: (next: string) => void;
  rows?: number;
  placeholder?: string;
}

export function MarkdownEditor({
  label = "Notes (Markdown)",
  value,
  onChange,
  rows = 12,
  placeholder = "Write details, outcomes, metrics, or stories in Markdown...",
}: MarkdownEditorProps) {
  const [tab, setTab] = useState<"write" | "preview">("write");
  const textareaId = useId();

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={textareaId}
          className="text-xs font-medium text-slate-700"
        >
          {label}
        </label>
        <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
          <button
            type="button"
            onClick={() => setTab("write")}
            className={`cursor-pointer rounded px-2.5 py-0.5 text-xs font-medium transition-colors ${
              tab === "write"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Write
          </button>
          <button
            type="button"
            onClick={() => setTab("preview")}
            className={`cursor-pointer rounded px-2.5 py-0.5 text-xs font-medium transition-colors ${
              tab === "preview"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Preview
          </button>
        </div>
      </div>

      {tab === "write" ? (
        <textarea
          id={textareaId}
          rows={rows}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm leading-relaxed text-slate-900 shadow-2xs focus:border-blue-500 focus:outline-none"
        />
      ) : (
        <div className="min-h-[200px] rounded-md border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm leading-relaxed text-slate-800">
          {value.trim().length === 0 ? (
            <p className="italic text-slate-400">Nothing to preview yet.</p>
          ) : (
            <Markdown
              components={{
                h1: ({ children }) => (
                  <h1 className="mb-2 mt-3 text-lg font-bold text-slate-900 first:mt-0">
                    {children}
                  </h1>
                ),
                h2: ({ children }) => (
                  <h2 className="mb-1.5 mt-3 text-base font-semibold text-slate-900 first:mt-0">
                    {children}
                  </h2>
                ),
                h3: ({ children }) => (
                  <h3 className="mb-1 mt-2.5 text-sm font-semibold text-slate-900 first:mt-0">
                    {children}
                  </h3>
                ),
                p: ({ children }) => (
                  <p className="mb-2 last:mb-0">{children}</p>
                ),
                ul: ({ children }) => (
                  <ul className="mb-2 list-disc space-y-1 pl-5 last:mb-0">
                    {children}
                  </ul>
                ),
                ol: ({ children }) => (
                  <ol className="mb-2 list-decimal space-y-1 pl-5 last:mb-0">
                    {children}
                  </ol>
                ),
                li: ({ children }) => <li>{children}</li>,
                blockquote: ({ children }) => (
                  <blockquote className="mb-2 border-l-2 border-slate-300 pl-3 italic text-slate-600 last:mb-0">
                    {children}
                  </blockquote>
                ),
                code: ({ children, className }) => {
                  const isBlock = Boolean(className?.includes("language-"));
                  if (isBlock) {
                    return (
                      <code className="block overflow-x-auto rounded bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100">
                        {children}
                      </code>
                    );
                  }
                  return (
                    <code className="rounded bg-slate-200/70 px-1 py-0.5 font-mono text-xs text-slate-900">
                      {children}
                    </code>
                  );
                },
                pre: ({ children }) => (
                  <pre className="mb-2 overflow-x-auto rounded bg-slate-900 p-3 font-mono text-xs text-slate-100 last:mb-0">
                    {children}
                  </pre>
                ),
                a: ({ href, children }) => (
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="text-blue-600 underline hover:text-blue-800"
                  >
                    {children}
                  </a>
                ),
              }}
            >
              {value}
            </Markdown>
          )}
        </div>
      )}
    </div>
  );
}
