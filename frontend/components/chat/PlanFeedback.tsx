"use client";

import { useState } from "react";
import { Send, ThumbsDown, ThumbsUp } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { submitFeedback } from "@/lib/api/trips";

export function PlanFeedback({
  token,
  workflowId,
  submitted = false,
}: {
  token: string;
  workflowId: string;
  submitted?: boolean;
}) {
  const [sent, setSent] = useState(false);
  const [comment, setComment] = useState("");
  const [selected, setSelected] = useState<"up" | "down" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(value: "up" | "down") {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await submitFeedback(token, workflowId, value, comment.trim() || undefined);
      setSent(true);
    } catch {
      setSelected(null);
      setError("Feedback could not be saved. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  function choose(value: "up" | "down") {
    if (submitting) return;
    setSelected(value);
    if (value === "up") void submit(value);
  }

  if (sent || submitted) return null;

  return (
    <div className="mt-4 max-w-sm border border-rule bg-paper-raised px-3 py-3 text-xs text-ink-soft">
      <p className="mb-2 font-medium text-ink">Was this plan useful?</p>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant={selected === "up" ? "brass" : "rule"}
          className="h-8 px-2.5 text-xs"
          aria-label="This plan was useful"
          aria-pressed={selected === "up"}
          onClick={() => choose("up")}
          disabled={submitting || selected === "down"}
        >
          <ThumbsUp size={15} strokeWidth={1.8} aria-hidden="true" />
          Helpful
        </Button>
        <Button
          type="button"
          variant={selected === "down" ? "brass" : "rule"}
          className="h-8 px-2.5 text-xs"
          aria-label="This plan needs improvement"
          aria-pressed={selected === "down"}
          onClick={() => choose("down")}
          disabled={submitting || selected === "up"}
        >
          <ThumbsDown size={15} strokeWidth={1.8} aria-hidden="true" />
          Needs work
        </Button>
      </div>
      {selected === "down" ? (
        <>
          <textarea
            className="mt-3 min-h-16 w-full resize-y border border-rule bg-paper px-2 py-1.5 text-xs text-ink outline-none transition-colors placeholder:text-ink-soft focus:border-brass"
            maxLength={500}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder="Optional: what should we improve?"
            aria-label="Feedback comment"
            disabled={submitting}
          />
          <Button
            type="button"
            variant="brass"
            className="mt-2 h-8 px-2.5 text-xs"
            onClick={() => void submit("down")}
            disabled={submitting}
          >
            <Send size={14} strokeWidth={1.8} aria-hidden="true" />
            Send feedback
          </Button>
        </>
      ) : null}
      {error ? <p className="mt-2 text-danger" role="alert">{error}</p> : null}
    </div>
  );
}
