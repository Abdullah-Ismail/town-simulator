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
 * sets a session cookie on `POST /api/auth/login`. Apps that answer the login
 * with a token instead set `auth: 'bearer'`; the token is then sent as
 * `Authorization: Bearer <token>`.
 */
import type { Rng } from '../sim/rng';

export interface CallRecord {
  /** Route pattern, e.g. "POST /api/appointments" (ids replaced by :id). */
  route: string;
  status: number;
  ms: number;
  ok: boolean;
  error?: string;
  /** Sim minute of the call, when the client has a clock (the runner sets one). */
  at?: number;
}

/** One request as a bug report shows it: enough to send it again by hand. */
export interface RequestTrace {
  method: string;
  path: string;
  /** The body sent (forms as text). Passwords are kept: these are the town's own test accounts. */
  body?: unknown;
  status: number;
  ok: boolean;
  error?: string;
  /** Start of the answer, for the bug report. */
  answer?: string;
  /** Sent as a logged-in user (cookie or token not shown). */
  loggedIn: boolean;
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  /** Browser steps: the action and the page, for bug reports. */
  detail?: string;
  data?: T;
  error?: string;
  /** How long the user waited, in ms, including simulated network delay. */
  ms?: number;
}

/**
 * Simulated network trouble (a stress scenario), applied to every request:
 * extra delay, and requests lost on the way out (the app never sees them) or
 * on the way back (the app did the work, but the user never hears).
 * The delay is added to recorded times, not slept, so runs stay fast.
 */
export interface NetworkConditions {
  label: string;
  /** Extra delay for one request, in ms. */
  extraMs(rng: Rng): number;
  /** Share of requests lost before reaching the app. */
  dropBefore: number;
  /** Share of answers lost after the app handled the request. */
  dropAfter: number;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  baseUrl: string;
  fetch?: FetchLike;
  /** Name of the session cookie the app sets on login. */
  sessionCookie?: string;
  /** Login endpoint and body. */
  loginPath?: string;
  /** How the login sends the name and password: in the body (default) or as HTTP Basic auth (no body). */
  loginWith?: 'body' | 'basic';
  loginBody?: (username: string, password: string) => unknown;
  /** Turn a parsed JSON body into ok / data / error. */
  unwrap?: (json: unknown, res: Response) => { ok: boolean; data?: unknown; error?: string };
  /** How a logged-in session proves who it is: the login's cookie (default) or a bearer token from the login's body. */
  auth?: 'cookie' | 'bearer' | 'auto';
  /** Bearer mode: pull the token out of the (unwrapped) login response. Default: token, accessToken or access_token. */
  tokenFrom?: (data: unknown) => string | undefined;
  /** Bearer mode: the word before the token in the Authorization header (default 'Bearer'; some apps use 'Token'). */
  authPrefix?: string;
  /** Headers sent with every request (e.g. an API key). */
  headers?: Record<string, string>;
}

/** Finds a token in common login response shapes. */
export function defaultTokenFrom(data: unknown): string | undefined {
  const d = data as Record<string, unknown> | undefined;
  if (!d || typeof d !== 'object') return undefined;
  for (const k of ['token', 'accessToken', 'access_token', 'jwt']) if (typeof d[k] === 'string') return d[k] as string;
  // One level down, e.g. { user: { token } } or { data: { accessToken } }.
  for (const v of Object.values(d)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    for (const k of ['token', 'accessToken', 'access_token', 'jwt']) if (typeof (v as Record<string, unknown>)[k] === 'string') return (v as Record<string, string>)[k];
  }
  return undefined;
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
  /** Sim clock for call records (set by the runner). */
  clock?: () => number;
  /** Simulated network trouble (set by a stress scenario). */
  network?: NetworkConditions;
  /** Seeded randomness for the network; set together with `network`. */
  networkRng?: Rng;
  /** Sees every request with its body and answer (bug reports use it). */
  onTrace?: (t: RequestTrace) => void;
  readonly options: Required<Omit<ApiClientOptions, 'fetch'>> & { fetch: FetchLike };

  constructor(options: ApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.options = {
      sessionCookie: 'session',
      loginPath: '/api/auth/login',
      loginBody: (email, password) => ({ email, password }),
      unwrap: envelopeUnwrap,
      auth: 'cookie',
      tokenFrom: defaultTokenFrom,
      authPrefix: 'Bearer',
      loginWith: 'body',
      headers: {},
      fetch: (u, i) => fetch(u, i),
      ...options,
    };
  }

  session(username: string, password: string): Session {
    return new Session(this, username, password);
  }

  /**
   * Low-level request. `route` is the pattern used to group calls in the report.
   * `auth` is a cookie string ("name=value") or a full header map.
   */
  async request<T>(route: string, method: string, path: string, body?: unknown, auth?: string | Record<string, string>): Promise<ApiResult<T> & { setCookie?: string; cookiePairs?: string[] }> {
    const r = await this.send<T>(route, method, path, body, auth);
    if (this.onTrace) {
      let answer: string | undefined;
      try {
        answer = r.data === undefined ? undefined : JSON.stringify(r.data).slice(0, 300);
      } catch {
        answer = undefined;
      }
      this.onTrace({ method, path, body: body instanceof URLSearchParams ? body.toString() : body, status: r.status, ok: r.ok, error: r.error, answer, loggedIn: !!auth });
    }
    return r;
  }

  private async send<T>(route: string, method: string, path: string, body?: unknown, auth?: string | Record<string, string>): Promise<ApiResult<T> & { setCookie?: string; cookiePairs?: string[] }> {
    const headers: Record<string, string> = { accept: 'application/json', ...this.options.headers };
    // URLSearchParams bodies go as a form (e.g. OAuth2 password logins); everything else as JSON.
    const form = body instanceof URLSearchParams;
    if (body !== undefined) headers['content-type'] = form ? 'application/x-www-form-urlencoded' : 'application/json';
    if (typeof auth === 'string') headers.cookie = auth;
    else if (auth) Object.assign(headers, auth);
    const t0 = performance.now();
    let status = 0;
    const at = this.clock?.();
    const net = this.network;
    const rng = this.networkRng;
    const extra = net && rng ? net.extraMs(rng) : 0;
    const lostBefore = !!(net && rng && rng.chance(net.dropBefore));
    const lostAfter = !!(net && rng && !lostBefore && rng.chance(net.dropAfter));
    if (lostBefore) {
      const error = 'no connection (request lost on a bad network)';
      this.calls.push({ route: `${method} ${route}`, status: 0, ms: extra, ok: false, error, at });
      return { ok: false, status: 0, error, ms: extra };
    }
    try {
      const res = await this.options.fetch(this.baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : form ? (body as URLSearchParams).toString() : JSON.stringify(body),
        redirect: 'manual',
      });
      status = res.status;
      // Every cookie set, as "name=value; name2=value2" (attributes dropped).
      const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') ?? ''].filter(Boolean);
      const setCookie = cookies.length ? cookies.join(', ') : undefined;
      const cookiePairs = cookies.map((c) => c.split(';')[0].trim()).filter((c) => c.includes('='));
      let json: unknown;
      try {
        json = await res.json();
      } catch {
        json = undefined;
      }
      const u = this.options.unwrap(json, res);
      const ms = performance.now() - t0 + extra;
      if (lostAfter) {
        const error = 'no answer (connection dropped after the app got the request)';
        this.calls.push({ route: `${method} ${route}`, status: 0, ms, ok: false, error, at });
        return { ok: false, status: 0, error, ms };
      }
      this.calls.push({ route: `${method} ${route}`, status, ms, ok: u.ok, error: u.error, at });
      return { ok: u.ok, status, data: u.data as T, error: u.error, setCookie, cookiePairs, ms };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const ms = performance.now() - t0 + extra;
      this.calls.push({ route: `${method} ${route}`, status, ms, ok: false, error, at });
      return { ok: false, status, error, ms };
    }
  }
}

