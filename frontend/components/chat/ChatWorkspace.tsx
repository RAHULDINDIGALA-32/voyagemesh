"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { CompassMark } from "@/components/brand/CompassMark";
import { Composer } from "@/components/chat/Composer";
import { HitlCard } from "@/components/chat/HitlCard";
import { PlanFeedback } from "@/components/chat/PlanFeedback";
import { RichText } from "@/components/ui/RichText";
import { asTripPayload, streamFollowUp, streamTrip } from "@/lib/api/sse";
import { ApiError } from "@/lib/api/client";
import { cancelTrip, getConversation, getTrip } from "@/lib/api/trips";
import { useAccessToken } from "@/lib/hooks/useAccessToken";
import { pickGreeting } from "@/lib/studio/greetings";
import type { ChatMessage, TripPayload } from "@/types/trip";

const STAGE_LABELS: Record<string, string> = {
  input_guardrail: "Input guardrails",
  supervisor_agent: "Supervisor",
  constraint_gate: "Constraint check",
  flight_agent: "Flight research",
  hotel_agent: "Hotel research",
  weather_agent: "Weather research",
  budget_agent: "Budget analysis",
  itinerary_agent: "Itinerary planning",
  budget_decision_gate: "Budget review",
  final_review_gate: "Itinerary review",
  final_agent: "Preparing your Voyage",
  output_guardrail: "Final checks",
};

function agentLabel(node: string) {
  return STAGE_LABELS[node] ?? node.replaceAll("_", " ");
}

export function ChatWorkspace({ conversationId }: { conversationId?: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { token, ready, fullName } = useAccessToken();
  const [localMessages, setLocalMessages] = useState<ChatMessage[]>([]);
  const [progress, setProgress] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [livePayload, setLivePayload] = useState<TripPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hitlSubmitted, setHitlSubmitted] = useState(false);
  const [progressNotice, setProgressNotice] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const activeThreadRef = useRef<string | null>(null);

  const baselineIdsRef = useRef<Set<string>>(new Set());


  const conversation = useQuery({
    queryKey: ["conversation", conversationId, token],
    queryFn: () => getConversation(token!, conversationId!),
    enabled: Boolean(token && conversationId),
  });

  const threadId = conversation.data?.thread_id ?? livePayload?.thread_id;

  const trip = useQuery({
    queryKey: ["trip", threadId, token],
    queryFn: () => getTrip(token!, threadId!),
    enabled: Boolean(token && threadId),
  });


  useEffect(() => {
    const reset = window.setTimeout(() => {
      setLocalMessages([]);
      setLivePayload(null);
      setProgress([]);
      setError(null);
      setHitlSubmitted(false);
      setProgressNotice(null);
    }, 0);
    return () => window.clearTimeout(reset);
  }, [conversationId]);

  const messages = useMemo(() => {
    const persisted = conversation.data?.messages ?? [];
    // Local HITL/final messages are added before the persistence refresh
    // completes. Match by role and content so the subsequent server refresh
    // replaces the optimistic copy instead of rendering it twice.
    const seen = new Set(persisted.map((item) => `${item.role}:${item.content}`));
    const extras = localMessages.filter((item) => !seen.has(`${item.role}:${item.content}`));
    return [...persisted, ...extras];
  }, [conversation.data?.messages, localMessages]);

  const payload = livePayload ?? trip.data ?? null;
  //const document = payload ? asTripDocument(payload) : null;
  //const weatherLine = [document?.weather?.metric, document?.weather?.summary]
  //.filter((part) => part?.trim())
  //.join(" · ");
  const interventionPending =
    payload?.human_intervention?.status === "pending" && !hitlSubmitted;
  const interventionResuming = payload?.status === "resuming";
  const greeting = useMemo(() => pickGreeting(fullName), [fullName]);
  const isFresh = !conversationId && messages.length === 0 && !busy;

   const lastAnswerId = useMemo(() => {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.role === "assistant" && m.kind !== "hitl" && m.kind !== "hitl_action") return m.id;
  }
  return null;
}, [messages]);

