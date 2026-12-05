import { useState } from 'preact/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { adoptDevice } from '../../api/devices';
import { deviceKeys } from '../../api/queries';
import type { ManagedDevice, PendingDevice } from '../../api/types';
import { AGENT_RESTORE, agentAtLeast, firmwareVersion, suggestedName } from '../../model/devices';
import { Modal } from '../../components/overlay';
import { Banner, Button, Detail, Field, Spinner } from '../../components/ui';

/**
 * Adopt one pending access point: name it, prove ownership with its root
 * password, and choose whether this router manages it or only watches it.
 */
export function AdoptModal({
  device,
  onClose,
  onAdopted,
}: {
  device: PendingDevice;
  onClose: () => void;
  onAdopted: (d: ManagedDevice) => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState(suggestedName(device));
  const [password, setPassword] = useState('');
  const [monitor, setMonitor] = useState(false);
  const [https, setHttps] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const adopt = async () => {
    setBusy(true);
    setError(null);
    try {
      const d = await adoptDevice(device.ip, password, name.trim(), { monitor, https });
      await qc.invalidateQueries({ queryKey: deviceKeys.list });
      await qc.invalidateQueries({ queryKey: deviceKeys.pending });
      onAdopted(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Adopt ${device.model ?? 'device'}`}
      onClose={busy ? () => {} : onClose}
      locked={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void adopt()} disabled={busy || !name.trim() || (monitor && !!device.adopted)}>
            {busy ? <Spinner /> : null} {monitor ? 'Monitor' : 'Adopt'}
          </Button>
        </>
      }
    >
      <div class="space-y-3 py-2">
        <Detail
          rows={[
            ['Address', <span class="font-mono">{device.ip}</span>],
            ['MAC address', <span class="font-mono">{device.mac}</span>],
            ['Firmware', `OpenWrt ${firmwareVersion(device.release) ?? '—'}`],
          ]}
        />
        <div role="radiogroup" aria-label="How this router uses it" class="space-y-2">
          <label class="flex cursor-pointer items-start gap-3 rounded-md border border-line p-3 has-[:checked]:border-accent">
            <input type="radio" name="adopt-mode" class="mt-1" checked={!monitor} onChange={() => setMonitor(false)} />
            <span>
              <span class="block text-fg">Manage it</span>
              <span class="block text-xs text-muted">
                It becomes an access point for this network and follows this router's WiFi and networks.
              </span>
            </span>
          </label>
          <label class="flex cursor-pointer items-start gap-3 rounded-md border border-line p-3 has-[:checked]:border-accent">
            <input type="radio" name="adopt-mode" class="mt-1" checked={monitor} onChange={() => setMonitor(true)} />
            <span>
              <span class="block text-fg">Monitor only</span>
              <span class="block text-xs text-muted">
                Keep its settings exactly as they are. This router shows its clients, radios and uptime, and changes nothing.
              </span>
            </span>
          </label>
        </div>
        <Field label="Name" stacked hint={monitor ? 'Shown in netui only; its hostname stays.' : "Also becomes the device's hostname."}>
          {(id) => <input id={id} class="input" value={name} maxLength={64} onInput={(e) => setName(e.currentTarget.value)} />}
        </Field>
        <Field label="Current root password" stacked hint="Leave empty for a fresh OpenWrt install, which has none.">
          {(id) => (
            <input
              id={id}
              class="input"
              type="password"
              autocomplete="off"
              value={password}
              onInput={(e) => setPassword(e.currentTarget.value)}
            />
          )}
        </Field>
        {monitor && (
          <label class="flex cursor-pointer items-start gap-3">
            <input type="checkbox" class="mt-1" checked={https} onChange={(e) => setHttps(e.currentTarget.checked)} />
            <span>
              <span class="block text-fg">Secure connection</span>
              <span class="block text-xs text-muted">
                Encrypts what this router reads from it. Replaces its self-signed web certificate with one for its
                addresses, so your browser asks once more before opening its own web interface. Forgetting it puts the old
                one back.
              </span>
            </span>
          </label>
        )}
        {device.adopted &&
          (monitor ? (
            <Banner tone="warn">
              Another gateway manages it, so it cannot be monitored from here. Forget it on that gateway first, or choose
              Manage it to take it over.
            </Banner>
          ) : (
            <Banner tone="warn">Another gateway manages it. Adopting it here takes it over; that gateway loses it.</Banner>
          ))}
        <p class="text-xs text-muted">
          {monitor ? (
            'Its network, WiFi, firewall and root password stay as they are. It only gets a login for this router that can read, not change. Forgetting it removes that login.'
          ) : (
            <>
              Adopting turns it into an access point for this network: all its ports join the LAN, it gets its address
              from this router (one that is already an access point keeps its fixed address), and it broadcasts the same
              WiFi. It gets a new random root password, shown on its details page.
              {agentAtLeast(device.agent, AGENT_RESTORE) && ' Its current settings are kept on it: forgetting it later can put them back.'}
            </>
          )}
        </p>
        {error && (
          <Banner tone="bad" role="alert">
            {error === 'wrong root password' ? 'Wrong root password for that device.' : error}
          </Banner>
        )}
      </div>
    </Modal>
  );
}
