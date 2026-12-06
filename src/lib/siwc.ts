// ARK Shoulder: "Sign in with ChatGPT" (the user's own ChatGPT plan, official OpenAI flow).
// The tokens never reach the window: the backend keeps them in the Windows Credential Manager.
import { invoke } from "@tauri-apps/api/core";

export interface SiwcStatus {
  signed_in: boolean;
  account: string | null;
}

/** Is the ChatGPT plan connected on this PC, and with which account. */
export function siwcStatus(): Promise<SiwcStatus> {
  return invoke<SiwcStatus>("siwc_status");
}

/** Opens the browser on OpenAI's sign-in page and resolves when the user is back. */
export function siwcSignIn(): Promise<SiwcStatus> {
  return invoke<SiwcStatus>("siwc_sign_in");
}

/** Deletes the ChatGPT tokens from this PC. */
export function siwcSignOut(): Promise<SiwcStatus> {
  return invoke<SiwcStatus>("siwc_sign_out");
}
