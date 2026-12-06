"use client";

import { Bot, LoaderCircle, MessageCircle, Send, Sparkles, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { useI18n } from "@/components/I18nProvider";
import { ApiError, isAbortError } from "@/lib/api";
import {
  getAssistantStatus,
  sendAssistantMessage,
  type AssistantServiceTier,
} from "@/services/analytics";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

type Availability = "checking" | "ready" | "unavailable" | "error";

export function AssistantChat() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [availability, setAvailability] = useState<Availability>("checking");
  const [serviceTier, setServiceTier] = useState<AssistantServiceTier>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    const controller = new AbortController();
    setAvailability("checking");
    getAssistantStatus(controller.signal)
      .then(({ available, service_tier }) => {
        setServiceTier(service_tier);
        setAvailability(available ? "ready" : "unavailable");
      })
      .catch((reason: unknown) => {
        if (!isAbortError(reason)) setAvailability("error");
      });

    return () => controller.abort();
  }, [open, retryCount]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = message.trim();
    if (!trimmed || availability !== "ready" || sending) return;

    setMessages((current) => [...current, { role: "user", content: trimmed }]);
    setMessage("");
    setError(null);
    setSending(true);

    try {
      const { reply } = await sendAssistantMessage(trimmed);
      setMessages((current) => [...current, { role: "assistant", content: reply }]);
    } catch (reason) {
      setError(
        reason instanceof ApiError && reason.status === 400
          ? t("assistant.privacyRejected")
          : t("assistant.sendFailed"),
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed bottom-5 right-5 z-40">
      {open ? (
        <section
          id="registry-assistant-panel"
          aria-label={t("assistant.title")}
          className="mb-3 flex max-h-[min(34rem,calc(100dvh-7rem))] w-[min(23rem,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/15"
        >
          <header className="flex items-center justify-between bg-slate-900 px-4 py-3 text-white">
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-600">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-sm font-semibold">{t("assistant.title")}</h2>
                <p className="text-xs text-slate-300">{t("assistant.subtitle")}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t("assistant.close")}
              className="rounded-lg p-2 text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </header>

          <p className="border-b border-amber-100 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
            {t(
              serviceTier === "free"
                ? "assistant.freeTierPrivacyNotice"
                : serviceTier === "paid"
                  ? "assistant.paidTierPrivacyNotice"
                  : "assistant.genericPrivacyNotice",
            )}
          </p>

          {availability === "checking" ? (
            <div className="flex items-center justify-center gap-2 p-8 text-sm text-slate-500">
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              {t("assistant.checking")}
            </div>
          ) : availability === "unavailable" ? (
            <p className="p-5 text-sm text-slate-600" role="status">
              {t("assistant.unavailable")}
            </p>
          ) : availability === "error" ? (
            <div className="p-5 text-sm text-slate-600" role="alert">
              <p>{t("assistant.statusFailed")}</p>
              <button
                type="button"
                onClick={() => setRetryCount((count) => count + 1)}
                className="mt-3 font-semibold text-rose-700 hover:text-rose-800"
              >
                {t("assistant.retry")}
              </button>
            </div>
          ) : (
            <>
              <div
                className="min-h-36 flex-1 space-y-3 overflow-y-auto p-4"
                role="log"
                aria-live="polite"
                aria-relevant="additions text"
              >
                {messages.length === 0 ? (
                  <div className="flex gap-2 text-sm text-slate-600">
                    <Bot className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                    <p>{t("assistant.welcome")}</p>
                  </div>
                ) : (
                  messages.map((entry, index) => (
                    <p
                      key={`${entry.role}-${index}`}
                      className={`max-w-[90%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm ${
                        entry.role === "user"
                          ? "ml-auto bg-rose-600 text-white"
                          : "bg-slate-100 text-slate-800"
                      }`}
                    >
                      {entry.content}
                    </p>
                  ))
                )}
                {sending ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500" role="status">
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    {t("assistant.sending")}
                  </div>
                ) : null}
                {error ? (
                  <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700" role="alert">
                    {error}
                  </p>
                ) : null}
              </div>

              <form onSubmit={handleSubmit} className="border-t border-slate-200 p-3">
                <label htmlFor="assistant-message" className="sr-only">
                  {t("assistant.inputLabel")}
                </label>
                <div className="flex items-end gap-2">
                  <textarea
                    id="assistant-message"
                    rows={2}
                    maxLength={500}
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    placeholder={t("assistant.placeholder")}
                    disabled={sending}
                    className="min-h-11 flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-100 disabled:bg-slate-50"
                  />
                  <button
                    type="submit"
                    disabled={sending || !message.trim()}
                    aria-label={t("assistant.send")}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {sending ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                <p className="mt-1 text-right text-[11px] text-slate-400">
                  {message.length}/500
                </p>
              </form>
            </>
          )}
        </section>
      ) : null}

      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-controls={open ? "registry-assistant-panel" : undefined}
        aria-label={open ? t("assistant.close") : t("assistant.open")}
        className="ml-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg shadow-rose-900/20 transition hover:bg-rose-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
      >
        {open ? (
          <X className="h-5 w-5" aria-hidden="true" />
        ) : (
          <MessageCircle className="h-5 w-5" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