const showPlanLink =
  !busy && !interventionPending && !interventionResuming &&
  Boolean(payload?.thread_id) && payload?.status !== "blocked";
const planComplete = payload?.status === "completed";

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, progress, busy]);

  async function dispatch(query: string) {
    if (!token) return;
    setBusy(true);
    setError(null);
    setProgress([]);
    setProgressNotice(null);
    const controller = new AbortController();
    controllerRef.current = controller;
    activeThreadRef.current = threadId ?? null;
    setLocalMessages((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        conversation_id: conversationId ?? "pending",
        role: "user",
        content: query,
        kind: "user",
        created_at: new Date().toISOString(),
      },
    ]);
    let createdConversationId: string | undefined;

    try {
      const handle = (event: { event: string; data: Record<string, unknown> }) => {
        if (event.event === "started") {
          setProgress(["input_guardrail"]);
        }
        if (event.event === "progress" && typeof event.data.node === "string") {
          const node = event.data.node as string;
          setProgress((current) =>
            current[current.length - 1] === node ? current : [...current, node],
          );
        }
        if (typeof event.data.thread_id === "string") {
          activeThreadRef.current = event.data.thread_id;
        }
        if (event.event === "completed" || event.event === "awaiting_human") {
          const next = asTripPayload(event.data);
          if (!conversationId && typeof next.conversation_id === "string") {
            createdConversationId = next.conversation_id;
          }
          setLivePayload(next);
          if (next.answer) {
            setLocalMessages((current) => [
              ...current,
              {
                id: crypto.randomUUID(),
                conversation_id: next.conversation_id ?? conversationId ?? "pending",
                role: "assistant",
                content: next.answer ?? "",
                kind: "assistant",
                created_at: new Date().toISOString(),
              },
            ]);
          } else if (next.human_intervention?.question) {
            setLocalMessages((current) => [
              ...current,
              {
                id: crypto.randomUUID(),
                conversation_id: next.conversation_id ?? conversationId ?? "pending",
                role: "assistant",
                content: next.human_intervention?.question ?? "",
                kind: "hitl",
                created_at: new Date().toISOString(),
              },
            ]);
          }
        }
        if (event.event === "error") {
          setError(String(event.data.detail ?? "Planning failed"));
        }
      };

      if (!threadId) {
        await streamTrip(token, query, handle, controller.signal);
      } else {
        await streamFollowUp(token, threadId, query, handle, controller.signal);
      }
      await queryClient.invalidateQueries({ queryKey: ["conversations"] });
      await queryClient.invalidateQueries({ queryKey: ["conversation"] });
      await queryClient.invalidateQueries({ queryKey: ["trip"] });
      await queryClient.invalidateQueries({ queryKey: ["trips"] });
      if (createdConversationId) {
        router.replace(`/app/c/${createdConversationId}`);
      }
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") {
        setError("Planning stopped by user.");
      } else {
        if (caught instanceof ApiError && caught.scope === "user_daily") {
          setError("You've used today's planning allowance. It resets at midnight UTC.");
        } else if (caught instanceof ApiError && caught.scope === "user_active") {
          setError("You already have a voyage being planned. Please wait for it to finish.");
        } else if (caught instanceof ApiError && caught.scope === "global") {
          setError("Voyage planning is busy right now. Please retry shortly.");
        } else if (caught instanceof ApiError && caught.scope === "ip") {
          setError("Too many requests from this connection. Please retry shortly.");
        } else {
          setError(caught instanceof Error ? caught.message : "Unable to dispatch");
        }
      }
    } finally {
      controllerRef.current = null;
      setBusy(false);
    }
  }

  async function abortSubmission() {
    const controller = controllerRef.current;
    const activeThread = activeThreadRef.current;
    if (!controller) return;
    controller.abort();
    setError("Planning stopped by user.");
    if (token && activeThread) {
      try {
        const stopped = await cancelTrip(token, activeThread);
        setLivePayload(stopped);
        await queryClient.invalidateQueries({ queryKey: ["conversations"] });
        await queryClient.invalidateQueries({ queryKey: ["trips"] });
        if (!conversationId && stopped.conversation_id) {
          router.replace(`/app/c/${stopped.conversation_id}`);
        }
      } catch {
        // The local abort message remains useful if the connection was already closed.
      }
    }
  }

  if (!ready) return null;


  
