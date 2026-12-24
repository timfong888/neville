import { Asset } from "expo-asset";
import { File, Paths } from "expo-file-system";
import type { MusicId } from "@/lib/music";
import { musicAsset } from "./musicAssets";

/** WCSession uses the source basename, so copy Metro's hashed asset to a stable name. */
export async function watchMusicFile(id: MusicId): Promise<string> {
  const asset = Asset.fromModule(musicAsset(id));
  await asset.downloadAsync();
  if (!asset.localUri) throw new Error("Music asset is unavailable");
  const destination = new File(Paths.document, `watch-music-${id}.mp3`);
  if (!destination.exists) new File(asset.localUri).copy(destination);
  return destination.uri;
}
