import { useMemo, useState } from 'preact/hooks';
import { useQueryClient } from '@tanstack/react-query';
import type { UciConfig } from '../../api/types';
import { keys } from '../../api/queries';
import { useApply } from '../../api/useApply';
import { useAdguard, type AdguardStatus } from '../../api/adguard';
import { adguardRouteOps, readAdguardRoute } from '../../model/adguard';
import { normalizeDnsSettings } from '../../model/dnsLocal';
import { useDraft } from '../../lib/useDraft';
import { AddonCard } from '../../components/InstallAddon';
import { Banner, Button, Dot, Field, Pill, Spinner, ToggleRow, Card } from '../../components/ui';
import { PLAN } from './shared';

interface Draft {
  enabled: boolean;
  routed: boolean;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Its admin page, on the address netui was opened with. */
const adminUrl = (port: number) => `${location.protocol === 'https:' ? 'http:' : location.protocol}//${location.hostname}:${port}/`;

/**
 * AdGuard Home behind the router's DNS (model/adguard): set up from here with
 * a login of the user's choosing, then on/off and DNS through it with fallback
 * to the router's own servers. Lists, statistics and the rest are on its own
 * admin page.
 */
export function AdGuardCard({ dhcp }: { dhcp: UciConfig }) {
  // Installed or not from its own status, which refreshes when the install
  // dialog closes (the dialog lives in the install card). No status: an older
  // netui on the router, without the plugin.
  const agh = useAdguard();
  const s = agh.status.data;
  if (!s) return null;
  if (!s.installed) {
    return (
      <AddonCard addon="adguard" title="AdGuard Home">
        Block ads and trackers for every device with AdGuard Home, its filter lists and its own settings page.
      </AddonCard>
    );
  }
  if (!s.configured) return <Setup setup={agh.setup} />;
  return <Settings s={s} agh={agh} dhcp={dhcp} />;
}

function Title({ s }: { s?: AdguardStatus }) {
  return (
    <span class="inline-flex items-center gap-2">
      AdGuard Home
      {s && (
        <Pill tone={s.running ? 'ok' : 'neutral'}>
          <Dot tone={s.running ? 'ok' : 'neutral'} /> {s.running ? 'Running' : 'Off'}
        </Pill>
      )}
    </span>
  );
}

function Setup({ setup }: { setup: (username: string, password: string) => Promise<string | undefined> }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const bad = !/^[a-z][a-z0-9_]{0,31}$/.test(username) ? 'Use lowercase letters, digits and _, starting with a letter.' : undefined;
  const short = password.length > 0 && password.length < 8 ? 'At least 8 characters.' : undefined;

  return (
    <Card
      title={<Title />}
      actions={
        <Button
          variant="primary"
          disabled={busy || !!bad || password.length < 8}
          onClick={async () => {
            setBusy(true);
            setError(undefined);
            try {
              const warning = await setup(username, password);
              if (warning) setError(`Set up, but not added to netui: ${warning}`);
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Setting up…' : 'Set Up'}
        </Button>
      }
    >
      <p class="pb-2 text-xs text-muted">
        Choose AdGuard Home’s login. netui sets it up to answer DNS for the router only, and adds the login to netui as a
        read-only user. Filter lists and the rest are on AdGuard Home’s own page afterwards.
      </p>
      {busy && (
        <p class="inline-flex items-center gap-2 pb-2 text-xs text-muted" role="status">
          <Spinner class="size-3" /> Starting AdGuard Home… this takes up to half a minute.
        </p>
      )}
      {error && (
        <p class="pb-2 text-xs text-bad" role="alert">
          {error}
        </p>
      )}
      <Field label="Username" error={username ? bad : undefined}>
        {(id) => <input id={id} class="input" autoComplete="off" value={username} onInput={(e) => setUsername(e.currentTarget.value.trim())} />}
      </Field>
      <Field label="Password" error={short} hint="8 to 128 characters.">
        {(id) => (
          <input id={id} class="input" type="password" autoComplete="new-password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} />
        )}
      </Field>
    </Card>
  );
}

function Settings({ s, agh, dhcp }: { s: AdguardStatus; agh: ReturnType<typeof useAdguard>; dhcp: UciConfig }) {
  const apply = useApply();
  const qc = useQueryClient();
  const settings = useMemo(() => normalizeDnsSettings(dhcp), [dhcp]);
  const source = useMemo<Draft>(() => ({ enabled: s.enabled, routed: readAdguardRoute(dhcp) }), [s.enabled, dhcp]);
  const { draft, dirty, reset, update } = useDraft<Draft>(source);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  if (!draft) return null;

  const encrypted = !!settings?.encrypted;
  const ops = adguardRouteOps(dhcp, draft.routed);
  const flip = draft.enabled !== s.enabled ? draft.enabled : undefined;
  const busy = apply.busy || working !== null;

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setWorking(label);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setWorking(null);
    }
  };
  // Starting or stopping is not config: it follows a confirmed apply, or runs alone.
  const switchService = (on: boolean) =>
    run(on ? 'Starting' : 'Stopping', async () => {
      await agh.service(on);
      await qc.invalidateQueries({ queryKey: keys.uci('dhcp') });
    });
  const submit = () => {
    if (ops.length) void apply.start(ops, { ...PLAN, onConfirmed: flip === undefined ? undefined : () => void switchService(flip) });
    else if (flip !== undefined) void switchService(flip);
  };
  const missing = s.users.filter((u) => !u.netui);

  return (
    <Card
      title={<Title s={s} />}
      actions={
        <>
          {dirty && (
            <Button onClick={reset} disabled={busy}>
              Reset
            </Button>
          )}
          <Button variant="primary" disabled={busy || (ops.length === 0 && flip === undefined)} onClick={submit}>
            Apply Changes
          </Button>
        </>
      }
    >
      {working && (
        <p class="inline-flex items-center gap-2 pb-2 text-xs text-muted" role="status">
          <Spinner class="size-3" /> {working}… this takes a few seconds.
        </p>
      )}
      {error && (
        <p class="pb-2 text-xs text-bad" role="alert">
          {error}
        </p>
      )}
      {!s.private_dns && (
        <div class="pb-2">
          <Banner
            tone="warn"
            role="status"
            actions={
              <Button disabled={busy} onClick={() => void run('Moving', agh.adopt)}>
                Move It
              </Button>
            }
          >
            AdGuard Home answers DNS on {s.dns ?? 'an unknown address'}. The router forwards to it on 127.0.0.1:3053.
          </Banner>
        </div>
      )}
      {s.routed && s.state === 'fallback' && (
        <div class="pb-2">
          <Banner tone="warn" role="status">
            AdGuard Home is not answering: the router’s own DNS servers are in use until it does.
          </Banner>
        </div>
      )}
      <ToggleRow
        label="AdGuard Home"
        hint="Runs AdGuard Home on the router, and starts it at boot."
        checked={draft.enabled}
        onChange={(enabled) => update({ enabled })}
      />
      <ToggleRow
        label="Send all DNS through AdGuard Home"
        hint={
          encrypted
            ? 'Switch off DNS over HTTPS first (Routing & DNS): AdGuard Home encrypts its own lookups.'
            : 'The router asks AdGuard Home for every lookup, and its own DNS servers (Routing & DNS) when AdGuard does not answer, back to AdGuard once it does. Local names and the VPN’s chosen sites keep working.'
        }
        checked={draft.routed}
        disabled={encrypted && !draft.routed}
        onChange={(routed) => update({ routed })}
      />
      {missing.map((u) => (
        <div key={u.name} class="flex items-center justify-between gap-3 py-2.5">
          <span class="text-muted">
            <span class="font-medium text-fg">{u.name}</span> is an AdGuard Home login, not a netui one.
          </span>
          <Button disabled={busy} onClick={() => void run('Adding', () => agh.importUser(u.name))}>
            Add to netui
          </Button>
        </div>
      ))}
      <p class="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-muted">
        <span>Filter lists, blocked services and statistics are on AdGuard Home’s own page.</span>
        <a class="text-accent hover:underline" href={adminUrl(s.web_port)} target="_blank" rel="noopener noreferrer">
          Open AdGuard Home
        </a>
      </p>
    </Card>
  );
}
