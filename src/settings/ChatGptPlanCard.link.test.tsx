// "Accedi con ChatGPT" never leaves the user stuck: while the sign-in waits the card shows the
// full link with "Copia link" and "Annulla" (as Codex CLI, gh and Claude Code), says clearly when
// the browser did not open, and "Annulla" also stops the wait in the backend.

import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SiwcLoginLink, SiwcStatus } from "../lib/siwc";

const LOGIN_URL =
  "https://auth.openai.com/api/accounts/authorize?response_type=code&client_id=dynamic_agent_client&redirect_uri=http%3A%2F%2F127.0.0.1%3A51234%2Fauth%2Fcallback&scope=openid+profile+email+offline_access+resource.invoke+chatgpt.tokens.use.direct&resource=https%3A%2F%2Fapi.openai.com%2Fv1&state=s&nonce=n&code_challenge=c&code_challenge_method=S256&ext_agent_host_id=urn%3Auuid%3Ax&agent_name_hint=ARK+Shoulder";

const h = vi.hoisted(() => ({
  linkHandler: null as null | ((l: SiwcLoginLink) => void),
  resolveSignIn: null as null | ((s: SiwcStatus) => void),
  rejectSignIn: null as null | ((e: unknown) => void),
  cancel: vi.fn(async () => undefined),
  invoke: vi.fn(async () => undefined),
  writeText: vi.fn(async () => undefined),
}));

vi.mock("../lib/siwc", () => ({
  siwcStatus: async () => ({ signed_in: false, account: null }),
  siwcSignIn: () =>
    new Promise<SiwcStatus>((resolve, reject) => {
      h.resolveSignIn = resolve;
      h.rejectSignIn = reject;
    }),
  siwcSignOut: async () => ({ signed_in: false, account: null }),
  siwcCancelSignIn: () => h.cancel(),
  onSiwcLoginLink: async (fn: (l: SiwcLoginLink) => void) => {
    h.linkHandler = fn;
    return () => {
      h.linkHandler = null;
    };
  },
}));
vi.mock("../lib/invoke", () => ({ invoke: (...a: unknown[]) => h.invoke(...(a as [])) }));

import { ChatGptPlanCard } from "./ChatGptPlanCard";

describe("ChatGptPlanCard: sign-in link while waiting", () => {
  beforeEach(() => {
    h.cancel.mockClear();
    h.invoke.mockClear();
    h.writeText.mockClear();
    Object.defineProperty(navigator, "clipboard", { value: { writeText: h.writeText }, configurable: true });
  });
  afterEach(() => cleanup());

  async function startSignIn() {
    render(<ChatGptPlanCard />);
    const button = await screen.findByRole("button", { name: /^(accedi con chatgpt|sign in with chatgpt)$/i });
    fireEvent.click(button);
    await waitFor(() => expect(h.linkHandler).not.toBeNull());
  }

  it("shows the full link with Copia link and Annulla, and copies the exact link", async () => {
    await startSignIn();
    expect(screen.getByTestId("siwc-link-box")).toBeInTheDocument();
    act(() => h.linkHandler!({ url: LOGIN_URL, opened: true }));
    const field = await screen.findByDisplayValue(LOGIN_URL);
    expect(field).toHaveAttribute("readonly");
    fireEvent.click(screen.getByRole("button", { name: /copia link|copy link/i }));
    await waitFor(() => expect(h.writeText).toHaveBeenCalledWith(LOGIN_URL));
    expect(screen.getByRole("button", { name: /annulla|cancel/i })).toBeInTheDocument();
  });

  it("says clearly when the browser did not open", async () => {
    await startSignIn();
    act(() => h.linkHandler!({ url: LOGIN_URL, opened: false }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByDisplayValue(LOGIN_URL)).toBeInTheDocument();
  });

  it("Annulla stops the wait in the backend and hides the link", async () => {
    await startSignIn();
    act(() => h.linkHandler!({ url: LOGIN_URL, opened: true }));
    await screen.findByDisplayValue(LOGIN_URL);
    fireEvent.click(screen.getByRole("button", { name: /annulla|cancel/i }));
    expect(h.cancel).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId("siwc-link-box")).not.toBeInTheDocument());
    await act(async () => h.rejectSignIn?.({ code: "siwc.cancelled" }));
    expect(screen.queryByDisplayValue(LOGIN_URL)).not.toBeInTheDocument();
  });

  it("Apri di nuovo opens the same link through the backend", async () => {
    await startSignIn();
    act(() => h.linkHandler!({ url: LOGIN_URL, opened: false }));
    await screen.findByDisplayValue(LOGIN_URL);
    fireEvent.click(screen.getByRole("button", { name: /apri di nuovo|open in the browser again/i }));
    await waitFor(() => expect(h.invoke).toHaveBeenCalledWith("open_external_url", { url: LOGIN_URL }));
  });
});
