import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Bot,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Maximize2,
  Minimize2,
  RotateCcw,
  Send,
  Sparkles,
  Table2,
  X,
} from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { exportGenericDataset } from '../../lib/reportExport';
import { formatPHP } from '../../lib/productAssets';

interface AdminAiContextStats {
  inventory_items_fed: number;
  low_stock_count: number;
  out_of_stock_count: number;
  total_inventory_value: number;
  sales_records_fed: number;
  total_revenue: number;
  active_loans: number;
  ai_configured?: boolean;
}

interface GeneratedAiReport {
  title: string;
  subtitle: string;
  headers: string[];
  rows: string[][];
}

interface AdminAiChatResponse {
  reply: string;
  report: GeneratedAiReport | null;
  fallback: boolean;
  context_stats: AdminAiContextStats;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  report?: GeneratedAiReport | null;
  stats?: AdminAiContextStats;
  fallback?: boolean;
  timestamp: string;
}

const QUICK_PROMPTS = [
  {
    label: 'Low-Stock & Restock Report',
    prompt: 'Generate a low-stock and restock priority report across all 100 inventory items and explain which items need urgent replenishment.',
  },
  {
    label: 'Sales & Top Products Report',
    prompt: 'Generate a sales performance and top-selling products report, then explain our revenue drivers, payment methods, and gross profit margin.',
  },
  {
    label: 'Inventory Valuation by Category',
    prompt: 'Generate an inventory valuation report grouped by category from all inventory items and explain where our capital is concentrated.',
  },
  {
    label: 'Accounting & Loan Overview',
    prompt: 'Generate a cooperative financial summary covering sales, inventory value, verified share capital, active loans, and accounting tax classification, and explain the highlights.',
  },
];

function slugifyTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'admin-ai-report'
  );
}

function handleExportReport(report: GeneratedAiReport, format: 'xlsx' | 'csv' | 'pdf') {
  const rowObjects = report.rows.map((cells) => {
    const obj: Record<string, unknown> = {};
    report.headers.forEach((header, idx) => {
      obj[header] = cells[idx] ?? '';
    });
    return obj;
  });

  exportGenericDataset(
    report.title,
    `argivit-ai-${slugifyTitle(report.title)}`,
    report.headers,
    rowObjects,
    format,
    {
      subtitle: report.subtitle,
      includeSignature: true,
    }
  );
}

