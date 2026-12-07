// AdGuard Home's statistics on its card. The router asks
// AdGuard's API with a sign-in the user gives once (kept root-only on it).

import { useState } from 'preact/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { adguardConnect, adguardDisconnect, adguardStatsKey, useAdGuardStats } from '../../api/adguard';
import { getSession } from '../../api/ubus';
import { useClients } from '../../model/hooks';
import { displayName } from '../../model/clients';
import { Modal } from '../../components/overlay';
import { Banner, Button, Field } from '../../components/ui';

const n = (v: number | undefined) => (v ?? 0).toLocaleString();

export function AdGuardStats() {
  const stats = useAdGuardStats(true);
  const qc = useQueryClient();
  const { clients } = useClients();
  const [signIn, setSignIn] = useState(false);
  const admin = !getSession()?.readOnly;
  const d = stats.data;
  if (!d) return null;

  if (!d.connected) {
    return (
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-line py-3">
        <div class="min-w-0">
          <div>Statistics</div>
          <div class="text-xs text-muted">
            {d.error ?? 'Sign in to AdGuard Home once to show its numbers here.'}
          </div>
        </div>
        {admin && <Button onClick={() => setSignIn(true)}>Show Statistics</Button>}
        {signIn && <SignIn onClose={() => setSignIn(false)} onDone={() => void qc.invalidateQueries({ queryKey: adguardStatsKey })} />}
      </div>
    );
  }

  const name = (ip: string) => {
    const c = clients.find((x) => x.ip === ip);
    return c ? displayName(c) : ip;
  };
  const pct = d.queries ? Math.round(((d.blocked ?? 0) / d.queries) * 1000) / 10 : 0;
  const period = d.hours && d.hours !== 24 ? (d.hours % 24 === 0 ? `last ${d.hours / 24} days` : `last ${d.hours} hours`) : 'last 24 hours';

  return (
    <div class="space-y-3 border-t border-line py-3">
      <div class="flex items-baseline justify-between gap-2">
        <div>Statistics</div>
        <div class="text-xs text-muted">{period}</div>
      </div>
      {d.error ? (
        <p class="text-sm text-muted">{d.error}</p>
      ) : (
        <>
          <dl class="grid grid-cols-3 gap-2 text-center">
            {[
              ['Lookups', n(d.queries)],
              ['Blocked', `${n(d.blocked)} (${pct}%)`],
              ['Average answer', `${d.avg_ms ?? 0} ms`],
            ].map(([label, value]) => (
              <div key={label} class="rounded-md bg-subtle px-2 py-2">
                <dt class="text-xs text-muted">{label}</dt>
                <dd class="font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <div class="grid gap-3 sm:grid-cols-2">
            <TopList title="Most blocked" rows={d.top_blocked ?? []} />
            <TopList title="Busiest devices" rows={(d.top_clients ?? []).map(([ip, c]) => [name(ip), c])} />
          </div>
        </>
      )}
      {admin && (
        <button
          type="button"
          class="text-xs text-muted hover:underline"
          onClick={() => void adguardDisconnect().then(() => qc.invalidateQueries({ queryKey: adguardStatsKey }))}
        >
          Forget the AdGuard Home sign-in
        </button>
      )}
    </div>
  );
}

function TopList({ title, rows }: { title: string; rows: [string, number][] }) {
  return (
    <div>
      <div class="mb-1 text-xs text-muted">{title}</div>
      {rows.length === 0 ? (
        <p class="text-sm text-muted">None yet.</p>
      ) : (
        <ul class="space-y-0.5 text-sm" aria-label={title}>
          {rows.map(([k, v]) => (
            <li key={k} class="flex justify-between gap-2">
              <span class="truncate">{k}</span>
              <span class="tabular-nums text-muted">{n(v)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SignIn({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [user, setUser] = useState('admin');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const go = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await adguardConnect(user, pass);
      onDone();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Sign in to AdGuard Home"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !user || !pass} onClick={() => void go()}>
            Sign In
          </Button>
        </>
      }
    >
      <div class="space-y-3">
        <p class="text-sm text-muted">
          The account you made in AdGuard Home’s setup. The router keeps it (readable by root only) to fetch the numbers.
        </p>
        <Field label="User name" stacked>
          {(id) => <input id={id} class="input" autocomplete="username" value={user} onInput={(e) => setUser(e.currentTarget.value)} />}
        </Field>
        <Field label="Password" stacked>
          {(id) => (
            <input
              id={id}
              class="input"
              type="password"
              autocomplete="current-password"
              value={pass}
              onInput={(e) => setPass(e.currentTarget.value)}
            />
          )}
        </Field>
        {error && (
          <Banner tone="bad" role="alert">
            {error}
          </Banner>
        )}
      </div>
    </Modal>
  );
}
