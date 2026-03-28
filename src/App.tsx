import { useEffect, useMemo, useRef, useState } from "react";

type Provider = {
  id: string;
  name: string;
  apiUrl: string;
  apiKey: string;
  serviceId: string;
  enabled: boolean;
  checking?: boolean;
  lastCheck?: string;
  lastMessage?: string;
};

type PlanEntry = {
  id: string;
  chunk: number;
  runAt: number;
  status: "pending" | "sent" | "failed";
  providerOrderId?: string;
  remoteStatus?: string;
  message?: string;
};

type OrderSettings = {
  username: string;
  totalFollowers: number;
  minChunk: number;
  maxChunk: number;
  intervalMinutes: number;
  jitterPercent: number;
  startDelayMinutes: number;
};

const PROVIDERS_STORAGE_KEY = "ig-flow-providers";
const SETTINGS_STORAGE_KEY = "ig-flow-settings";

const defaultProviders: Provider[] = [
  {
    id: crypto.randomUUID(),
    name: "SMMsocialmedia",
    apiUrl: "https://example.com/api/v2",
    apiKey: "",
    serviceId: "",
    enabled: true,
  },
  {
    id: crypto.randomUUID(),
    name: "SMMBirla",
    apiUrl: "https://example.com/api/v2",
    apiKey: "",
    serviceId: "",
    enabled: false,
  },
  {
    id: crypto.randomUUID(),
    name: "YoyoMedia",
    apiUrl: "https://example.com/api/v2",
    apiKey: "",
    serviceId: "",
    enabled: false,
  },
];

const defaultSettings: OrderSettings = {
  username: "",
  totalFollowers: 1200,
  minChunk: 25,
  maxChunk: 80,
  intervalMinutes: 45,
  jitterPercent: 20,
  startDelayMinutes: 10,
};

