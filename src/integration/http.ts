/**
 * Generic HTTP client for apps under test.
 *
 * - `ApiClient` sends JSON requests and records every call (route, status,
 *   time, error) so the run report can show how the app behaved.
 * - `Session` is one logged-in account. Each simulated resident (or staff
 *   member) gets their own, so they use the app as themselves.
 *
 * Apps differ in how they log in and wrap responses, so both are options.
 * The defaults fit a JSON API that answers `{ success, data, error }` and
 * sets a session cookie on `POST /api/auth/login`.
 */

export interface CallRecord {
  /** Route pattern, e.g. "POST /api/appointments" (ids replaced by :id). */
  route: string;
  status: number;
  ms: number;
  ok: boolean;
  error?: string;
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  baseUrl: string;
  fetch?: FetchLike;
  /** Name of the session cookie the app sets on login. */
  sessionCookie?: string;
  /** Login endpoint and body. */
  loginPath?: string;
  loginBody?: (username: string, password: string) => unknown;
  /** Turn a parsed JSON body into ok / data / error. */
  unwrap?: (json: unknown, res: Response) => { ok: boolean; data?: unknown; error?: string };
}

/** `{ success, data, error }` envelope; falls back to the raw body. */
export function envelopeUnwrap(json: unknown, res: Response): { ok: boolean; data?: unknown; error?: string } {
  const j = json as { success?: boolean; data?: unknown; error?: string } | undefined;
  const isEnvelope = j !== null && typeof j === 'object' && ('success' in j || 'data' in j);
  const ok = res.ok && j?.success !== false;
  return {
    ok,
    data: isEnvelope ? j!.data : json,
    error: ok ? undefined : (j?.error ?? `HTTP ${res.status}`),
  };
}

export class ApiClient {
  readonly calls: CallRecord[] = [];
  readonly baseUrl: string;
  readonly options: Required<Omit<ApiClientOptions, 'fetch'>> & { fetch: FetchLike };

  constructor(options: ApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.options = {
      sessionCookie: 'session',
      loginPath: '/api/auth/login',
      loginBody: (email, password) => ({ email, password }),
      unwrap: envelopeUnwrap,
      fetch: (u, i) => fetch(u, i),
      ...options,
    };
  }

  session(username: string, password: string): Session {
    return new Session(this, username, password);
  }

  /** Low-level request. `route` is the pattern used to group calls in the report. */
  async request<T>(route: string, method: string, path: string, body?: unknown, cookie?: string): Promise<ApiResult<T> & { setCookie?: string }> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (cookie) headers.cookie = cookie;
    const t0 = performance.now();
    let status = 0;
    try {
      const res = await this.options.fetch(this.baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
      });
      status = res.status;
      const setCookie = res.headers.get('set-cookie') ?? undefined;
      let json: unknown;
      try {
        json = await res.json();
      } catch {
        json = undefined;
      }
      const u = this.options.unwrap(json, res);
      this.calls.push({ route: `${method} ${route}`, status, ms: performance.now() - t0, ok: u.ok, error: u.error });
      return { ok: u.ok, status, data: u.data as T, error: u.error, setCookie };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.calls.push({ route: `${method} ${route}`, status, ms: performance.now() - t0, ok: false, error });
      return { ok: false, status, error };
    }
  }
}

/** A logged-in account. Logs in lazily on first use and again if the cookie stops working. */
export class Session {
  private cookie: string | null = null;
  private loggingIn: Promise<boolean> | null = null;

  constructor(
    private readonly client: ApiClient,
    readonly username: string,
    private readonly password: string,
  ) {}

  async login(): Promise<boolean> {
    if (this.cookie) return true;
    this.loggingIn ??= (async () => {
      const { loginPath, loginBody, sessionCookie } = this.client.options;
      const r = await this.client.request(loginPath, 'POST', loginPath, loginBody(this.username, this.password));
      const m = r.setCookie?.match(new RegExp(`${sessionCookie}=([^;]+)`));
      this.cookie = r.ok && m ? `${sessionCookie}=${m[1]}` : null;
      this.loggingIn = null;
      return this.cookie !== null;
    })();
    return this.loggingIn;
  }

  async call<T>(route: string, method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    if (!(await this.login())) return { ok: false, status: 401, error: `login failed for ${this.username}` };
    let r = await this.client.request<T>(route, method, path, body, this.cookie!);
    if (r.status === 401) {
      this.cookie = null;
      if (await this.login()) r = await this.client.request<T>(route, method, path, body, this.cookie!);
    }
    return r;
  }

  get = <T>(route: string, path: string) => this.call<T>(route, 'GET', path);
  post = <T>(route: string, path: string, body: unknown) => this.call<T>(route, 'POST', path, body);
  patch = <T>(route: string, path: string, body?: unknown) => this.call<T>(route, 'PATCH', path, body);
}

/** One session per username, created on first use. */
export class SessionPool {
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly client: ApiClient,
    private readonly password: (username: string) => string,
  ) {}

  get(username: string): Session {
    let s = this.sessions.get(username);
    if (!s) {
      s = this.client.session(username, this.password(username));
      this.sessions.set(username, s);
    }
    return s;
  }
}
