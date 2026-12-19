// -----
// A full-screen dialog opened from the finding sheet marks itself, so the sheet
// under it does not slide aside as it does for a centred dialog. The class is
// written out in full because Tailwind reads class names from the source text.
// -----
export const FULL_SCREEN_DIALOG = {
  props: { "data-full-screen-dialog": "" },
  sheetClassName: "[:root:has([data-full-screen-dialog])_&]:right-0",
} as const;
