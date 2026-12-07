// ARK Shoulder: "Sign in with ChatGPT" (the user's own ChatGPT plan, official OpenAI flow).
// The tokens never reach the window: the backend keeps them in the Windows Credential Manager.
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { invoke } from "./invoke";

export interface SiwcStatus {
  signed_in: boolean;
  account: string | null;
}

/** The sign-in link the backend sends while it waits, and whether the browser opened it. */
export interface SiwcLoginLink {
  url: string;
  opened: boolean;
}

/** Event name, the same as `LOGIN_LINK_EVENT` in src-tauri/src/llm/openai_siwc.rs. */
export const SIWC_LOGIN_LINK_EVENT = "siwc_login_link";

/** Is the ChatGPT plan connected on this PC, and with which account. */
export function siwcStatus(): Promise<SiwcStatus> {
  return invoke<SiwcStatus>("siwc_status");
}

/** Opens the browser on OpenAI's sign-in page and resolves when the user is back. */
export function siwcSignIn(): Promise<SiwcStatus> {
  return invoke<SiwcStatus>("siwc_sign_in");
}

/** "Annulla": stops the waiting sign-in (the pending siwcSignIn rejects). */
export function siwcCancelSignIn(): Promise<void> {
  return invoke<void>("siwc_cancel_sign_in");
}

/** Receives the sign-in link to show with "Copia link" while the sign-in waits. */
export function onSiwcLoginLink(handler: (link: SiwcLoginLink) => void): Promise<UnlistenFn> {
  return listen<SiwcLoginLink>(SIWC_LOGIN_LINK_EVENT, (e) => handler(e.payload));
}

/** Deletes the ChatGPT tokens from this PC. */
export function siwcSignOut(): Promise<SiwcStatus> {
  return invoke<SiwcStatus>("siwc_sign_out");
}
