import { File as FileIcon, Folder, NotebookPen, Plug2, type LucideIcon } from "lucide-react";
import type { WorkspaceItem } from "../lib/types";
import i18n from "../i18n";

/** Something the library holds, as a person tells them apart: a file they added, text they wrote, a folder, a tool. */
export type LibraryKind = "document" | "note" | "folder" | "tool";

/** `detail` of a document written in the app (pasted text); the backend's `file_type`. */
export const NOTE_DETAIL = "note";

/** The kind a person sees. A note is a document the backend knows by its file type. */
export function libraryKindOf(item: Pick<WorkspaceItem, "kind" | "detail">): LibraryKind {
  if (item.kind === "folder") return "folder";
  if (item.kind === "server") return "tool";
  return item.detail === NOTE_DETAIL ? "note" : "document";
}

export interface KindLook {
  word: string;
  Icon: LucideIcon;
  /** The word and the icon. Text tokens, so they hold 4.5:1 in both themes (see `lib/contrast.test.ts`). */
  text: string;
  /** The tile behind the icon: the same colour at a low tint over the panel. */
  tile: string;
}

/*
 * All neutral (ARK style: no blue, violet or green that means nothing): the icon and the word say the kind.
 * Colour is kept for a problem (a missing file, a failed read), which the status line shows.
 */
// `word` is read when a row draws (a getter), so a language switch shows at once.
export const KIND_LOOK: Record<LibraryKind, KindLook> = {
  document: {
    get word() {
      return i18n.t("workspace:kind.document");
    },
    Icon: FileIcon,
    text: "text-muted-foreground",
    tile: "bg-muted",
  },
  note: {
    get word() {
      return i18n.t("workspace:kind.note");
    },
    Icon: NotebookPen,
    text: "text-muted-foreground",
    tile: "bg-muted",
  },
  folder: {
    get word() {
      return i18n.t("workspace:kind.folder");
    },
    Icon: Folder,
    text: "text-muted-foreground",
    tile: "bg-muted",
  },
  tool: {
    get word() {
      return i18n.t("workspace:kind.tool");
    },
    Icon: Plug2,
    text: "text-muted-foreground",
    tile: "bg-muted",
  },
};
