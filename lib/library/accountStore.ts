// The server-backed library for signed-in people. Same interface as the
// device store, so the library and playlist pages do not know the difference.
import { type Library, type Manifestation, type Playlist, type StoredAudio, isStoredAudio, parseLibrary } from "@/lib/library/model";
import { CHANGED, type LibraryStore } from "@/lib/library/store";

async function ok(res: Response): Promise<Response> {
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(j?.error ?? `Request failed (${res.status}).`);
  }
  return res;
}

const changed = () => window.dispatchEvent(new Event(CHANGED));
const pendingKey = (id: string) => `pendingAccountEdit:${id}`;
const pending = (id: string) => { try { return Number(window.sessionStorage.getItem(pendingKey(id))); } catch { return 0; } };
const remember = (id: string, n: number) => { try { window.sessionStorage.setItem(pendingKey(id), String(n)); } catch {} };
const forget = (id: string) => { try { window.sessionStorage.removeItem(pendingKey(id)); } catch {} };

export class AccountStore implements LibraryStore {
  readonly kind = "account" as const;

  async load(): Promise<Library> {
    const res = await ok(await fetch("/api/library", { cache: "no-store" }));
    return parseLibrary(await res.json());
  }

  private async put(m: Manifestation, audio: Blob | StoredAudio | null | undefined, deferChanged = false): Promise<void> {
    const form = new FormData();
    form.set("meta", JSON.stringify(m));
    // A recording the server already holds is adopted by key; its bytes never travel again.
    if (isStoredAudio(audio)) form.set("audioKey", audio.key);
    else if (audio) form.set("audio", audio, "audio");
    if (audio === null) form.set("removeAudio", "1");
    await ok(await fetch(`/api/library/manifestations/${m.id}`, { method: "PUT", body: form }));
    if (!deferChanged) changed();
  }

  saveManifestation(m: Manifestation, audio?: Blob | StoredAudio | null) {
    return this.put(m, audio ?? undefined);
  }

  async updateManifestation(m: Manifestation, audio?: Blob | null): Promise<number | undefined> {
    // For script edits (audio === null) defer changed() until after the edit POST so a concurrent
    // reload can't return a stale editCount and cause the next edit to reuse the same event id.
    const isScriptEdit = audio === null;
    await this.put(m, audio, isScriptEdit);
    if (isScriptEdit) {
      const n = pending(m.id) || (m.editCount ?? 0);
      const wasPending = pending(m.id) === n;
      remember(m.id, n);
      const postEdit = async (retry = wasPending) => {
        const res = await ok(await fetch(`/api/library/manifestations/${m.id}/edit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ editEventId: `edit:${m.id}:${n}`, retry }),
        }));
        const body = (await res.json()) as { editCount?: unknown };
        if (typeof body.editCount !== "number") throw new Error("Invalid edit count response.");
        return body.editCount;
      };
      try {
        const editCount = await postEdit();
        forget(m.id);
        changed();
        return editCount;
      } catch (error) {
        // A response can fail after the server accepts the event. Reload first,
        // then retry the same id only if this browser is still behind.
        try {
          await this.load();
        } catch {
          // The changed event below still lets an active view retry its reload.
        }
        try {
          // Count is aggregate: another tab may have advanced it, so it is
          // never proof that this occurrence committed. Replay this same id.
          const editCount = await postEdit(true);
          forget(m.id);
          changed();
          return editCount;
        } catch {
          // Preserve the initial error for the UI rather than masking it.
        }
        changed();
        throw error;
      }
    }
    return undefined;
  }

  async renameManifestation(id: string, title: string): Promise<void> {
    await ok(await fetch(`/api/library/manifestations/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    }));
    changed();
  }

  async deleteManifestation(id: string): Promise<void> {
    await ok(await fetch(`/api/library/manifestations/${id}`, { method: "DELETE" }));
    changed();
  }

  async getAudio(id: string): Promise<Blob | null> {
    const res = await fetch(`/api/library/manifestations/${id}/audio`);
    return res.ok ? res.blob() : null;
  }

  async savePlaylist(p: Playlist): Promise<void> {
    await ok(
      await fetch(`/api/library/playlists/${p.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p),
      }),
    );
    changed();
  }

  async deletePlaylist(id: string): Promise<void> {
    await ok(await fetch(`/api/library/playlists/${id}`, { method: "DELETE" }));
    changed();
  }
}
