import { useEffect, useState } from "react";
import { listMemory, listWorkspaceMeetings } from "../../lib/ipc";
import type { MeetingSummary, MemoryItem, WorkspaceSummary } from "../../lib/types";
import { VoiceprintMark } from "../../voiceprint";
import i18n, { useT } from "../../i18n";
import { COLUMN } from "./column";

const clip = (s: string, n = 48) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Up to three questions made from what is really in the workspace; none when it is empty. */
export function buildExamples(meetingsIn: MeetingSummary[] | null | undefined, memoryIn: MemoryItem[] | null | undefined): string[] {
  const meetings = Array.isArray(meetingsIn) ? meetingsIn : [];
  const memory = Array.isArray(memoryIn) ? memoryIn : [];
  const saved = memory.filter((m) => m && m.status === "saved" && typeof m.title === "string" && m.title.trim());
  const people = saved.filter((m) => m.kind === "person");
  const open = saved.filter((m) => m.kind === "open_item");
  const titled = meetings.filter((m) => m && typeof m.title === "string" && m.title.trim() && m.segment_count > 0);
  const out: string[] = [];
  const add = (q: string | undefined) => q && !out.includes(q) && out.length < 3 && out.push(q);
  if (titled[0]) add(i18n.t("chat:start.decided", { title: clip(titled[0].title.trim()) }));
  if (people[0]) add(i18n.t("chat:start.promised", { name: clip(people[0].title.trim(), 32) }));
  if (open[0]) add(i18n.t("chat:start.stillOpen", { title: clip(open[0].title.trim(), 40) }));
  if (titled[1]) add(i18n.t("chat:start.summarize", { title: clip(titled[1].title.trim()) }));
  if (people[1]) add(i18n.t("chat:start.lastAsked", { name: clip(people[1].title.trim(), 32) }));
  if (titled[2]) add(i18n.t("chat:start.cameUp", { title: clip(titled[2].title.trim()) }));
  return out;
}

/** Always settles: a failed or odd answer from the backend just means no examples. */
async function safe<T>(job: () => Promise<T>): Promise<T | null> {
  try {
    return await job();
  } catch {
    return null;
  }
}

export function useExamples(workspaceId: string): string[] {
  const [examples, setExamples] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    setExamples([]);
    void (async () => {
      const [page, memory] = await Promise.all([safe(() => listWorkspaceMeetings(workspaceId, null, 6, 0)), safe(() => listMemory(workspaceId))]);
      if (!alive) return;
      try {
        setExamples(buildExamples(page?.meetings, memory));
      } catch {
        setExamples([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [workspaceId]);
  return examples;
}

/**
 * True when the AI has nothing of this workspace to read yet: no meeting and nothing in the Library (nor in General's,
 * when the workspace takes it in). The start screen then does not offer questions about meetings that do not exist.
 */
export function workspaceIsBare(
  workspace: WorkspaceSummary | null,
  workspaces: WorkspaceSummary[],
  itemCount: number | null | undefined,
): boolean {
  if (!workspace) return false;
  const items = typeof itemCount === "number" ? itemCount : workspace.item_count;
  if (workspace.meeting_count > 0 || items > 0) return false;
  if (!workspace.include_general || workspace.keep_separate) return true;
  const general = workspaces.find((w) => w.is_default && w.id !== workspace.id);
  return !general || (general.meeting_count === 0 && general.item_count === 0);
}

/** The empty chat: the workspace's name and voiceprint, quietly. The composer below is the focus. */
export function StartHeading({ workspace, bare = false }: { workspace: WorkspaceSummary | null; bare?: boolean }) {
  const t = useT("chat");
  return (
    <div className={`${COLUMN} px-0 pb-4`}>
      <div className="flex items-center gap-2.5">
        {workspace && <VoiceprintMark id={workspace.id} hue={workspace.color} size={18} />}
        {/* What to do here, in words: the workspace's name is already the page title. */}
        <h2 className="ui-section text-foreground">{bare ? t("start.headingBare") : t("start.heading")}</h2>
      </div>
      {bare && <p className="ui-body mt-1.5 text-muted-foreground">{t("start.bareHint")}</p>}
    </div>
  );
}

export function ExampleQuestions({ questions, onPick }: { questions: string[]; onPick: (q: string) => void }) {
  const t = useT("chat");
  if (questions.length === 0) return null;
  return (
    <div className={`${COLUMN} pt-4`}>
      <p className="ui-meta pb-1 text-muted-foreground">{t("start.tryAsking")}</p>
      <ul>
        {questions.map((q) => (
          <li key={q}>
            <button
              type="button"
              onClick={() => onPick(q)}
              className="ui-body w-full rounded-md px-2 py-1.5 text-left text-foreground/85 outline-none transition-colors hover:bg-accent hover:text-foreground ui-focus ui-r-md"
            >
              {q}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
