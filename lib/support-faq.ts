// Types and fallback content for the help bubble. The live questions are edited
// from the Help desk screens (ticket desk Support tab, or /admin) and stored in
// the database. The starting list lives in worker/support-defaults.mjs.
import { DEFAULT_FAQ, DEFAULT_GREETING, OTHER_TOPIC } from '@/worker/support-defaults.mjs';

export type SupportFaq = { id: string; topic: string; question: string; answer: string[] };
export type SupportContent = { greeting: string; questions: SupportFaq[] };

export const SUPPORT_OTHER_TOPIC: string = OTHER_TOPIC;

export const FALLBACK_SUPPORT: SupportContent = {
  greeting: DEFAULT_GREETING,
  questions: (DEFAULT_FAQ as Omit<SupportFaq, 'id'>[]).map((item, index) => ({ ...item, id: `default-${index}` })),
};
