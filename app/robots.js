import { notFound } from 'next/navigation';
import { IS_DEMO } from '@/lib/demoMode';

/**
 * /robots.txt — exists only on demo.thescratchx.com, where it shuts out every crawler.
 * Everywhere else there was no robots.txt before Demo Mode, and there still isn't (404).
 */
export default function robots() {
  if (!IS_DEMO) notFound();
  return { rules: { userAgent: '*', disallow: '/' } };
}
