import type { EvaluatorStatus, LlmRoleStatus } from "../../core/llm/types";

export interface LlmStatusBannerProps {
  status?: LlmRoleStatus | null;
  evaluator?: EvaluatorStatus | null;
  title?: string;
}

export function LlmStatusBanner({
  status,
  evaluator,
  title,
}: LlmStatusBannerProps) {
  const roleUnconfigured = Boolean(status && !status.configured);
  const evaluatorUnconfigured = Boolean(
    evaluator && evaluator.mode === "unconfigured",
  );

  if (!roleUnconfigured && !evaluatorUnconfigured) {
    return null;
  }

  const isGenerationMode = evaluator !== undefined || status?.role === "draft";

  const heading =
    title ??
    (isGenerationMode
      ? roleUnconfigured && evaluatorUnconfigured
        ? "Draft LLM and Evaluator are not configured"
        : roleUnconfigured
          ? "Draft LLM is not configured"
          : "CV Evaluator is not configured"
      : "Intake LLM is not configured");

  const envExample = isGenerationMode
    ? `# 1. Draft model (for drafting & revising CVs):
LLM_MODEL_DRAFT=anthropic:claude-sonnet-4-5
ANTHROPIC_API_KEY=sk-ant-...

# 2. Evaluator — Decision Model (fast, calibrated noul probabilities):
LLM_MODEL_DECISION=google-decisions:gemini-decision-1
GOOGLE_GENERATIVE_AI_API_KEY=...
# Or TypeSafe Jev:
# LLM_MODEL_DECISION=typesafe:typesafe/jev-1.14
# TYPESAFE_API_KEY=...
# Or fallback to a generative judge model when LLM_MODEL_DECISION is unset:
# LLM_MODEL_JUDGE=anthropic:claude-haiku-4-5`
    : `LLM_MODEL_DEFAULT=anthropic:claude-sonnet-4-5
ANTHROPIC_API_KEY=sk-ant-...
# Or use OpenAI / Google / an OpenAI-compatible local server:
# LLM_MODEL_INTAKE=openai:gpt-4.1-mini
# OPENAI_API_KEY=sk-...`;

  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-amber-950">{heading}</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {roleUnconfigured && status && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 font-mono text-xs text-amber-900 ring-1 ring-amber-300">
              role: {status.role}
            </span>
          )}
          {evaluatorUnconfigured && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 font-mono text-xs text-amber-900 ring-1 ring-amber-300">
              evaluator: unconfigured
            </span>
          )}
        </div>
      </div>
      {roleUnconfigured && status?.reason && (
        <p className="mt-1 text-xs text-amber-900">
          {isGenerationMode ? `Draft: ${status.reason}` : status.reason}
        </p>
      )}
      {evaluatorUnconfigured && evaluator?.reason && (
        <p className="mt-1 text-xs text-amber-900">
          Evaluator: {evaluator.reason}
        </p>
      )}
      <p className="mt-2 text-xs text-amber-900">
        Add a model and provider API key to your{" "}
        <code className="font-mono">.env</code> file and restart the API server:
      </p>
      <pre className="mt-2 overflow-x-auto rounded-md bg-slate-900 p-3 font-mono text-xs text-slate-100">
        {envExample}
      </pre>
    </div>
  );
}
