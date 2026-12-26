import { EncodingType, readAsStringAsync } from "expo-file-system/legacy";

/** Reads a saved vocal take (from older studio saves) as base64 for playback. */
export async function vocalFileBase64(uri: string): Promise<string> {
  return readAsStringAsync(uri, { encoding: EncodingType.Base64 });
}
