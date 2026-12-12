import type { LlmRoleStatus } from "../../core/llm/types";

export interface LlmStatusBannerProps {
  status: LlmRoleStatus | null;
}

export function LlmStatusBanner({ status }: LlmStatusBannerProps) {
  if (!status || status.configured) {
    return null;
  }

  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-amber-950">
          Intake LLM is not configured
        </h3>
        <span className="rounded-full bg-amber-100 px-2 py-0.5 font-mono text-xs text-amber-900 ring-1 ring-amber-300">
          role: {status.role}
        </span>
      </div>
      {status.reason && (
        <p className="mt-1 text-xs text-amber-900">{status.reason}</p>
      )}
      <p className="mt-2 text-xs text-amber-900">
        Add a model and provider API key to your{" "}
        <code className="font-mono">.env</code> file and restart the API server:
      </p>
      <pre className="mt-2 overflow-x-auto rounded-md bg-slate-900 p-3 font-mono text-xs text-slate-100">
        {`LLM_MODEL_DEFAULT=anthropic:claude-sonnet-4-5
ANTHROPIC_API_KEY=sk-ant-...
# Or use OpenAI / Google / an OpenAI-compatible local server:
# LLM_MODEL_INTAKE=openai:gpt-4.1-mini
# OPENAI_API_KEY=sk-...`}
      </pre>
    </div>
  );
}
