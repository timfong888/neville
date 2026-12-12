import { Directory, File, Paths } from "expo-file-system";
import { makeFilePendingStore } from "./pendingStoreCore";

export type { PendingSave, PendingStore } from "./pendingStore.types";

// Files in the app's documents folder, beside the library: pending-saves/<id>.audio and <id>.json.
// They survive a force-quit and an app update, like the library itself.
// Every rule about names and order lives in pendingStoreCore, which the unit tests run.
function dir(): Directory {
  const d = new Directory(Paths.document, "pending-saves");
  if (!d.exists) d.create();
  return d;
}
const file = (name: string) => new File(dir(), name);

export const pendingStore = makeFilePendingStore({
  list: async () => dir().list().map((e) => e.name),
  readText: async (name) => (file(name).exists ? file(name).text() : null),
  readBytes: async (name) => (file(name).exists ? new Uint8Array(await file(name).arrayBuffer()) : null),
  async write(name, data) {
    const f = file(name);
    if (f.exists) f.delete();
    f.create();
    f.write(data);
  },
  async remove(name) {
    if (file(name).exists) file(name).delete();
  },
});
