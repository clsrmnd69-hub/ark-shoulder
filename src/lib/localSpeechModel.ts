// The speech model of the first run (Parakeet on this PC) and where its download stands.
// Shared by the wizard's speech step, its footer, and the third step of the main screen.
import { useConfigStore } from "../stores/configStore";
import { useSttSetupStore } from "../stores/sttSetupStore";
import { isBusy, selectDownload, useLocalDownloadStore } from "../stores/localDownloadStore";
import { FRESH_INSTALL_ENGINE, FRESH_INSTALL_MODEL } from "./freshInstall";

/** The smaller English model ("Parakeet 110M, English, 100 MB"). */
export const SMALL_MODEL = "parakeet-tdt-ctc-110m-int8";
export const LARGE_MODEL = FRESH_INSTALL_MODEL;

export const MODELS = [
  { id: LARGE_MODEL, key: "large", fallbackMb: 465 },
  { id: SMALL_MODEL, key: "small", fallbackMb: 100 },
] as const;


/**
 * The model the speech step is about and where its download stands. The wizard's footer reads it too,
 * so "Next" can say "Download and continue" while the model is not on this PC yet.
 */
export function useLocalModel() {
  const config = useConfigStore((s) => s.meetingAudioConfig);
  const engines = useSttSetupStore((s) => s.engines);
  const byKey = useLocalDownloadStore((s) => s.byKey);
  // The model the person is looking at: the one a side already uses, else the recommended one.
  const configured = [config?.you, config?.them].find((p) => p?.stt_provider === FRESH_INSTALL_ENGINE)?.local_model_id;
  const modelId = MODELS.some((m) => m.id === configured) ? (configured as string) : LARGE_MODEL;
  const info = engines?.find((e) => e.engine === FRESH_INSTALL_ENGINE)?.models.find((m) => m.id === modelId);
  const downloaded = info?.is_downloaded ?? null; // null: not read yet
  const download = selectDownload(byKey, FRESH_INSTALL_ENGINE, modelId);
  const busy = isBusy(download);
  const ready = downloaded === true || download.phase === "complete";
  const start = () => void useLocalDownloadStore.getState().start(FRESH_INSTALL_ENGINE, modelId);
  /** Not on this PC and not downloading: the step's main action is to download it. */
  const needsDownload = downloaded === false && !busy && !ready;
  return { modelId, info, downloaded, download, busy, ready, start, needsDownload };
}

