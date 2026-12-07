import { Dialog, Button, Kbd } from "../ui";
import { useConfigStore } from "../stores/configStore";
import { formatShortcut } from "../lib/shortcutLabel";
import { useT } from "../i18n";

/**
 * "Help": the short guide behind the Help button of the main window. The five things to know, in order,
 * and the few keys worth remembering. Everything here is plain text; Settings keeps the full list of keys.
 */
export function HelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT("launcher");
  const hotkeys = useConfigStore((s) => s.hotkeys);
  const space = t("helpGuide.keySpace");
  const key = (k: string) => k.replace(/\bSpace\b/g, space);
  const steps = ["one", "two", "three", "four", "five"] as const;
  const keys: Array<[string, string]> = [
    [formatShortcut("CmdOrCtrl+M"), t("helpGuide.keyStart")],
    [key(hotkeys?.mode_assist ?? "Space"), t("helpGuide.keyAssist")],
    [formatShortcut("CmdOrCtrl+B"), t("helpGuide.keyPanel")],
    [formatShortcut("CmdOrCtrl+,"), t("helpGuide.keySettings")],
  ];
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("helpGuide.title")}
      description={t("helpGuide.intro")}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t("helpGuide.close")}
        </Button>
      }
    >
      <ol className="ui-body space-y-3">
        {steps.map((s, i) => (
          <li key={s} className="flex gap-3">
            <span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/50 text-sm font-semibold text-foreground">
              {i + 1}
            </span>
            <span>
              <span className="block font-semibold text-foreground">{t(`helpGuide.${s}.title`)}</span>
              <span className="block text-muted-foreground">{t(`helpGuide.${s}.body`)}</span>
            </span>
          </li>
        ))}
      </ol>
      <h3 className="ui-section mt-5 text-foreground">{t("helpGuide.keysTitle")}</h3>
      <ul className="ui-body mt-2 space-y-1.5">
        {keys.map(([k, what]) => (
          <li key={what} className="flex items-center gap-3">
            <Kbd className="min-w-[4.5rem] justify-center">{k}</Kbd>
            <span className="text-foreground">{what}</span>
          </li>
        ))}
      </ul>
      <p className="ui-body mt-4 text-muted-foreground">{t("helpGuide.more")}</p>
    </Dialog>
  );
}
