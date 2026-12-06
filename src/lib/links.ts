/**
 * ARK Shoulder's public repository, shared by the screens that link to it. Empty until the
 * repository exists: every screen then hides its links (no more links to upstream NexQ).
 */
export const NEXQ_REPO_URL: string = "";

/** The same page Settings -> About opens for "report a problem" (empty: no link). */
export const NEXQ_NEW_ISSUE_URL = NEXQ_REPO_URL ? `${NEXQ_REPO_URL}/issues/new/choose` : "";
