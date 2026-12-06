// ARK Shoulder: replaces tauri-plugin-shell. "@tauri-apps/plugin-shell" is an alias of this
// file (vite.config.ts and tsconfig.json), so the existing `import { open } from
// "@tauri-apps/plugin-shell"` call sites keep working. The Rust side opens only https links.
import { invoke } from "@tauri-apps/api/core";

/** Opens an https link in the default browser. Anything else is refused by the app. */
export async function open(url: string): Promise<void> {
  await invoke("open_external_url", { url });
}
