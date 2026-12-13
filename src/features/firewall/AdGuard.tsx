import { useMemo, useState } from 'preact/hooks';
import { useInterfaces, useUci } from '../../api/queries';
import { useApply } from '../../api/useApply';
import { useAdguard, type AdguardStatus } from '../../api/adguard';
import { forceDnsOps, localNets, localServers, readForceDns, upstreamServers } from '../../model/forceDns';
import { normalizeDnsSettings } from '../../model/dnsLocal';
import { useDraft } from '../../lib/useDraft';
import { AddonCard } from '../../components/InstallAddon';
import { Banner, Button, Dot, Field, Pill, Spinner, ToggleRow, Card } from '../../components/ui';
import { PLAN } from './shared';

interface Draft {
  enabled: boolean;
  /** The DNS page's Force DNS, the same setting. */
  forceDns: boolean;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Its admin page, on the address netui was opened with. */
const adminUrl = (port: number) => `${location.protocol === 'https:' ? 'http:' : location.protocol}//${location.hostname}:${port}/`;

/**
 * AdGuard Home in front of the router's DNS (netui.adguard): set up from here
 * with a login of the user's choosing, then one switch: on, it runs and
 * devices' DNS goes through it, back to the router's DNS while it does not
 * answer. Force DNS (DNS page) adds devices with their own DNS servers. Lists,
 * statistics and the rest are on its own admin page.
 */
export function AdGuardCard() {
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
  return <Settings s={s} agh={agh} />;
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
        Choose a login for AdGuard Home. It also signs in to netui, read-only.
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

function Settings({ s, agh }: { s: AdguardStatus; agh: ReturnType<typeof useAdguard> }) {
  const apply = useApply();
  const fw = useUci('firewall').data;
  const dhcp = useUci('dhcp').data;
  const network = useUci('network').data;
  const ifaces = useInterfaces();
  const force = useMemo(() => (fw ? readForceDns(fw).on : false), [fw]);
  const source = useMemo<Draft>(() => ({ enabled: s.enabled, forceDns: force }), [s.enabled, force]);
  const { draft, dirty, reset, update } = useDraft<Draft>(source);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  if (!draft) return null;

  const flip = draft.enabled !== s.enabled ? draft.enabled : undefined;
  // As on the DNS page: the router's own DNS servers on local networks are
  // left out, read from the live interfaces.
  const servers = (dhcp && normalizeDnsSettings(dhcp)?.servers) || [];
  const dump = ifaces.data;
  const ops =
    fw && draft.forceDns !== force
      ? forceDnsOps(fw, draft.forceDns, dump ? localServers(upstreamServers(servers, network, dump), localNets(fw, dump)) : undefined)
      : [];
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
  const switchService = (on: boolean) => run(on ? 'Starting' : 'Stopping', () => agh.service(on));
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
      {!s.ready && (
        <div class="pb-2">
          <Banner
            tone="warn"
            role="status"
            actions={
              <Button disabled={busy} onClick={() => void run('Setting up', agh.adopt)}>
                Fix Settings
              </Button>
            }
          >
            AdGuard Home was set up outside netui. Let netui fix its DNS settings.
          </Banner>
        </div>
      )}
      {s.state === 'fallback' && (
        <div class="pb-2">
          <Banner tone="warn" role="status">
            AdGuard Home isn’t answering. Using the router’s DNS for now.
          </Banner>
        </div>
      )}
      <ToggleRow
        label="AdGuard Home"
        hint="Blocks ads for every device. If it stops, the router’s DNS takes over."
        checked={draft.enabled}
        onChange={(enabled) => update({ enabled })}
      />
      {fw && (
        <ToggleRow
          label="Force devices to use AdGuard DNS"
          hint="Catches devices set to other DNS servers. Same switch as on the DNS page."
          checked={draft.forceDns}
          onChange={(forceDns) => update({ forceDns })}
        />
      )}
      {missing.map((u) => (
        <div key={u.name} class="flex items-center justify-between gap-3 py-2.5">
          <span class="text-muted">
            <span class="font-medium text-fg">{u.name}</span> can’t sign in to netui yet.
          </span>
          <Button disabled={busy} onClick={() => void run('Adding', () => agh.importUser(u.name))}>
            Add to netui
          </Button>
        </div>
      ))}
      <p class="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-muted">
        <span>Filter lists and statistics are in AdGuard Home.</span>
        <a class="text-accent hover:underline" href={adminUrl(s.web_port)} target="_blank" rel="noopener noreferrer">
          Open AdGuard Home
        </a>
      </p>
    </Card>
  );
}