function getPersistedMessages(): ChatMessage[] {
  const entries = queryClient.getQueriesData<{ messages?: ChatMessage[] }>({
    queryKey: ["conversation"],
  });
  return entries.flatMap(([, data]) => data?.messages ?? []);
}

  async function refreshAfterCompletion(next: TripPayload) {
  // If the workflow paused again (e.g. regenerate -> new review), there is no final answer to wait for.
  if (next.human_intervention?.status === "pending") {
    await Promise.all(
      ["conversations", "conversation", "trip", "trips"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
    return;
  }

  for (let attempt = 0; attempt < 12; attempt += 1) {
    await Promise.all(
      ["conversations", "trip", "trips"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
    await queryClient.refetchQueries({ queryKey: ["conversation"] });

    const hasFinalAnswer = getPersistedMessages().some(
      (m) =>
        m.role === "assistant" &&
        m.kind !== "hitl" &&
        m.kind !== "hitl_action" &&
        !baselineIdsRef.current.has(m.id), // must be NEW since the action was submitted
    );
    if (hasFinalAnswer) return;

    await new Promise((r) => window.setTimeout(r, 1000));
  }
}

  async function handleHitlResolved(next: TripPayload, action?: string) {
  setLivePayload(next);

  if (action) {
    // snapshot what is already persisted so we can detect the NEW final message later
    baselineIdsRef.current = new Set(getPersistedMessages().map((m) => m.id));

    setHitlSubmitted(true);
    setBusy(true);
    setProgress(["apply_human_response"]);
    const notice = `Decision recorded: ${action.replaceAll("_", " ").toUpperCase()}. Updating your Voyage Chart.`;
    setProgressNotice(notice);
    setLocalMessages((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        conversation_id: next.conversation_id ?? conversationId ?? "pending",
        role: "assistant",
        content: notice,
        kind: "hitl_action",
        created_at: new Date().toISOString(),
      },
    ]);
    return;
  }

  setHitlSubmitted(false);
  if (next.status === "resuming") {
    setBusy(true);
    return;
  }

  setProgressNotice(null);

  const finalText = next.answer || next.trip_document?.chat_message || "";
  setLocalMessages((current) => {
    const cleaned = current.filter((m) => m.kind !== "hitl_action");
    return finalText
      ? [
          ...cleaned,
          {
            id: crypto.randomUUID(),
            conversation_id: next.conversation_id ?? conversationId ?? "pending",
            role: "assistant",
            content: finalText,
            kind: "assistant",
            created_at: new Date().toISOString(),
          },
        ]
      : cleaned;
  });

  await refreshAfterCompletion(next);
}


  const composer = (
    <Composer
      variant={isFresh ? "hero" : "dock"}
      showSuggestions={isFresh}
      disabled={busy || interventionPending || interventionResuming}
      onAbort={busy ? () => void abortSubmission() : undefined}
      onSend={dispatch}
    />
  );
  
 

  return (
    <div className="flex h-full flex-col">
      {payload && !isFresh ? (
        <div className="flex items-center justify-between border-b border-rule px-6 py-3">
          <div>
            <p className="font-display text-lg">
              {conversation.data?.title ?? payload.title ?? "Untitled voyage"}
            </p>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-soft">
              {payload.trip_constraints?.destination || "Unplotted"} ·{" "}
              {payload.trip_constraints?.travel_dates || "Open Dates"}
            </p>
          </div>
          {payload.thread_id ? (
            <Link href={`/app/trips/${payload.thread_id}`} className="rounded-lg border border-brass/50 bg-paper-raised px-3 py-2 text-xs font-medium text-steel transition hover:border-brass hover:bg-paper">
              View trip plan <span aria-hidden="true">→</span>
            </Link>
          ) : null}
        </div>
      ) : null}

      {isFresh ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6">
          <div className="w-full max-w-2xl">
            <div className="mb-8 flex items-center justify-center gap-3">
              <CompassMark />
              <h1 className="text-center font-display text-[2.15rem] leading-tight tracking-tight">
                {greeting}
              </h1>
            </div>
            {composer}
          </div>
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8">
            <div className="mx-auto max-w-2xl">
              {messages.map((message) =>
                message.role === "user" ? (
                  <div key={message.id} className="mb-4 flex justify-end">
                    <p className="max-w-[80%] rounded-2xl bg-paper-raised px-3 py-2 text-sm leading-relaxed">
                      {message.content}
                    </p>
                  </div>
                ) : (
                  <div key={message.id} className="mb-6 max-w-[86%] text-sm leading-7">
                    <RichText text={message.content} />
                    {message.id === lastAnswerId && showPlanLink ? (
                      <>
                        <Link href={`/app/trips/${payload!.thread_id}`} className="mt-3 inline-flex items-center gap-1 rounded-lg border border-brass/50 bg-paper-raised px-3 py-2 text-xs font-medium text-steel hover:border-brass">
                          Open trip plan <span aria-hidden="true">→</span>
                        </Link>
                        {token && planComplete ? (
                          <PlanFeedback
                            token={token}
                            workflowId={payload!.thread_id}
                            submitted={Boolean(payload?.feedback_submitted)}
                          />
                        ) : null}
                      </>
                    ) : null}
                  </div>
                ),
              )}

              {busy ? (
                <div className="mt-5 flex items-center gap-3 px-1 py-1 text-sm text-ink-soft">
                  <CompassMark size={18} animated />
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="progress-shimmer font-mono text-[12px] tracking-[0.02em]">
                      {progressNotice ?? agentLabel(progress[progress.length - 1] ?? "Input Guardrail")}
                    </span>
                    {progressNotice ? (
                      <span className="truncate font-mono text-[12px] text-ink-soft">
                        {agentLabel(progress[progress.length - 1] ?? "Apply user response")}
                      </span>
                    ) : null}
                  </div>
                  <span className="flex items-center gap-1 text-brass" aria-hidden="true">
                    <span className="h-1 w-1 animate-pulse rounded-full bg-current" />
                    <span className="h-1 w-1 animate-pulse rounded-full bg-current [animation-delay:180ms]" />
                    <span className="h-1 w-1 animate-pulse rounded-full bg-current [animation-delay:360ms]" />
                  </span>
                  <span className="sr-only">Planning is in progress</span>
                </div>
              ) : null}

              {false && progress.length > 0 && busy ? (
                <p className="font-mono text-[11px] tracking-wide text-steel">
                  {progress.map(agentLabel).join(" → ")}
                </p>
              ) : null}

              {payload?.status === "blocked" ? (
                <div className="mt-4 border border-steel px-3 py-3 text-sm">{payload.answer}</div>
              ) : null}

              {interventionResuming && !progressNotice ? (
                <div className="mt-4 border border-brass/50 bg-paper-raised px-3 py-3 text-sm">
                  Applying your decision…
                </div>
              ) : null}

              {token && payload && interventionPending ? (
                <HitlCard
                  token={token}
                  payload={payload}
                  onResolved={async (next, action) => {
                    await handleHitlResolved(next, action);
                    if (action) {
                      // action submit: just refresh lists, completion sync happens later
                      await Promise.all(
                        ["conversations", "conversation", "trip", "trips"].map((key) =>
                          queryClient.invalidateQueries({ queryKey: [key] }),
                        ),
                      );
                    }
                  }}
                  onProgress={(stage) => setProgress([stage])}
                  onProcessingChange={(processing) => {
                    setBusy(processing);
                    if (!processing) setProgressNotice(null);
                  }}
                />
              ) : null}

              {error ? <p className="mt-4 text-sm text-danger">{error}</p> : null}
              <div ref={endRef} />
            </div>
          </div>
          <div className="mx-auto w-full max-w-2xl px-4 pb-5 pt-2">{composer}</div>
        </>
      )}
    </div>
  );
}
