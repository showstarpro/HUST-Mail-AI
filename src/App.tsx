import { useMemo, useState } from 'react';
import { Search, ShieldCheck } from 'lucide-react';
import { ToolRow } from './components/ToolRow';
import { ENV_KEYS_SPEC, TOOL_CATALOG, type ToolCategory } from './server/toolCatalog';

type FilterOption = 'All' | ToolCategory;

const FILTER_OPTIONS: FilterOption[] = ['All', 'Read', 'Compose', 'Manage', 'Folders'];

type HealthState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; status: string }
  | { kind: 'error'; message: string };

export default function App() {
  const [category, setCategory] = useState<FilterOption>('All');
  const [query, setQuery] = useState('');
  const [expandedTool, setExpandedTool] = useState<string | null>('search_emails');
  const [health, setHealth] = useState<HealthState>({ kind: 'idle' });

  const filteredTools = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return TOOL_CATALOG.filter((tool) => {
      if (category !== 'All' && tool.category !== category) {
        return false;
      }
      if (!normalized) return true;
      return (
        tool.name.toLowerCase().includes(normalized) ||
        tool.summary.toLowerCase().includes(normalized) ||
        tool.safety.toLowerCase().includes(normalized) ||
        tool.parameters.some((p) => p.toLowerCase().includes(normalized))
      );
    });
  }, [category, query]);

  const confirmationCount = useMemo(
    () =>
      TOOL_CATALOG.filter(
        (t) => t.safety === 'confirm_send=true' || t.safety === 'confirm_delete=true',
      ).length,
    [],
  );

  async function handleCheckHealth() {
    setHealth({ kind: 'loading' });
    try {
      const response = await fetch('/health', { cache: 'no-store' });
      if (!response.ok) {
        setHealth({ kind: 'error', message: `Health check returned HTTP ${response.status}.` });
        return;
      }
      const payload = (await response.json()) as { status?: string };
      if (payload.status === 'ok') {
        setHealth({ kind: 'ok', status: 'ok' });
      } else {
        setHealth({ kind: 'error', message: 'Unexpected health response.' });
      }
    } catch {
      setHealth({ kind: 'error', message: 'Unable to reach /health endpoint.' });
    }
  }

  function handleToggleTool(name: string) {
    setExpandedTool((prev) => (prev === name ? null : name));
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <a
            href="#overview"
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
          >
            HUST Mail AI
          </a>

          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <a
              href="#overview"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 hover:underline underline-offset-4"
            >
              Overview
            </a>
            <a
              href="#tools"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 hover:underline underline-offset-4"
            >
              Tools
            </a>
            <a
              href="#safety"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 hover:underline underline-offset-4"
            >
              Safety
            </a>
            <a
              href="#environment"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 hover:underline underline-offset-4"
            >
              Environment
            </a>
          </nav>

          <button
            type="button"
            onClick={handleCheckHealth}
            disabled={health.kind === 'loading'}
            className="rounded-md bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#162C49] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] focus-visible:ring-offset-2"
          >
            {health.kind === 'loading' ? 'Checking...' : 'Check Health'}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-10 space-y-12">
        <section id="overview" className="scroll-mt-24">
          <div className="max-w-3xl">
            <p className="text-xs font-medium text-slate-500">
              Private MCP Service · Streamable HTTP · On-demand TLS
            </p>
            <h1 className="mt-2 font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
              Private mailbox bridge for HUST IMAP and SMTP
            </h1>
            <p className="mt-3 text-base leading-relaxed text-slate-600">
              Exposes 17 scoped mail tools at <code className="font-mono text-sm text-slate-900">/mcp</code>{' '}
              protected by Auth0 access tokens and per-tool permissions. Connects directly to HUST mail servers
              on demand with no background polling, no stored email copies, and no browser access to
              credentials or message content.
            </p>
          </div>

          <div
            aria-live="polite"
            className="mt-6 grid grid-cols-2 lg:grid-cols-4 border border-slate-200 bg-white divide-y lg:divide-y-0 lg:divide-x divide-slate-200 rounded-md"
          >
            <div className="p-4">
              <div className="text-xs text-slate-500">MCP Endpoint</div>
              <div className="mt-1 font-mono text-sm font-medium text-slate-900">POST /mcp</div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500">Registered Tools</div>
              <div className="mt-1 font-mono text-sm font-medium text-slate-900 tabular-nums">
                {TOOL_CATALOG.length} tools
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500">Confirmation Gates</div>
              <div className="mt-1 font-mono text-sm font-medium text-slate-900 tabular-nums">
                {confirmationCount} guarded actions
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500">Service Health</div>
              <div className="mt-1 font-mono text-sm font-medium text-slate-900">
                {health.kind === 'idle' && 'GET /health'}
                {health.kind === 'loading' && 'Checking /health'}
                {health.kind === 'ok' && (
                  <span className="text-emerald-700">status: {health.status}</span>
                )}
                {health.kind === 'error' && (
                  <span className="text-rose-700">{health.message}</span>
                )}
              </div>
            </div>
          </div>
        </section>

        <section id="tools" className="scroll-mt-24 space-y-4">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="min-w-0">
              <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
                MCP tool reference
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Inspect parameters, safety gates, and UIDVALIDITY rules.
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div
                role="tablist"
                aria-label="Filter tools by category"
                className="inline-flex items-center gap-1 rounded-md bg-slate-200/70 p-1 overflow-x-auto"
              >
                {FILTER_OPTIONS.map((option) => {
                  const active = category === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setCategory(option)}
                      className={`rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>

              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <label htmlFor="tool-search" className="sr-only">
                  Search tools
                </label>
                <input
                  id="tool-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter tools..."
                  className="w-full sm:w-56 rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>
            </div>
          </div>

          <div className="text-xs text-slate-500 tabular-nums">
            Showing {filteredTools.length} of {TOOL_CATALOG.length} tools
          </div>

          <div className="overflow-hidden rounded-md border border-slate-200 bg-white">
            <div className="hidden md:grid md:grid-cols-[minmax(205px,1.05fr)_76px_146px_94px_minmax(280px,2fr)_20px] gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-medium text-slate-500">
              <span>Tool Name</span>
              <span>Category</span>
              <span>Safety Gate</span>
              <span>Identifier</span>
              <span>Behavior</span>
              <span aria-hidden="true" />
            </div>

            {filteredTools.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <p className="text-sm text-slate-600">No tools match your current filter.</p>
                <button
                  type="button"
                  onClick={() => {
                    setCategory('All');
                    setQuery('');
                  }}
                  className="mt-3 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              filteredTools.map((tool) => (
                <ToolRow
                  key={tool.name}
                  tool={tool}
                  expanded={expandedTool === tool.name}
                  onToggle={handleToggleTool}
                />
              ))
            )}
          </div>
        </section>

        <section id="safety" className="scroll-mt-24 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#1E3A5F]" aria-hidden="true" />
            <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
              Security and confirmation boundaries
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 border border-slate-200 bg-white divide-y md:divide-y-0 md:divide-x divide-slate-200 rounded-md">
            <div className="p-5 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">01. Preview before send</h3>
              <p className="text-sm leading-relaxed text-slate-600">
                Both <code className="font-mono text-xs text-slate-900">send_email</code> and{' '}
                <code className="font-mono text-xs text-slate-900">reply_email</code> return a preview
                without opening SMTP unless <code className="font-mono text-xs text-slate-900">confirm_send</code>{' '}
                is explicitly <code className="font-mono text-xs text-slate-900">true</code>.
                Use <code className="font-mono text-xs text-slate-900">create_draft</code> whenever review is preferred.
              </p>
            </div>
            <div className="p-5 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">02. UIDVALIDITY verification</h3>
              <p className="text-sm leading-relaxed text-slate-600">
                Searches return IMAP UIDs alongside the folder{' '}
                <code className="font-mono text-xs text-slate-900">uidValidity</code> value. Pass it back on
                read, reply, flag, move, copy, or delete calls so stale identifiers fail safely instead
                of targeting the wrong message.
              </p>
            </div>
            <div className="p-5 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">03. Auth0 access control</h3>
              <p className="text-sm leading-relaxed text-slate-600">
                Requests to <code className="font-mono text-xs text-slate-900">/mcp</code> require a signed
                access token for the configured account and client. Each tool checks the delegated scope
                before accessing the mailbox.
              </p>
            </div>
          </div>
        </section>

        <section id="environment" className="scroll-mt-24 space-y-4">
          <div>
            <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
              Server environment variables
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Set values on the server. OAuth discovery publishes the issuer and resource. Never put mail credentials in the frontend.
            </p>
          </div>

          <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="px-4 py-2.5">Variable</th>
                  <th className="px-4 py-2.5">Default</th>
                  <th className="px-4 py-2.5">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {ENV_KEYS_SPEC.map((item) => (
                  <tr key={item.key}>
                    <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                      {item.key}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                      {item.defaultValue}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{item.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      <footer className="mt-12 border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-6 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <span>HUST Mail AI · Private Streamable HTTP MCP Server</span>
          <span>TLS IMAP 993 · TLS SMTP 465 · Zero persistent mailbox storage</span>
        </div>
      </footer>
    </div>
  );
}