/** A logged-in account. Logs in lazily on first use and again if the cookie or token stops working. */
export class Session {
  private cookie: string | null = null;
  private loggingIn: Promise<boolean> | null = null;
  /** auth 'auto': the login gave a token (sent as a header) rather than cookies. */
  private bearer = false;
  /** Why the last login failed, for reports. */
  lastLoginError: string | undefined;

  constructor(
    private readonly client: ApiClient,
    readonly username: string,
    private readonly password: string,
  ) {}

  async login(): Promise<boolean> {
    if (this.cookie) return true;
    this.loggingIn ??= (async () => {
      const { loginPath, loginBody, sessionCookie, auth, tokenFrom, loginWith } = this.client.options;
      const r =
        loginWith === 'basic'
          ? await this.client.request(loginPath, 'POST', loginPath, undefined, { authorization: `Basic ${Buffer.from(`${this.username}:${this.password}`).toString('base64')}` })
          : await this.client.request(loginPath, 'POST', loginPath, loginBody(this.username, this.password));
      if (auth === 'auto') {
        // Whatever the app uses: a token in the answer, else every cookie it set.
        const token = r.ok ? tokenFrom(r.data) : undefined;
        this.bearer = !!token;
        this.cookie = token ?? (r.ok && r.cookiePairs?.length ? r.cookiePairs.join('; ') : null);
      } else if (auth === 'bearer') {
        const token = r.ok ? tokenFrom(r.data) : undefined;
        this.cookie = token ?? null;
      } else {
        const m = r.setCookie?.match(new RegExp(`${sessionCookie}=([^;]+)`));
        this.cookie = r.ok && m ? `${sessionCookie}=${m[1]}` : null;
      }
      this.lastLoginError = this.cookie ? undefined : (r.error ?? (r.ok ? 'login answered without a session' : `HTTP ${r.status}`));
      this.loggingIn = null;
      return this.cookie !== null;
    })();
    return this.loggingIn;
  }

  async call<T>(route: string, method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    if (!(await this.login())) return { ok: false, status: 401, error: `login failed for ${this.username}${this.lastLoginError ? ` (${this.lastLoginError})` : ''}` };
    let r = await this.client.request<T>(route, method, path, body, this.authHeader());
    if (r.status === 401) {
      this.cookie = null;
      if (await this.login()) r = await this.client.request<T>(route, method, path, body, this.authHeader());
    }
    return r;
  }

  /** Forget the login, e.g. after the app logs the user out. */
  reset(): void {
    this.cookie = null;
  }

  private authHeader(): string | Record<string, string> {
    return this.client.options.auth === 'bearer' || this.bearer ? { authorization: `${this.client.options.authPrefix} ${this.cookie}` } : this.cookie!;
  }

  get = <T>(route: string, path: string) => this.call<T>(route, 'GET', path);
  post = <T>(route: string, path: string, body: unknown) => this.call<T>(route, 'POST', path, body);
  put = <T>(route: string, path: string, body: unknown) => this.call<T>(route, 'PUT', path, body);
  patch = <T>(route: string, path: string, body?: unknown) => this.call<T>(route, 'PATCH', path, body);
  delete = <T>(route: string, path: string) => this.call<T>(route, 'DELETE', path);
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
