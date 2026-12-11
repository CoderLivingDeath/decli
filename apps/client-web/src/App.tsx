import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
} from "react";
import { CommandForm } from "@decli/ui-forms";
import type { CommandDescriptor, FormValues } from "@decli/sdk";
import {
  ApiError,
  pollRun,
  type ApiClient,
  type AppDetail,
  type Catalogue,
  type RunState,
  type RunStatus,
} from "./api";

export interface AppProps {
  client: ApiClient;
  tokenMissing: boolean;
}

type View =
  | { name: "catalogue" }
  | { name: "app"; app: string }
  | { name: "run"; app: string; version: string; command: CommandDescriptor }
  | { name: "result"; entry: HistoryEntry };

interface HistoryEntry {
  id: string;
  app: string;
  version: string;
  command: string;
  startedAt: string;
  status: RunStatus;
  exitCode: number | null;
}

export function App({ client, tokenMissing }: AppProps): ReactElement {
  const [view, setView] = useState<View>({ name: "catalogue" });
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  const recordStart = useCallback((entry: HistoryEntry) => {
    setHistory((previous) => [entry, ...previous]);
  }, []);

  const recordState = useCallback((id: string, state: RunState) => {
    setHistory((previous) =>
      previous.map((entry) =>
        entry.id === id ? { ...entry, status: state.status, exitCode: state.exitCode } : entry,
      ),
    );
  }, []);

  if (tokenMissing) {
    return (
      <main className="app">
        <p className="error">
          Session token is missing. Open the page served by decli ui and reload it.
        </p>
      </main>
    );
  }

  const back = (): void => {
    setView(
      view.name === "app"
        ? { name: "catalogue" }
        : view.name === "run"
          ? { name: "app", app: view.app }
          : { name: "catalogue" },
    );
  };

  return (
    <main className="app">
      <header className="toolbar">
        <button className="brand" type="button" onClick={() => setView({ name: "catalogue" })}>
          decli
        </button>
        {view.name !== "catalogue" ? (
          <button type="button" className="back" onClick={back}>
            Back
          </button>
        ) : null}
      </header>

      {view.name === "catalogue" ? (
        <CatalogueScreen
          client={client}
          history={history}
          onOpenApp={(app) => setView({ name: "app", app })}
          onOpenRun={(entry) => setView({ name: "result", entry })}
        />
      ) : null}

      {view.name === "app" ? (
        <AppScreen
          client={client}
          name={view.app}
          onRun={(version, command) =>
            setView({ name: "run", app: view.app, version, command })
          }
        />
      ) : null}

      {view.name === "run" ? (
        <RunScreen
          client={client}
          app={view.app}
          version={view.version}
          command={view.command}
          onStarted={recordStart}
          onState={recordState}
        />
      ) : null}

      {view.name === "result" ? (
        <ResultScreen
          client={client}
          entry={view.entry}
          onOpenApp={(app) => setView({ name: "app", app })}
          onState={recordState}
        />
      ) : null}
    </main>
  );
}

interface CatalogueScreenProps {
  client: ApiClient;
  history: HistoryEntry[];
  onOpenApp: (name: string) => void;
  onOpenRun: (entry: HistoryEntry) => void;
}

function CatalogueScreen({
  client,
  history,
  onOpenApp,
  onOpenRun,
}: CatalogueScreenProps): ReactElement {
  const [query, setQuery] = useState("");
  const [data, setData] = useState<Catalogue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (text: string) => {
      setLoading(true);
      setError(null);
      try {
        setData(await client.catalogue(text));
      } catch (failure) {
        setError(describeError(failure));
      } finally {
        setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    void load("");
  }, [load]);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    void load(query);
  };

  return (
    <section className="screen">
      <form className="search" onSubmit={submit}>
        <input
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder="Search applications"
          aria-label="Search applications"
        />
        <button type="submit">Search</button>
      </form>

      {error !== null ? <p className="error">{error}</p> : null}
      {data?.registry.status === "unavailable" ? (
        <p className="notice">Registry unavailable: {data.registry.message}</p>
      ) : null}
      {loading && data === null ? <p className="muted">Loading…</p> : null}

      {data !== null && data.apps.length === 0 ? (
        <p className="muted">No applications found.</p>
      ) : null}

      <ul className="apps">
        {data?.apps.map((app) => (
          <li key={app.name} className="app-row">
            <button type="button" className="app-link" onClick={() => onOpenApp(app.name)}>
              <span className="app-name">{app.name}</span>
              {app.installed ? <span className="badge">installed</span> : null}
              {app.latestVersion ? <span className="version">{app.latestVersion}</span> : null}
            </button>
            {app.description ? <p className="muted">{app.description}</p> : null}
          </li>
        ))}
      </ul>

      <HistoryList history={history} onOpen={onOpenRun} />
    </section>
  );
}