export function AdminAiChatbot() {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const contextQuery = useQuery({
    queryKey: ['admin-ai-context'],
    enabled: open,
    queryFn: async () => (await apiRequest<AdminAiContextStats>('/admin/ai/context')).data,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const chatMutation = useMutation({
    mutationFn: async (payload: { message: string; history: Array<{ role: 'user' | 'assistant'; content: string }> }) =>
      (
        await apiRequest<AdminAiChatResponse>('/admin/ai/chat', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      ).data,
    onSuccess: (data) => {
      setErrorBanner(null);
      setMessages((prev) => [
        ...prev,
        {
          id: `ai-${Date.now()}`,
          role: 'assistant',
          content: data.reply,
          report: data.report,
          stats: data.context_stats,
          fallback: data.fallback,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    },
    onError: (err) => {
      setErrorBanner(err instanceof ApiError ? err.message : 'Unable to reach Admin AI right now.');
    },
  });

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [open]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, chatMutation.isPending, open]);

  function sendMessage(rawText: string) {
    const text = rawText.trim();
    if (!text || chatMutation.isPending) return;

    const history = messages.slice(-8).map((m) => ({
      role: m.role,
      content: m.content.slice(0, 1500),
    }));

    setMessages((prev) => [
      ...prev,
      {
        id: `usr-${Date.now()}`,
        role: 'user',
        content: text,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
    setDraft('');
    setErrorBanner(null);
    chatMutation.mutate({ message: text, history });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    sendMessage(draft);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(draft);
    }
  }

  const latestStats =
    [...messages].reverse().find((m) => m.stats)?.stats ?? contextQuery.data;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open Admin AI Analyst Chatbot"
        className="fixed right-5 bottom-5 z-50 flex items-center gap-2.5 rounded-full bg-[#14532D] px-4 py-3 text-sm font-semibold text-white shadow-xl ring-2 ring-emerald-400/40 transition-all hover:scale-[1.02] hover:bg-[#166534] focus:outline-none focus:ring-4 focus:ring-emerald-500/30"
      >
        <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-white/15">
          <Sparkles className="h-4 w-4 text-emerald-200" />
          <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#14532D] bg-emerald-400" />
        </span>
        <span className="hidden sm:inline">Admin AI Analyst</span>
      </button>
    );
  }

  return (
    <section
      aria-label="Admin AI Analyst & Report Generator"
      className={`fixed right-3 bottom-3 z-50 flex flex-col overflow-hidden rounded-2xl border border-[#CBD5E1] bg-white shadow-2xl transition-all sm:right-5 sm:bottom-5 ${
        expanded
          ? 'h-[85vh] w-[min(780px,calc(100vw-1.5rem))]'
          : 'h-[min(650px,calc(100vh-1.5rem))] w-[min(460px,calc(100vw-1.5rem))]'
      }`}
    >
      {/* Header */}
      <header className="shrink-0 bg-gradient-to-r from-[#14532D] to-[#166534] px-4 py-3 text-white">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15">
              <Bot className="h-5 w-5 text-emerald-200" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-display text-sm font-bold leading-tight">
                Admin AI Analyst &amp; Reports
              </h2>
              <p className="truncate text-[11px] text-emerald-100/90">
                Full 1-by-1 Inventory &amp; Live Sales Intelligence
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setErrorBanner(null);
                }}
                title="Clear conversation"
                aria-label="Clear conversation"
                className="rounded-lg p-1.5 text-emerald-100 hover:bg-white/15 hover:text-white"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              title={expanded ? 'Compact size' : 'Expand panel'}
              aria-label={expanded ? 'Compact panel size' : 'Expand panel size'}
              className="hidden rounded-lg p-1.5 text-emerald-100 hover:bg-white/15 hover:text-white sm:inline-flex"
            >
              {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              title="Close Admin AI"
              aria-label="Close Admin AI"
              className="rounded-lg p-1.5 text-emerald-100 hover:bg-white/15 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Live Context Verification Strip */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 font-medium text-emerald-50">
            <Database className="h-3 w-3 text-emerald-300" />
            {latestStats
              ? `${latestStats.inventory_items_fed} SKUs Fed 1-by-1`
              : contextQuery.isLoading
              ? 'Loading inventory…'
              : 'All Inventory Fed'}
          </span>
          {latestStats && (
            <>
              <span className="inline-flex items-center rounded-full bg-white/15 px-2.5 py-0.5 font-medium text-emerald-50">
                {latestStats.sales_records_fed} Sales · {formatPHP(latestStats.total_revenue)}
              </span>
              {latestStats.low_stock_count + latestStats.out_of_stock_count > 0 && (
                <span className="inline-flex items-center rounded-full bg-amber-400/25 px-2.5 py-0.5 font-medium text-amber-100">
                  {latestStats.low_stock_count + latestStats.out_of_stock_count} Stock Alerts
                </span>
              )}
            </>
          )}
        </div>
      </header>

      {/* Chat Messages Area */}
      <div
        ref={scrollRef}
        className="flex-1 space-y-4 overflow-y-auto bg-[#F8FAFC] p-4"
      >
        {messages.length === 0 ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs leading-relaxed text-emerald-950">
              <p className="font-semibold text-[#14532D]">
                Welcome, Administrator!
              </p>
              <p className="mt-1 text-emerald-900">
                Every active inventory SKU is fed one-by-one along with live POS sales, margins, loans, share capital, and accounting settings. Ask me to analyze trends or generate exportable Excel, CSV, and PDF reports with explanations.
              </p>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-semibold tracking-wide text-[#64748B] uppercase">
                Quick Reports &amp; Insights
              </p>
              <div className="grid gap-2">
                {QUICK_PROMPTS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => sendMessage(item.prompt)}
                    className="flex items-start gap-2.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-left text-xs font-medium text-[#1E293B] shadow-xs transition-colors hover:border-emerald-300 hover:bg-emerald-50/50"
                  >
                    <Table2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#15803D]" />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[94%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-xs ${
                  msg.role === 'user'
                    ? 'rounded-br-sm bg-[#14532D] text-white'
                    : 'rounded-bl-sm border border-[#E2E8F0] bg-white text-[#0F172A]'
                }`}
              >
                <div className="whitespace-pre-line break-words">{msg.content}</div>

                {/* Embedded AI Generated Report Table + Export Actions */}
                {msg.report && msg.report.headers.length > 0 && (
                  <div className="mt-3 overflow-hidden rounded-xl border border-emerald-200 bg-[#F8FAF9]">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50/90 px-3 py-2">
                      <div className="min-w-0">
                        <div className="truncate font-display text-xs font-bold text-[#14532D]">
                          {msg.report.title}
                        </div>
                        <div className="truncate text-[10px] text-[#166534]">
                          {msg.report.subtitle} · {msg.report.rows.length} rows
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleExportReport(msg.report!, 'xlsx')}
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-1 text-[10px] font-semibold text-[#14532D] hover:bg-emerald-100"
                          title="Download Excel (.xlsx)"
                        >
                          <FileSpreadsheet className="h-3 w-3" />
                          <span>Excel</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportReport(msg.report!, 'csv')}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                          title="Download CSV"
                        >
                          <Download className="h-3 w-3" />
                          <span>CSV</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportReport(msg.report!, 'pdf')}
                          className="inline-flex items-center gap-1 rounded-md bg-[#15803D] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#166534]"
                          title="Download Official Signed PDF"
                        >
                          <FileText className="h-3 w-3" />
                          <span>PDF</span>
                        </button>
                      </div>
                    </div>

                    <div className="max-h-56 overflow-auto">
                      <table className="w-full border-collapse text-left text-[11px]">
                        <thead className="sticky top-0 bg-emerald-100/80 text-[#14532D]">
                          <tr>
                            {msg.report.headers.map((header, idx) => (
                              <th
                                key={`${header}-${idx}`}
                                className="whitespace-nowrap border-b border-emerald-200 px-2.5 py-1.5 font-semibold"
                              >
                                {header}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 bg-white">
                          {msg.report.rows.map((row, rIdx) => (
                            <tr key={rIdx} className="hover:bg-emerald-50/40">
                              {row.map((cell, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="whitespace-nowrap px-2.5 py-1.5 text-slate-700"
                                >
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {msg.stats && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-1.5 text-[10px] text-[#64748B]">
                    <span>Verified live feed: {msg.stats.inventory_items_fed} SKUs</span>
                    <span>•</span>
                    <span>{msg.stats.sales_records_fed} Sales</span>
                    {msg.fallback && (
                      <>
                        <span>•</span>
                        <span className="text-amber-700">Live DB Fallback</span>
                      </>
                    )}
                  </div>
                )}
              </div>
              <span className="mt-1 px-1 text-[10px] text-[#94A3B8]">{msg.timestamp}</span>
            </div>
          ))
        )}

        {chatMutation.isPending && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-white px-3.5 py-2.5 text-xs text-[#14532D] shadow-xs">
            <Loader2 className="h-4 w-4 animate-spin text-[#15803D]" />
            <span>Analyzing all inventory items &amp; live sales…</span>
          </div>
        )}

        {errorBanner && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {errorBanner}
          </div>
        )}
      </div>

      {/* Input Footer */}
      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-[#E2E8F0] bg-white p-3"
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={2}
            maxLength={1500}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={chatMutation.isPending}
            placeholder="Ask about any SKU, sales trend, or request a report to export…"
            className="max-h-28 min-h-[44px] flex-1 resize-none rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#15803D] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]/20"
          />
          <button
            type="submit"
            disabled={!draft.trim() || chatMutation.isPending}
            aria-label="Send message to Admin AI"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#15803D] text-white transition-colors hover:bg-[#166534] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#94A3B8]">
          <span>Admin-only · Enter to send, Shift+Enter for new line</span>
          <span>Reports export to Excel, CSV &amp; PDF</span>
        </div>
      </form>
    </section>
  );
}
