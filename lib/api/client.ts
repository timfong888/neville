// A typed client for Neville's own /api routes. Framework-free: it needs only
// `fetch` and `FormData`, so the native app and tests can use it. The base URL
// and the auth headers are injected, because a phone has no page origin and
// keeps its session in secure storage rather than in a browser cookie jar.
import { type Library, type Manifestation, type Playlist, parseLibrary } from "@/lib/library/model";

export type PackInfo = { id: string; credits: number; price: string };

/** A single voice entry returned by /api/voices. Mirrors lib/voices.ts Voice. */
export type ServerVoice = {
  id: string;
  provider: string;
  model: string;
  voice: string;
  name: string;
  label: string;
  desc?: string;
  sample: string;
  enabled: boolean;
  generate: boolean;
  atomic?: boolean;
  tier: string;
  adultOnly?: boolean;
  gender?: "male" | "female";
  pitch?: "Low" | "Medium" | "High";
  language?: string;
};

export type VoicesResponse = { voices: ServerVoice[]; default: string };
export type PurchaseItem = { id: string; product: string; date: string; price: string };
export type CreditsResponse = {
  balance: number;
  unlimited: boolean;
  paywallEnabled: boolean;
  signInRequired: boolean;
  packs: PackInfo[];
  /** How many recordings this account has made (spend rows in the ledger). */
  madeCount?: number;
  /** True when the account has at least one real purchase row in the ledger (delta > 0). */
  hasPurchased?: boolean;
  /** Paid purchase rows, newest first. */
  purchases?: PurchaseItem[];
};

/** Safe fields retained from an unsuccessful API response. */
export type ApiErrorData = {
  code?: string;
  balance?: number;
  creditReturned?: boolean;
  /** Actionable suggestions shown below the error message, when the server sent them. */
  hint?: string;
  /** First 8 hex chars of the attempt_id; shown to the user as a support reference. */
  supportCode?: string;
  /** The full attempt UUID, from X-Attempt-Id header or body. */
  attemptId?: string;
  /** Short build tag from X-Build, when the server sent it on the error response. */
  build?: string;
  /** Plain-language reason returned by the server for a content_policy gate block. */
  reason?: string;
};

export type AccountState = {
  enabled: boolean;
  user: { id: string; name: string; email: string; image: string | null } | null;
  missing?: string[];
  providers?: ("google" | "apple")[];
  /** True when the signed-in user is on the relaxed minor-word filter allowlist. */
  relaxed?: boolean;
};

/** What a `POST /api/manifest` or `/api/rerecord` returns: the recording and what it was made from. */
export type Recording = {
  /** The audio bytes. The caller writes them to a file or hands them to a player. */
  audio: ArrayBuffer;
  mime: string;
  lines: string[];
  voiceId: string;
  /** The voice the client requested; may differ from voiceId when the server used a fallback. */
  requestedVoiceId?: string;
  /** "adult" only when the configured allowlisted-adult voice route was used. */
  voiceRoute?: "adult";
  /** Provider identifier for the configured adult route; omitted on the normal route. */
  voiceProvider?: string;
  source: string;
  /** Why the template was used; set when source is "template". */
  reason?: string;
  /** The minor word that caused a withheld result, for guidance text. */
  term?: string;
  /** Line start times as fractions of the clip, when the server sent sound ones. */
  starts?: number[];
  /** Where each line's speech ends as a share (0–1), when the server sent them. */
  lineEnds?: number[];
  /** 2–5 word title from the model, via X-Title (base64 UTF-8). Absent for templates. */
  title?: string;
  /** Credits balance after charging. "unlimited" for testers, digit string, or absent when not sent. */
  creditsBalance?: string | null;
  /** Which writing mode produced this script: "exact" or absent when enhance. */
  scriptMode?: "exact";
  /** The attempt ID echoed back by the server. */
  attemptId?: string;
  /** Short build tag from X-Build, when the server sent it. */
  build?: string;
};

/** Thrown for any non-2xx response. `lines` is the written script when only the voice failed. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly lines?: string[],
    readonly data?: ApiErrorData,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * A file to upload: a Blob on the web; on a phone, a Blob or an object with `bytes()` (Expo's `File`
 * from expo-file-system). Expo SDK 58's fetch rejects React Native's `{ uri, name, type }` shape.
 */
export type FileLike = Blob | { bytes(): Promise<Uint8Array> | Uint8Array };

export type ApiOptions = {
  /** For example `https://getneville.vercel.app`. No trailing slash needed. */
  baseUrl: string;
  /** Extra headers for every request: the session cookie, and the origin on a phone. May be async. */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  /** `"omit"` on a phone: its cookie jar must not add a second Cookie header to the one we send. */
  credentials?: RequestCredentials;
  /** Defaults to the global `fetch`. Tests inject their own. */
  fetch?: typeof fetch;
};

