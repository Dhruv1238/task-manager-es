/**
 * Live mode switch. When VITE_HIVE_AI_URL is set (e.g. http://localhost:8000)
 * the prototype reads everything from the hive-intel service and plays real
 * pipeline runs; when it is unset nothing is fetched and the static JSON
 * walkthrough behaves exactly as before.
 */
export const HIVE_API = (import.meta.env.VITE_HIVE_AI_URL as string | undefined)?.replace(/\/$/, '') ?? ''
export const LIVE = Boolean(HIVE_API)