function HistoryList({
  history,
  onOpen,
}: {
  history: HistoryEntry[];
  onOpen: (entry: HistoryEntry) => void;
}): ReactElement {
  return (
    <section className="history">
      <h2>Runs</h2>
      {history.length === 0 ? (
        <p className="muted">No runs in this session.</p>
      ) : (
        <ul>
          {history.map((entry) => (
            <li key={entry.id}>
              <button type="button" className="history-entry" onClick={() => onOpen(entry)}>
                <span>
                  {entry.app} {entry.command}
                </span>
                <span className={`status ${entry.status}`}>
                  {entry.exitCode === null ? entry.status : `exit ${entry.exitCode}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface AppScreenProps {
  client: ApiClient;
  name: string;
  onRun: (version: string, command: CommandDescriptor) => void;
}

function AppScreen({ client, name, onRun }: AppScreenProps): ReactElement {
  const [detail, setDetail] = useState<AppDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [version, setVersion] = useState("");
  const [installing, setInstalling] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setDetail(await client.app(name));
    } catch (failure) {
      setError(describeError(failure));
    }
  }, [client, name]);

  useEffect(() => {
    void load();
  }, [load]);

  const install = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setInstalling(true);
    setError(null);
    setMessage(null);
    try {
      const result = await client.install(name, version === "" ? undefined : version);
      setMessage(result.message);
      await load();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setInstalling(false);
    }
  };

  if (detail === null) {
    return (
      <section className="screen">
        {error !== null ? <p className="error">{error}</p> : <p className="muted">Loading…</p>}
      </section>
    );
  }

  const installed = detail.installedVersion;
  const choices = detail.availableVersions.map((entry) => entry.version);

  return (
    <section className="screen">
      <h1>{detail.name}</h1>
      {detail.description ? <p>{detail.description}</p> : null}
      <p className="muted">
        {installed === null
          ? "Not installed."
          : `Installed version ${installed}.`}
      </p>
      {detail.registry.status === "unavailable" ? (
        <p className="notice">Registry unavailable: {detail.registry.message}</p>
      ) : null}

      <form className="install" onSubmit={(event) => void install(event)}>
        <label htmlFor="install-version">Version</label>
        <select
          id="install-version"
          value={version}
          onChange={(event) => setVersion(event.currentTarget.value)}
        >
          <option value="">Latest</option>
          {choices.map((choice) => (
            <option key={choice} value={choice}>
              {choice}
            </option>
          ))}
        </select>
        <button type="submit" disabled={installing}>
          {installing ? "Installing…" : "Install"}
        </button>
      </form>

      {message !== null ? <p className="notice">{message}</p> : null}
      {error !== null ? <p className="error">{error}</p> : null}

      <h2>Commands</h2>
      {detail.commands.length === 0 ? (
        <p className="muted">
          {installed === null ? "Install the application to run its commands." : "No commands."}
        </p>
      ) : (
        <ul className="commands">
          {detail.commands.map((command) => (
            <li key={command.name}>
              <button
                type="button"
                className="command-link"
                onClick={() => {
                  if (installed !== null) {
                    onRun(installed, command);
                  }
                }}
              >
                <span>{command.name}</span>
                {command.deprecated !== undefined ? (
                  <span className="badge deprecated">deprecated</span>
                ) : null}
                {!command.runnable ? (
                  <span className="badge unavailable">unavailable</span>
                ) : null}
              </button>
              <p className="muted">{command.description}</p>
              {!command.runnable ? (
                <p className="muted">
                  Run from the terminal: <code>{command.invocation}</code>
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {detail.versions.length > 0 ? (
        <section className="versions">
          <h2>Installed versions</h2>
          <ul>
            {detail.versions.map((entry) => (
              <li key={entry.version}>
                {entry.version} <span className="muted">{entry.installedAt}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}

interface RunScreenProps {
  client: ApiClient;
  app: string;
  version: string;
  command: CommandDescriptor;
  onStarted: (entry: HistoryEntry) => void;
  onState: (id: string, state: RunState) => void;
}

function RunScreen({
  client,
  app,
  version,
  command,
  onStarted,
  onState,
}: RunScreenProps): ReactElement {
  const [runId, setRunId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const { state, error } = useRunState(client, runId, (next) => {
    if (runId !== null) {
      onState(runId, next);
    }
  });

  const submit = async (values: FormValues): Promise<void> => {
    setStarting(true);
    setStartError(null);
    try {
      const started = await client.startRun({
        app,
        version,
        command: command.name,
        values,
      });
      setRunId(started.runId);
      onStarted({
        id: started.runId,
        app,
        version,
        command: command.name,
        startedAt: new Date().toISOString(),
        status: "running",
        exitCode: null,
      });
    } catch (failure) {
      setStartError(describeError(failure));
    } finally {
      setStarting(false);
    }
  };

  const cancel = async (): Promise<void> => {
    if (runId === null) {
      return;
    }
    try {
      await client.cancelRun(runId);
    } catch (failure) {
      setStartError(describeError(failure));
    }
  };

  if (runId === null) {
    return (
      <section className="screen">
        <h1>
          {app} {command.name}
        </h1>
        {startError !== null ? <p className="error">{startError}</p> : null}
        <fieldset className="run-form" disabled={starting}>
          <CommandForm command={command} onSubmit={(values) => void submit(values)} />
        </fieldset>
      </section>
    );
  }

  return (
    <section className="screen">
      <h1>
        {app} {command.name}
      </h1>
      {startError !== null || error !== null ? (
        <p className="error">{startError ?? error}</p>
      ) : null}
      {state !== null ? <RunOutput state={state} /> : <p className="muted">Loading…</p>}
      {state?.status === "running" ? (
        <button type="button" onClick={() => void cancel()}>
          Cancel
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            setRunId(null);
          }}
        >
          Run again
        </button>
      )}
    </section>
  );
}

interface ResultScreenProps {
  client: ApiClient;
  entry: HistoryEntry;
  onOpenApp: (name: string) => void;
  onState: (id: string, state: RunState) => void;
}

function ResultScreen({ client, entry, onOpenApp, onState }: ResultScreenProps): ReactElement {
  const { state, error } = useRunState(client, entry.id, (next) => onState(entry.id, next));

  return (
    <section className="screen">
      <h1>
        {entry.app} {entry.command}
      </h1>
      <button type="button" onClick={() => onOpenApp(entry.app)}>
        Open application
      </button>
      {error !== null ? <p className="error">{error}</p> : null}
      {state !== null ? <RunOutput state={state} /> : <p className="muted">Loading…</p>}
    </section>
  );
}

function RunOutput({ state }: { state: RunState }): ReactElement {
  return (
    <section className="run-output">
      <p className="run-status">
        <span className={`status ${state.status}`}>{state.status}</span>
        {state.exitCode !== null ? (
          <span className="exit-code">exit code {state.exitCode}</span>
        ) : null}
      </p>
      {state.truncated ? <p className="notice">Output was truncated.</p> : null}
      {state.exitCode === 2 ? (
        <p className="error">The CLI rejected these values.</p>
      ) : null}
      {state.stdout !== "" ? (
        <>
          <h3>stdout</h3>
          <pre>{state.stdout}</pre>
        </>
      ) : null}
      {state.stderr !== "" ? (
        <>
          <h3>stderr</h3>
          <pre className={state.exitCode === 2 ? "error" : undefined}>{state.stderr}</pre>
        </>
      ) : null}
      {state.status === "running" ? <p className="muted">Waiting for the command to finish…</p> : null}
    </section>
  );
}

function useRunState(
  client: ApiClient,
  runId: string | null,
  onState: (state: RunState) => void,
): { state: RunState | null; error: string | null } {
  const [state, setState] = useState<RunState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onStateRef = useRef(onState);
  onStateRef.current = onState;

  useEffect(() => {
    if (runId === null) {
      setState(null);
      setError(null);
      return;
    }
    const controller = new AbortController();
    void pollRun(client, runId, {
      signal: controller.signal,
      onUpdate: (next) => {
        setState(next);
        onStateRef.current(next);
      },
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        setError(describeError(failure));
      }
    });
    return () => controller.abort();
  }, [client, runId]);

  return { state, error };
}

function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.status === 401
      ? "Session expired. Reload the page to get a new token."
      : error.message;
  }
  return error instanceof Error ? error.message : String(error);
}