export type WishRequest = {
  want: string;
  name?: string;
  voiceId?: string;
  variant?: number;
  pace?: unknown;
  tone?: unknown;
  speedStep?: unknown;
  cadenceStep?: unknown;
  /** "exact" keeps the person's own sentences unchanged; "enhance" (default) uses AI. */
  scriptMode?: "exact" | "enhance";
};

export type DeepenRequest = {
  parentId: string;
  want: string;
  /** True when `want` is a full recording script. Allows the server fallback path to
   *  bypass the legacy-client length heuristic (≤280 chars → assume wish, not script). */
  isScript?: boolean;
  focus: string;
  name: string;
  voiceId: string;
  durationMinutes: 3 | 5 | 10;
  variant?: number;
  tone?: string;
  speedStep?: unknown;
  cadenceStep?: unknown;
};

/** What POST /api/deepen returns. Extends Recording with variation-specific fields. */
export type VariationRecording = Recording & {
  /** Client-generated id to use when saving to the library. */
  id?: string;
  /** Normalised "I am" focus text. */
  focus?: string;
  /** Duration that was used. */
  durationMinutes?: 3 | 5 | 10;
  /** True when the writer reused the source script after all model attempts failed. */
  fallbackUsed?: boolean;
};

/** Line start times from the `X-Line-Starts` header, or undefined unless they are all sound. */
export function readStarts(header: string | null, count: number): number[] | undefined {
  try {
    const v = JSON.parse(header ?? "null");
    const ok =
      Array.isArray(v) &&
      v.length === count &&
      v.every((n) => typeof n === "number" && n >= 0 && n <= 1) &&
      v.every((n, i) => i === 0 || n >= v[i - 1]);
    return ok ? v : undefined;
  } catch {
    return undefined;
  }
}

/** Line end times from the `X-Line-Ends` header, or undefined unless they are all sound. */
export function readEnds(header: string | null, count: number): number[] | undefined {
  try {
    const v = JSON.parse(header ?? "null");
    const ok =
      Array.isArray(v) &&
      v.length === count &&
      v.every((n) => typeof n === "number" && n >= 0 && n <= 1) &&
      v.every((n, i) => i === 0 || n >= v[i - 1]);
    return ok ? v : undefined;
  } catch {
    return undefined;
  }
}

/** The script from the `X-Script` header: base64 of UTF-8 JSON, an array of strings. */
export function readScript(header: string | null): string[] {
  const bin = atob(header ?? "");
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const lines = JSON.parse(new TextDecoder().decode(bytes));
  if (!Array.isArray(lines) || !lines.every((l) => typeof l === "string")) throw new Error("bad script");
  return lines;
}

/** The title from the `X-Title` header: base64 of UTF-8 string. Undefined when missing or unreadable. */
export function readTitle(header: string | null): string | undefined {
  if (!header) return undefined;
  try {
    const bin = atob(header);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes) || undefined;
  } catch {
    return undefined;
  }
}

