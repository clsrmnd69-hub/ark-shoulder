import { describe, it, expect } from "vitest";
import { HELP_PROBLEMS } from "./HelpDialog";

const LOCALE_FILES = import.meta.glob<{ helpGuide?: Record<string, any> }>("../i18n/locales/*/launcher.json", {
  eager: true,
  import: "default",
});

describe("Help guide: every common problem is answered in every language", () => {
  const entries = Object.entries(LOCALE_FILES);
  it("finds all 9 languages", () => {
    expect(entries.length).toBe(9);
  });
  for (const [path, file] of entries) {
    const locale = path.split("/").slice(-2, -1)[0];
    it(`${locale}: each problem has a question, an answer and, when it opens a page, a button label`, () => {
      const guide = file.helpGuide ?? {};
      for (const key of ["partsLabel", "partStart", "partProblems", "problemsIntro"]) {
        expect(typeof guide[key], `${locale} helpGuide.${key}`).toBe("string");
      }
      for (const { id, tab } of HELP_PROBLEMS) {
        const entry = guide.problems?.[id];
        expect(entry?.q, `${locale} ${id}.q`).toBeTruthy();
        expect(entry?.a, `${locale} ${id}.a`).toBeTruthy();
        if (tab) expect(entry?.go, `${locale} ${id}.go`).toBeTruthy();
        else expect(entry?.go, `${locale} ${id}.go`).toBeUndefined();
      }
    });
  }
});
