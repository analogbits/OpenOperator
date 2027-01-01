import { useState } from 'react';
import { ChevronDown, ChevronUp, Terminal, Trash2 } from 'lucide-react';
import type { LogEntry } from '../lib/operator';

interface ActivityLogProps {
  entries: LogEntry[];
  onClear: () => void;
}

export function ActivityLog({ entries, onClear }: ActivityLogProps) {
  const [expanded, setExpanded] = useState(false);
  const latest = entries[0];

  return (
    <section className="card" style={{ padding: '0.75rem 1.1rem' }}>
      <div className="row" style={{ justifyContent: 'space-between', cursor: 'pointer' }} onClick={() => setExpanded((e) => !e)}>
        <div className="row" style={{ gap: '0.55rem', minWidth: 0, flex: 1 }}>
          <Terminal size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          <span style={{ fontSize: '0.84rem', fontWeight: 600 }}>Activity Log</span>
          {latest && !expanded && (
            <span
              className="muted mono"
              style={{
                fontSize: '0.75rem',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {latest.timestamp} · {latest.message}
            </span>
          )}
          {entries.length > 0 && <span className="badge mono">{entries.length}</span>}
        </div>
        <div className="row" onClick={(e) => e.stopPropagation()}>
          {expanded && (
            <button
              onClick={onClear}
              disabled={entries.length === 0}
              style={{ padding: '0.26rem 0.55rem', fontSize: '0.75rem' }}
            >
              <Trash2 size={12} />
              Clear
            </button>
          )}
          <button
            onClick={() => setExpanded((e) => !e)}
            style={{ padding: '0.26rem 0.55rem', fontSize: '0.75rem' }}
          >
            {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            {expanded ? 'Hide' : 'Show'}
          </button>
        </div>
      </div>

      {expanded && (
        <div style={{ marginTop: '0.7rem' }}>
          {entries.length === 0 ? (
            <div className="muted" style={{ fontSize: '0.8rem' }}>
              Ready. Connect a GB Operator (or choose Simulate) to begin.
            </div>
          ) : (
            <div className="log-list">
              {entries.map((entry) => (
                <div className={`log-item ${entry.level}`} key={entry.id}>
                  <span>{entry.timestamp}</span>
                  <span>
                    {entry.message}
                    {entry.detail ? ` — ${entry.detail}` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
