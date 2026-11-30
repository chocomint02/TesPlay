import { lazy, Suspense, useEffect, useState } from "react";
const StremioConnectionDialog = lazy(() => import("./StremioConnectionDialog"));
import { ArrowUpRight, Cable, Smartphone } from 'lucide-react';
import { api, errorMessage } from "./api";
import { Busy } from "./components";
import type { Connection } from "./types";
import ConnectionServices from './ConnectionServices';
import SavedConnections from './SavedConnections';
import PhoneSetupDialog from './PhoneSetupDialog';
import RemoveConnectionDialog from './RemoveConnectionDialog';
export default function Connections({
  connections,
  onRefresh,
  onBrowse,
  initialType,
  onInitialUsed,
  preview,
  onSignIn,
  embedded = false,
}: {
  connections: Connection[];
  onRefresh: () => Promise<void>;
  onBrowse: (c: Connection) => void;
  initialType?: string;
  onInitialUsed: () => void;
  preview: boolean;
  onSignIn: () => void;
  embedded?: boolean;
}) {
  const [adding, setAdding] = useState<string | null>(initialType || null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [deleting, setDeleting] = useState<Connection | null>(null);
  const [editing, setEditing] = useState<Connection | null>(null);
  const [phoneSetup, setPhoneSetup] = useState(false);
  const [publicUrl, setPublicUrl] = useState(location.origin);
  useEffect(() => {
    if (preview) return;
    let dead = false;
    api<{ publicUrl?: string }>("/settings")
      .then((s) => {
        if (!dead && s.publicUrl) setPublicUrl(s.publicUrl.replace(/\/$/, ""));
      })
      .catch(() => {});
    return () => {
      dead = true;
    };
  }, [preview]);
  const phoneLink = `${publicUrl}/?view=connections&phone=1`;
  function beginAdd(type: string) {
    setEditing(null);
    setNotice('');
    setError('');
    setAdding(type);
  }
  function editConnection(c: Connection) {
    setEditing(c);
    setAdding(c.type);
  }
  function close() {
    setAdding(null);
    setEditing(null);
    setError("");
    onInitialUsed();
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="page-section">
      {!embedded && <div className="page-heading">
        <div>
          <span className="eyebrow">ALL YOUR WORLDS, TOGETHER</span>
          <h1>Your connections</h1>
          <p>
            Your Stremio account and addons, saved securely with your
            TesPlay account.
          </p>
        </div>
        <span className="count-pill">
          <Cable size={16} />
          {connections.length} connected
        </span>
      </div>}
      {preview && (
        <div className="notice">
          <span>Sign in to save connections securely on your server.</span>
          <button className="text-button" onClick={onSignIn}>
            Sign in <ArrowUpRight size={16} />
          </button>
        </div>
      )}
      {!preview && (
        <div className="phone-setup-notice">
          <div>
            <h3>Set it up on your phone</h3>
            <p>
              Scan once to sign in to Stremio or paste addon links with your
              phone’s keyboard. Connections appear on this screen automatically.
            </p>
          </div>
          <button
            className="button ghost"
            onClick={() => setPhoneSetup(true)}
          >
            <Smartphone size={19} /> Set up with QR
          </button>
        </div>
      )}
      {error && !adding && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}
      <SavedConnections connections={connections} busy={busy} onBrowse={onBrowse} onEdit={editConnection}
        onDelete={setDeleting} onTest={c => run(async () => {
          const result = await api<{ message: string }>(`/connections/${c.id}/test`, {});
          setNotice(result.message);
        })}/>
      <ConnectionServices preview={preview} onSignIn={onSignIn} onAdd={beginAdd}/>
      {adding === "stremio" && <Suspense fallback={<Busy label="Opening Stremio…"/>}><StremioConnectionDialog connection={editing} preview={preview} onClose={close} onSignIn={onSignIn} onChanged={onRefresh}/></Suspense>}
      {deleting && <RemoveConnectionDialog deleting={deleting} busy={busy} error={error} onClose={() => setDeleting(null)}
        onConfirm={() => run(async () => {
          await api(`/connections/${deleting.id}`, {}, 'DELETE');
          setDeleting(null);
          await onRefresh();
        })}/>}
      {phoneSetup && <PhoneSetupDialog phoneLink={phoneLink} onRefresh={onRefresh} onClose={() => setPhoneSetup(false)} onError={setError}/>}
      {busy && !adding && (
        <Busy label="Checking connection" />
      )}
    </section>
  );
}
