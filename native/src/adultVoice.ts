// The device's "Adult voice" switch. It only matters to an allowlisted account: off means the
// account's requests take the standard path, so the chosen voice records.
import { kv } from "./seams/kv";

const KEY = "nv_adult_voice";

export const adultVoiceOff = async (): Promise<boolean> => (await kv.get(KEY)) === "off";

export const setAdultVoiceOff = (off: boolean): Promise<boolean> => kv.set(KEY, off ? "off" : "on");