export function createApi(opts: ApiOptions) {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const doFetch = opts.fetch ?? fetch;

  async function call(path: string, init: RequestInit = {}): Promise<Response> {
    const extra = (await opts.headers?.()) ?? {};
    const res = await doFetch(`${base}${path}`, { cache: "no-store", ...(opts.credentials ? { credentials: opts.credentials } : {}), ...init, headers: { ...extra, ...(init.headers as Record<string, string>) } });
    if (res.ok) return res;
    const j = (await res.json().catch(() => null)) as { error?: string; code?: string; reason?: string; lines?: unknown; balance?: unknown; creditReturned?: unknown; hint?: unknown; supportCode?: unknown; attemptId?: unknown } | null;
    const lines = Array.isArray(j?.lines) && j.lines.every((l) => typeof l === "string") ? (j.lines as string[]) : undefined;
    const supportCode = typeof j?.supportCode === "string" && j.supportCode
      ? j.supportCode
      : (res.headers.get("X-Support-Code") ?? undefined);
    const attemptId = typeof j?.attemptId === "string" && j.attemptId
      ? j.attemptId
      : (res.headers.get("X-Attempt-Id") ?? undefined);
    const build = res.headers.get("X-Build") ?? undefined;
    const data = j
      ? {
          ...(typeof j.code === "string" ? { code: j.code } : {}),
          ...(typeof j.balance === "number" ? { balance: j.balance } : {}),
          ...(j.creditReturned === true ? { creditReturned: true } : {}),
          ...(typeof j.hint === "string" && j.hint ? { hint: j.hint } : {}),
          ...(supportCode ? { supportCode } : {}),
          ...(attemptId ? { attemptId } : {}),
          ...(build ? { build } : {}),
          ...(typeof j.reason === "string" && j.reason ? { reason: j.reason } : {}),
        }
      : undefined;
    throw new ApiError(j?.error ?? `Request failed (${res.status}).`, res.status, j?.code, lines, data);
  }

  const json = (body: unknown): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  /** `lines` is the script already known to the caller; `/api/rerecord` does not send `X-Script` back. */
  async function recording(res: Response, lines?: string[]): Promise<Recording> {
    const script = lines ?? readScript(res.headers.get("X-Script"));
    const reason = res.headers.get("X-Script-Reason") ?? undefined;
    const title = readTitle(res.headers.get("X-Title"));
    const term = res.headers.get("X-Script-Term") ?? undefined;
    const creditsBalanceHeader = res.headers.get("X-Credits-Balance");
    const scriptModeHeader = res.headers.get("X-Script-Mode");
    const attemptId = res.headers.get("X-Attempt-Id") ?? undefined;
    const build = res.headers.get("X-Build") ?? undefined;
    // Large Deepen recordings: route uploads to blob and returns JSON {audioUrl, mime}.
    const ct = res.headers.get("content-type") ?? "";
    let audio: ArrayBuffer;
    let mime: string;
    if (ct.includes("application/json")) {
      const j = (await res.json()) as { audioUrl: string; mime: string };
      mime = j.mime;
      // Strip the origin so call() can prepend the configured base and add auth
      // headers. The serving endpoint (/api/deepen/audio) authenticates the user.
      let audioPath: string;
      try {
        const u = new URL(j.audioUrl);
        audioPath = u.pathname + u.search;
      } catch {
        audioPath = j.audioUrl;
      }
      audio = await (await call(audioPath)).arrayBuffer();
    } else {
      audio = await res.arrayBuffer();
      mime = ct || "audio/mpeg";
    }
    return {
      audio,
      mime,
      lines: script,
      voiceId: res.headers.get("X-Voice-Id") ?? "",
      requestedVoiceId: res.headers.get("X-Requested-Voice-Id") ?? undefined,
      ...(res.headers.get("X-Voice-Route") === "adult" ? { voiceRoute: "adult" as const } : {}),
      ...(res.headers.get("X-Voice-Provider") ? { voiceProvider: res.headers.get("X-Voice-Provider")! } : {}),
      source: res.headers.get("X-Script-Source") ?? "",
      ...(reason !== undefined ? { reason } : {}),
      ...(title !== undefined ? { title } : {}),
      ...(term !== undefined ? { term } : {}),
      starts: readStarts(res.headers.get("X-Line-Starts"), script.length),
      lineEnds: readEnds(res.headers.get("X-Line-Ends"), script.length),
      ...(creditsBalanceHeader !== null ? { creditsBalance: creditsBalanceHeader } : {}),
      ...(scriptModeHeader === "exact" ? { scriptMode: "exact" as const } : {}),
      ...(attemptId ? { attemptId } : {}),
      ...(build ? { build } : {}),
    };
  }

  function withAttemptId(init: RequestInit, attemptId?: string): RequestInit {
    if (!attemptId) return init;
    return { ...init, headers: { ...(init.headers as Record<string, string>), "X-Attempt-Id": attemptId } };
  }

  return {
    /** Whether accounts are on, and who is signed in. */
    async account(): Promise<AccountState> {
      return (await (await call("/api/account")).json()) as AccountState;
    },
    /**
     * Deletes the signed-in account and everything in it. `appleAuthorizationCode` is a fresh code from
     * the Sign in with Apple sheet; with it the server can revoke the Apple grant (#98).
     */
    async deleteAccount(opts: { appleAuthorizationCode?: string } = {}): Promise<void> {
      const code = opts.appleAuthorizationCode;
      await call("/api/account", code ? { ...json({ appleAuthorizationCode: code }), method: "DELETE" } : { method: "DELETE" });
    },

    /** A wish in; a script and its recording out. One paid request. */
    async manifest(req: WishRequest, opts: { attemptId?: string; signal?: AbortSignal } = {}): Promise<Recording> {
      const { attemptId, signal } = opts;
      return recording(await call("/api/manifest", { ...withAttemptId(json(req), attemptId), ...(signal ? { signal } : {}) }));
    },
    /** Records an existing script again, in one voice. */
    async rerecord(lines: string[], voiceId: string, opts: { speedStep?: unknown; cadenceStep?: unknown; tone?: string; listenerName?: string; attemptId?: string } = {}): Promise<Recording> {
      const { attemptId, ...rest } = opts;
      return recording(await call("/api/rerecord", withAttemptId(json({ lines, voiceId, ...rest }), attemptId)), lines);
    },

    /** Creates a guided-visualization variation of a recording. */
    async deepen(req: DeepenRequest, opts: { attemptId?: string } = {}): Promise<VariationRecording> {
      const res = await call("/api/deepen", withAttemptId(json(req), opts.attemptId));
      let lines: string[] = [];
      const h = res.headers.get("X-Script-Lines");
      if (h) {
        let p: unknown;
        try { p = JSON.parse(h); } catch { throw new Error("X-Script-Lines is not valid JSON"); }
        if (Array.isArray(p) && p.every((l) => typeof l === "string")) lines = p as string[]; else throw new Error("X-Script-Lines is not a string array");
      }
      if (!lines.length) console.warn("[deepen_client] deepen response has no script lines");
      const rawTitleHeader = res.headers.get("X-Script-Title") ?? undefined;
      // escapeTitleHeader escapes chars > Latin-1 and backslash as \uXXXX; Latin-1 chars
      // pass through unchanged so old native clients read them correctly. JSON.parse handles
      // both the escaped sequences and plain Latin-1 characters in the string.
      const titleHeader = rawTitleHeader
        ? (() => { try { return JSON.parse('"' + rawTitleHeader.replace(/"/g, '\\"') + '"') as string; } catch { return rawTitleHeader; } })()
        : undefined;
      const focus = res.headers.get("X-Variation-Focus") ?? undefined;
      const rawDur = Number(res.headers.get("X-Variation-Duration") ?? "5");
      const durationMinutes = ([3, 5, 10] as const).includes(rawDur as 3 | 5 | 10) ? (rawDur as 3 | 5 | 10) : undefined;
      const base = await recording(res, lines);
      return { ...base, title: titleHeader, focus, durationMinutes, fallbackUsed: res.headers.get("X-Script-Source") === "fallback" };
    },

    async credits(): Promise<CreditsResponse> {
      return (await (await call("/api/credits")).json()) as CreditsResponse;
    },

    /** The signed-in user's profile first name and plan. */
    async profileName(): Promise<{ firstName: string; plan: string }> {
      return (await (await call("/api/profile")).json()) as { firstName: string; plan: string };
    },
    /** Updates the signed-in user's first name. */
    async saveProfileName(firstName: string): Promise<void> {
      await call("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ firstName }) });
    },

    async voices(): Promise<VoicesResponse> {
      return (await (await call("/api/voices")).json()) as VoicesResponse;
    },
    async status(): Promise<unknown> {
      return (await call("/api/status")).json();
    },

    /** Fire a client-side telemetry event (e.g. attempt_failed on a network error). Best-effort. */
    async clientEvent(event: string, props: { attempt_id?: string; route?: string; reason?: string; stage?: string; reason_code?: string } = {}): Promise<void> {
      try {
        await call("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ event, ...props }) });
      } catch { /* fire-and-forget */ }
    },

    library: {
      async load(): Promise<Library> {
        return parseLibrary(await (await call("/api/library")).json());
      },
      /** `audio` undefined keeps the stored recording; null removes it. */
      async putManifestation(m: Manifestation, audio?: FileLike | null): Promise<void> {
        const form = new FormData();
        // `append`, not `set`: React Native's FormData has no `set`.
        form.append("meta", JSON.stringify(m));
        if (audio) (form as { append(k: string, v: unknown, name?: string): void }).append("audio", audio, "audio");
        if (audio === null) form.append("removeAudio", "1");
        await call(`/api/library/manifestations/${encodeURIComponent(m.id)}`, { method: "PUT", body: form });
      },
      async deleteManifestation(id: string): Promise<void> {
        await call(`/api/library/manifestations/${encodeURIComponent(id)}`, { method: "DELETE" });
      },
      /** Idempotently increments the edit count for `id`. Returns the new count (N445). */
      async notifyScriptEdit(id: string, editEventId: string): Promise<number> {
        const res = await call(`/api/library/manifestations/${encodeURIComponent(id)}/edit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ editEventId }),
        });
        return ((await res.json()) as { editCount: number }).editCount;
      },
      /** The stored recording, or null when there is none. */
      async audio(id: string): Promise<ArrayBuffer | null> {
        try {
          return await (await call(`/api/library/manifestations/${encodeURIComponent(id)}/audio`)).arrayBuffer();
        } catch (e) {
          if (e instanceof ApiError && e.status === 404) return null;
          throw e;
        }
      },
      async putPlaylist(p: Playlist): Promise<void> {
        await call(`/api/library/playlists/${encodeURIComponent(p.id)}`, { ...json(p), method: "PUT" });
      },
      async deletePlaylist(id: string): Promise<void> {
        await call(`/api/library/playlists/${encodeURIComponent(id)}`, { method: "DELETE" });
      },
    },
  };
}

export type Api = ReturnType<typeof createApi>;
