import { Pencil, Trash2 } from 'lucide-react';
import { services } from './catalog';
import type { Connection } from './types';

export default function SavedConnections({ connections, busy, onTest, onEdit, onBrowse, onDelete }: {
  connections: Connection[];
  busy: boolean;
  onTest: (connection: Connection) => Promise<void>;
  onEdit: (connection: Connection) => void;
  onBrowse: (connection: Connection) => void;
  onDelete: (connection: Connection) => void;
}) {
  return <>
    {!!connections.length && (
      <div className="saved-connections">
        {connections.map((c) => (
          <div className="saved-connection" key={c.id}>
            <div className={`service-mark ${c.type}`}>
              {services.find((s) => s.id === c.type)?.letters || "S"}
            </div>
            <div className="connection-title">
              <h3>{c.name}</h3>
              <p>{c.shared && 'Shared with you · '}{c.summary || c.type}</p>
            </div>
            <div className="connection-actions">
              {!c.shared && <>
              <button
                className="button small ghost"
                disabled={busy}
                onClick={() =>
                  onTest(c)
                }
              >
                Test
              </button>
              <button
                className="icon-button"
                disabled={busy}
                aria-label={`Edit ${c.name}`}
                onClick={() => onEdit(c)}
              >
                <Pencil size={18} />
              </button>
              </>}
              <button className="button small" onClick={() => onBrowse(c)}>
                Browse
              </button>
              {!c.shared && <button
                className="icon-button danger"
                aria-label={`Remove ${c.name}`}
                onClick={() => onDelete(c)}
              >
                <Trash2 size={18} />
              </button>}
            </div>
          </div>
        ))}
      </div>
    )}
  </>;
}
