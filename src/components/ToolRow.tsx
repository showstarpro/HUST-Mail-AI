import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ToolSpec } from '../server/toolCatalog';

interface ToolRowProps {
  tool: ToolSpec;
  expanded: boolean;
  onToggle: (name: string) => void;
}

function safetyTextClass(safety: ToolSpec['safety']): string {
  if (safety === 'confirm_send=true' || safety === 'confirm_delete=true') {
    return 'text-amber-700 font-medium';
  }
  if (safety === 'Draft preferred') {
    return 'text-[#1E3A5F] font-medium';
  }
  return 'text-slate-600';
}

export function ToolRow({ tool, expanded, onToggle }: ToolRowProps) {
  const detailsId = `tool-details-${tool.name}`;

  return (
    <div className="border-b border-slate-200 last:border-b-0">
      <button
        type="button"
        onClick={() => onToggle(tool.name)}
        aria-expanded={expanded}
        aria-controls={detailsId}
        className="w-full px-4 py-3 text-left transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1E3A5F] flex flex-col gap-1.5 md:grid md:grid-cols-[minmax(205px,1.05fr)_76px_146px_94px_minmax(280px,2fr)_20px] md:items-center md:gap-3"
      >
        <span className="font-mono text-sm font-medium text-slate-900 truncate">{tool.name}</span>
        <span className="flex flex-wrap items-center gap-x-2 text-xs md:contents">
          <span className="text-slate-600">{tool.category}</span>
          <span className="text-slate-300 md:hidden" aria-hidden="true">·</span>
          <span className={`font-mono ${safetyTextClass(tool.safety)}`}>{tool.safety}</span>
          <span className="text-slate-300 md:hidden" aria-hidden="true">·</span>
          <span className="text-slate-600">
            {tool.usesUidValidity ? 'UIDVALIDITY' : 'Not scoped'}
          </span>
        </span>
        <span className="text-xs text-slate-600 md:truncate">{tool.summary}</span>
        <span className="hidden md:flex justify-end text-slate-400" aria-hidden="true">
          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </span>
      </button>

      {expanded && (
        <div
          id={detailsId}
          className="bg-slate-50/80 px-4 pb-4 pt-2 border-t border-slate-100 text-sm text-slate-700"
        >
          <p className="max-w-3xl leading-relaxed text-slate-700">{tool.summary}</p>
          <div className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-2 text-xs">
            <div>
              <span className="text-slate-500">Parameters: </span>
              {tool.parameters.length === 0 ? (
                <span className="font-mono text-slate-600">none</span>
              ) : (
                <span className="font-mono text-slate-900">{tool.parameters.join(', ')}</span>
              )}
            </div>
            <div>
              <span className="text-slate-500">Guard: </span>
              <span className={safetyTextClass(tool.safety)}>{tool.safety}</span>
            </div>
            <div>
              <span className="text-slate-500">Stale ID check: </span>
              <span className="text-slate-900">
                {tool.usesUidValidity ? 'Verifies UIDVALIDITY when supplied' : 'Folder-independent'}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