function toInt(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function randomInt(min: number, max: number) {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  return Math.floor(Math.random() * (high - low + 1)) + low;
}

function buildPlan(settings: OrderSettings) {
  const total = toInt(settings.totalFollowers, 10, 500000);
  const minChunk = toInt(settings.minChunk, 1, total);
  const maxChunk = toInt(settings.maxChunk, minChunk, total);
  const intervalMinutes = toInt(settings.intervalMinutes, 1, 1440);
  const jitterPercent = toInt(settings.jitterPercent, 0, 70);
  const startDelayMinutes = toInt(settings.startDelayMinutes, 0, 10080);

  const entries: PlanEntry[] = [];
  let remaining = total;
  let runAt = Date.now() + startDelayMinutes * 60 * 1000;

  while (remaining > 0) {
    const rawChunk = randomInt(minChunk, maxChunk);
    const chunk = Math.min(rawChunk, remaining);
    entries.push({
      id: crypto.randomUUID(),
      chunk,
      runAt,
      status: "pending",
    });

    remaining -= chunk;

    const jitterFactor = 1 + (Math.random() * 2 - 1) * (jitterPercent / 100);
    const nextIntervalMs = Math.max(60_000, intervalMinutes * 60_000 * jitterFactor);
    runAt += nextIntervalMs;
  }

  return entries;
}

function formatDateTime(timestamp: number) {
  return new Date(timestamp).toLocaleString();
}

async function callProvider(
  provider: Provider,
  action: string,
  extras: Record<string, string>
): Promise<{ ok: boolean; raw: string; data: unknown; error?: string }> {
  const body = new URLSearchParams({
    key: provider.apiKey,
    action,
    ...extras,
  });

  try {
    const response = await fetch(provider.apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const raw = await response.text();

    let data: unknown = raw;
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }

    if (!response.ok) {
      return {
        ok: false,
        raw,
        data,
        error: `HTTP ${response.status}`,
      };
    }

    return { ok: true, raw, data };
  } catch (error) {
    return {
      ok: false,
      raw: "",
      data: null,
      error: error instanceof Error ? error.message : "Network error",
    };
  }
}

export default function App() {
  const [providers, setProviders] = useState<Provider[]>(defaultProviders);
  const [selectedProviderId, setSelectedProviderId] = useState(defaultProviders[0].id);
  const [settings, setSettings] = useState<OrderSettings>(defaultSettings);
  const [plan, setPlan] = useState<PlanEntry[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [statusText, setStatusText] = useState("Ready");
  const stopRef = useRef(false);

  useEffect(() => {
    const savedProviders = localStorage.getItem(PROVIDERS_STORAGE_KEY);
    const savedSettings = localStorage.getItem(SETTINGS_STORAGE_KEY);

    if (savedProviders) {
      try {
        const parsed = JSON.parse(savedProviders) as Provider[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setProviders(parsed);
          setSelectedProviderId(parsed[0].id);
        }
      } catch {
        // Skip broken local data and continue with defaults.
      }
    }

    if (savedSettings) {
      try {
        const parsed = JSON.parse(savedSettings) as OrderSettings;
        setSettings((prev) => ({ ...prev, ...parsed }));
      } catch {
        // Skip broken local data and continue with defaults.
      }
    }
  }, []);

  useEffect(() => {
    localStorage.setItem(PROVIDERS_STORAGE_KEY, JSON.stringify(providers));
  }, [providers]);

  useEffect(() => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  }, [settings]);

  const selectedProvider = useMemo(
    () => providers.find((provider) => provider.id === selectedProviderId),
    [providers, selectedProviderId]
  );

  const pendingCount = plan.filter((entry) => entry.status === "pending").length;
  const sentCount = plan.filter((entry) => entry.status === "sent").length;
  const failedCount = plan.filter((entry) => entry.status === "failed").length;

  function updateProvider(id: string, patch: Partial<Provider>) {
    setProviders((prev) => prev.map((provider) => (provider.id === id ? { ...provider, ...patch } : provider)));
  }

  function addProvider() {
    const next: Provider = {
      id: crypto.randomUUID(),
      name: `Provider ${providers.length + 1}`,
      apiUrl: "https://example.com/api/v2",
      apiKey: "",
      serviceId: "",
      enabled: false,
    };
    setProviders((prev) => [...prev, next]);
  }

  function removeProvider(id: string) {
    setProviders((prev) => prev.filter((provider) => provider.id !== id));
    if (selectedProviderId === id) {
      const fallback = providers.find((provider) => provider.id !== id);
      if (fallback) {
        setSelectedProviderId(fallback.id);
      }
    }
  }

  async function testProviderConnection(id: string) {
    const provider = providers.find((item) => item.id === id);
    if (!provider) return;

    updateProvider(id, { checking: true, lastMessage: "Testing..." });
    const result = await callProvider(provider, "services", {});

    const message = result.ok
      ? "Connected"
      : `Failed: ${result.error ?? "Provider did not return a valid response"}`;

    updateProvider(id, {
      checking: false,
      lastCheck: new Date().toLocaleTimeString(),
      lastMessage: message,
    });
  }

  function createPlan() {
    const cleanedUsername = settings.username.trim().replace(/^@/, "");
    if (!cleanedUsername) {
      setStatusText("Enter an Instagram username first");
      return;
    }

    const minChunk = Math.min(settings.minChunk, settings.maxChunk);
    const maxChunk = Math.max(settings.minChunk, settings.maxChunk);
    const normalized = { ...settings, username: cleanedUsername, minChunk, maxChunk };
    setSettings(normalized);

    const generated = buildPlan(normalized);
    setPlan(generated);
    setStatusText(`Plan generated with ${generated.length} chunks`);
  }

  async function sendChunk(entryId: string) {
    const provider = selectedProvider;
    const entry = plan.find((item) => item.id === entryId);
    if (!provider || !entry) return;

    if (!provider.apiUrl || !provider.apiKey || !provider.serviceId) {
      setStatusText("Provider requires API URL, API key, and service ID");
      return;
    }

    setStatusText(`Sending chunk: ${entry.chunk} followers`);

    const result = await callProvider(provider, "add", {
      service: provider.serviceId,
      link: `https://instagram.com/${settings.username.replace(/^@/, "")}`,
      quantity: String(entry.chunk),
    });

    let nextStatus: PlanEntry["status"] = "sent";
    let message = "Sent";
    let providerOrderId: string | undefined;

    if (!result.ok) {
      nextStatus = "failed";
      message = result.error ?? "Request failed";
    }

    if (result.ok && typeof result.data === "object" && result.data !== null) {
      const data = result.data as Record<string, unknown>;
      if (typeof data.error === "string") {
        nextStatus = "failed";
        message = data.error;
      }
      if (typeof data.order === "number" || typeof data.order === "string") {
        providerOrderId = String(data.order);
      }
    }

    setPlan((prev) =>
      prev.map((item) =>
        item.id === entryId
          ? {
              ...item,
              status: nextStatus,
              providerOrderId,
              message,
            }
          : item
      )
    );

    setStatusText(nextStatus === "sent" ? "Chunk sent" : `Chunk failed: ${message}`);
  }

  async function sendNextNow() {
    const nextPending = plan.find((entry) => entry.status === "pending");
    if (!nextPending) {
      setStatusText("No pending chunks left");
      return;
    }
    await sendChunk(nextPending.id);
  }

  async function runAutoSession() {
    if (isRunning) return;
    if (plan.length === 0) {
      setStatusText("Create a plan first");
      return;
    }

    stopRef.current = false;
    setIsRunning(true);
    setStatusText("Auto session started");

    try {
      const pendingEntries = plan.filter((entry) => entry.status === "pending");

      for (const entry of pendingEntries) {
        if (stopRef.current) {
          setStatusText("Auto session paused");
          break;
        }

        const waitMs = Math.max(0, entry.runAt - Date.now());
        if (waitMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }

        if (stopRef.current) {
          setStatusText("Auto session paused");
          break;
        }

        await sendChunk(entry.id);
      }
    } finally {
      setIsRunning(false);
    }
  }

  function pauseAutoSession() {
    stopRef.current = true;
  }

  async function refreshStatuses() {
    if (!selectedProvider) return;

    const entriesWithOrders = plan.filter((entry) => entry.providerOrderId);
    if (entriesWithOrders.length === 0) {
      setStatusText("No provider order IDs to check");
      return;
    }

    setStatusText("Refreshing statuses...");

    for (const entry of entriesWithOrders) {
      const result = await callProvider(selectedProvider, "status", {
        order: entry.providerOrderId!,
      });

      let remoteStatus = "Unknown";
      let message = entry.message ?? "Sent";

      if (result.ok && typeof result.data === "object" && result.data !== null) {
        const data = result.data as Record<string, unknown>;
        if (typeof data.status === "string") {
          remoteStatus = data.status;
        }
        if (typeof data.error === "string") {
          remoteStatus = "Error";
          message = data.error;
        }
      } else if (!result.ok) {
        remoteStatus = "Error";
        message = result.error ?? "Status request failed";
      }

      setPlan((prev) =>
        prev.map((item) =>
          item.id === entry.id
            ? {
                ...item,
                remoteStatus,
                message,
              }
            : item
        )
      );
    }

    setStatusText("Status refresh complete");
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="relative overflow-hidden border-b border-zinc-800">
        <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-fuchsia-600/30 blur-3xl motion-float" />
        <div className="pointer-events-none absolute -right-16 top-12 h-64 w-64 rounded-full bg-indigo-500/30 blur-3xl motion-float-delayed" />
        <div className="mx-auto flex min-h-[52vh] w-full max-w-6xl flex-col justify-center px-6 py-16 sm:px-10">
          <p className="animate-fade-in text-xs uppercase tracking-[0.24em] text-zinc-400">Private Control Desk</p>
          <h1 className="animate-fade-in-up mt-5 max-w-4xl text-4xl font-semibold tracking-tight sm:text-6xl">
            Instagram follower pacing panel with direct SMM API control.
          </h1>
          <p className="animate-fade-in-up mt-4 max-w-3xl text-sm text-zinc-300 sm:text-base">
            Single-user workspace. No login, no wallet, no client panel. You connect provider API URL + key,
            split one large order into timed chunks, and submit in a controlled flow.
          </p>
          <div className="animate-fade-in-up mt-8 flex flex-wrap gap-3 text-sm">
            <button
              onClick={createPlan}
              className="rounded-md bg-white px-5 py-2.5 font-medium text-zinc-900 transition hover:bg-zinc-200"
            >
              Generate Plan
            </button>
            <button
              onClick={sendNextNow}
              className="rounded-md border border-zinc-600 px-5 py-2.5 font-medium text-zinc-100 transition hover:border-zinc-400"
            >
              Send Next Chunk
            </button>
          </div>
        </div>
      </div>

      <main className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-10 sm:px-10 lg:grid-cols-12">
        <section className="space-y-6 lg:col-span-7">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-lg font-medium">Provider Connections</h2>
              <button onClick={addProvider} className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs hover:border-zinc-500">
                Add Provider
              </button>
            </div>

            <div className="space-y-4">
              {providers.map((provider) => (
                <div
                  key={provider.id}
                  className={`space-y-3 rounded-lg border p-4 transition ${
                    selectedProviderId === provider.id ? "border-zinc-500 bg-zinc-900" : "border-zinc-800 bg-zinc-950/60"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      value={provider.name}
                      onChange={(event) => updateProvider(provider.id, { name: event.target.value })}
                      className="h-9 flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm outline-none focus:border-zinc-500"
                    />
                    <label className="flex items-center gap-2 text-xs text-zinc-300">
                      <input
                        type="checkbox"
                        checked={provider.enabled}
                        onChange={(event) => updateProvider(provider.id, { enabled: event.target.checked })}
                      />
                      Enabled
                    </label>
                    <button
                      onClick={() => setSelectedProviderId(provider.id)}
                      className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs hover:border-zinc-500"
                    >
                      Use
                    </button>
                    <button
                      onClick={() => testProviderConnection(provider.id)}
                      className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs hover:border-zinc-500"
                    >
                      {provider.checking ? "Testing..." : "Test"}
                    </button>
                    {providers.length > 1 && (
                      <button
                        onClick={() => removeProvider(provider.id)}
                        className="rounded-md border border-rose-700/70 px-3 py-1.5 text-xs text-rose-300 hover:border-rose-500"
                      >
                        Remove
                      </button>
                    )}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <input
                      value={provider.apiUrl}
                      onChange={(event) => updateProvider(provider.id, { apiUrl: event.target.value })}
                      placeholder="API URL"
                      className="h-9 rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm outline-none focus:border-zinc-500"
                    />
                    <input
                      value={provider.serviceId}
                      onChange={(event) => updateProvider(provider.id, { serviceId: event.target.value })}
                      placeholder="Instagram follower service ID"
                      className="h-9 rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm outline-none focus:border-zinc-500"
                    />
                  </div>

                  <input
                    value={provider.apiKey}
                    onChange={(event) => updateProvider(provider.id, { apiKey: event.target.value })}
                    placeholder="API Key"
                    className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm outline-none focus:border-zinc-500"
                  />

                  <p className="text-xs text-zinc-400">
                    {provider.lastMessage ? `${provider.lastMessage}${provider.lastCheck ? ` at ${provider.lastCheck}` : ""}` : "No connection test yet"}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-5">
            <h2 className="mb-4 text-lg font-medium">Order Pacing Settings</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs text-zinc-400">Instagram Username</span>
                <input
                  value={settings.username}
                  onChange={(event) => setSettings((prev) => ({ ...prev, username: event.target.value }))}
                  placeholder="username"
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm outline-none focus:border-zinc-500"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-zinc-400">Total Followers</span>
                <input
                  type="number"
                  min={10}
                  value={settings.totalFollowers}
                  onChange={(event) => setSettings((prev) => ({ ...prev, totalFollowers: Number(event.target.value) || 0 }))}
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm outline-none focus:border-zinc-500"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-zinc-400">Min Chunk</span>
                <input
                  type="number"
                  min={1}
                  value={settings.minChunk}
                  onChange={(event) => setSettings((prev) => ({ ...prev, minChunk: Number(event.target.value) || 1 }))}
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm outline-none focus:border-zinc-500"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-zinc-400">Max Chunk</span>
                <input
                  type="number"
                  min={1}
                  value={settings.maxChunk}
                  onChange={(event) => setSettings((prev) => ({ ...prev, maxChunk: Number(event.target.value) || 1 }))}
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm outline-none focus:border-zinc-500"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-zinc-400">Interval Minutes</span>
                <input
                  type="number"
                  min={1}
                  value={settings.intervalMinutes}
                  onChange={(event) => setSettings((prev) => ({ ...prev, intervalMinutes: Number(event.target.value) || 1 }))}
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm outline-none focus:border-zinc-500"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-zinc-400">Timing Jitter %</span>
                <input
                  type="number"
                  min={0}
                  max={70}
                  value={settings.jitterPercent}
                  onChange={(event) => setSettings((prev) => ({ ...prev, jitterPercent: Number(event.target.value) || 0 }))}
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm outline-none focus:border-zinc-500"
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-xs text-zinc-400">Start Delay Minutes</span>
                <input
                  type="number"
                  min={0}
                  value={settings.startDelayMinutes}
                  onChange={(event) => setSettings((prev) => ({ ...prev, startDelayMinutes: Number(event.target.value) || 0 }))}
                  className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm outline-none focus:border-zinc-500"
                />
              </label>
            </div>
          </div>
        </section>

        <section className="space-y-6 lg:col-span-5">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-5">
            <h2 className="text-lg font-medium">Execution</h2>
            <p className="mt-1 text-xs text-zinc-400">Selected provider: {selectedProvider?.name ?? "None"}</p>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                onClick={createPlan}
                className="rounded-md bg-white px-3.5 py-2 text-xs font-medium text-zinc-900 transition hover:bg-zinc-200"
              >
                Regenerate Plan
              </button>
              <button
                onClick={sendNextNow}
                className="rounded-md border border-zinc-700 px-3.5 py-2 text-xs transition hover:border-zinc-500"
              >
                Send Next
              </button>
              <button
                onClick={runAutoSession}
                disabled={isRunning}
                className="rounded-md border border-zinc-700 px-3.5 py-2 text-xs transition hover:border-zinc-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Auto Run
              </button>
              <button
                onClick={pauseAutoSession}
                className="rounded-md border border-zinc-700 px-3.5 py-2 text-xs transition hover:border-zinc-500"
              >
                Pause
              </button>
              <button
                onClick={refreshStatuses}
                className="rounded-md border border-zinc-700 px-3.5 py-2 text-xs transition hover:border-zinc-500"
              >
                Refresh Status
              </button>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
              <div className="rounded-md border border-zinc-800 bg-zinc-950/70 p-2">Pending: {pendingCount}</div>
              <div className="rounded-md border border-zinc-800 bg-zinc-950/70 p-2">Sent: {sentCount}</div>
              <div className="rounded-md border border-zinc-800 bg-zinc-950/70 p-2">Failed: {failedCount}</div>
            </div>
            <p className="mt-3 text-xs text-zinc-400">Status: {statusText}</p>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-5">
            <h2 className="mb-4 text-lg font-medium">Chunk Timeline</h2>
            <div className="max-h-[520px] space-y-2 overflow-y-auto pr-1">
              {plan.length === 0 && <p className="text-sm text-zinc-400">No plan yet. Generate one from the settings.</p>}

              {plan.map((entry, index) => (
                <div key={entry.id} className="rounded-md border border-zinc-800 bg-zinc-950/70 p-3 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-medium">Chunk {index + 1}</p>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
                        entry.status === "sent"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : entry.status === "failed"
                            ? "bg-rose-500/20 text-rose-300"
                            : "bg-zinc-700/60 text-zinc-300"
                      }`}
                    >
                      {entry.status}
                    </span>
                  </div>
                  <p className="mt-1 text-zinc-300">{entry.chunk} followers</p>
                  <p className="text-zinc-500">Scheduled: {formatDateTime(entry.runAt)}</p>
                  {entry.providerOrderId && <p className="text-zinc-500">Provider order: {entry.providerOrderId}</p>}
                  {entry.remoteStatus && <p className="text-zinc-500">Remote status: {entry.remoteStatus}</p>}
                  {entry.message && <p className="text-zinc-400">{entry.message}</p>}
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="mx-auto max-w-6xl px-6 pb-10 text-xs text-zinc-500 sm:px-10">
        This is a private automation interface. Keep your API key private. Browser CORS policies may block direct provider
        calls, in that case use a small server proxy between this app and the provider.
      </footer>
    </div>
  );
}
