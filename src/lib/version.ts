// NexQ version — update on every release / significant fix.
// Displayed in the launcher footer and about page.
export const NEXQ_VERSION = "0.1.2";
export const NEXQ_BUILD_DATE = "2026-12-15";
/** When this build was made (ISO, set by Vite at build time); empty where it isn't defined. */
export const NEXQ_BUILD_TIME: string = typeof __BUILD_TIME__ !== "undefined" ? __BUILD_TIME__ : "";
export const NEXQ_DEVELOPER = "ARK, su base NexQ di Vahid Alizadeh";
