/**
 * OpenInThebird — tiny, reusable button that drops the user into thebird
 * with a prefilled fx prompt about one entity (a service, asset, character,
 * island, anything with a stable id).
 *
 * The idea: every row in every dash table that names a real thing should
 * have one of these. The agent surface is one click away, the context the
 * user cares about is already in the prompt — no copy-paste between tabs.
 *
 * thebird reads ?run=<cmd> on load and runs each occurrence in order
 * (see thebird's README "Query parameters"). We pass a single fx ask with
 * the entity baked in, URL-encoded.
 *
 * Usage:
 *   <OpenInThebird prompt={`inspect service ${svc.key}`} />
 *   <OpenInThebird label="Ask fx" prompt={`describe asset ${key}`} />
 */
import { Terminal } from "lucide-react";

const THEBIRD_HOST = import.meta.env.VITE_THEBIRD_URL || "https://thebird.grudge-studio.com";

export interface OpenInThebirdProps {
  /** The fx prompt to run on load. Wrapped in `fx ask "<prompt>"` automatically. */
  prompt: string;
  /** Visible label. Defaults to "Open in thebird". */
  label?: string;
  /** Small icon-only variant for tight table cells. */
  compact?: boolean;
  /** Extra class names to merge. */
  className?: string;
}

export default function OpenInThebird({
  prompt,
  label = "Open in thebird",
  compact = false,
  className = "",
}: OpenInThebirdProps) {
  // fx expects a quoted argument; quote-escape the prompt so embedded quotes survive.
  const fxCmd = `fx ask "${prompt.replace(/"/g, '\\"')}"`;
  const href = `${THEBIRD_HOST}/?run=${encodeURIComponent(fxCmd)}`;

  if (compact) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={label}
        className={`inline-flex items-center justify-center p-1 rounded hover:bg-accent text-muted-foreground hover:text-primary ${className}`}
      >
        <Terminal size={14} />
      </a>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs text-muted-foreground hover:text-primary hover:bg-accent border border-border/60 ${className}`}
    >
      <Terminal size={12} />
      {label}
    </a>
  );
}
