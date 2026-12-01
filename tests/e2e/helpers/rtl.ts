import { expect, type Page } from '@playwright/test';

export interface RtlCheckOptions {
  requireArabicFont?: boolean;
  navSelector?: string;
}

export async function assertRtlAndNoOverflow(
  page: Page,
  options: RtlCheckOptions = {}
): Promise<void> {
  const requireArabicFont = options.requireArabicFont ?? true;

  const metrics = await page.evaluate(
    ({ navSelector }) => {
      const html = document.documentElement;
      const bodyStyle = window.getComputedStyle(document.body);
      const htmlStyle = window.getComputedStyle(html);

      const navButtons: Array<{
        text: string;
        left: number;
        right: number;
        top: number;
        bottom: number;
        width: number;
        height: number;
      }> = [];

      if (navSelector) {
        const nodes = document.querySelectorAll(navSelector);
        nodes.forEach((node) => {
          const r = node.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            navButtons.push({
              text: (node.textContent || '').trim().slice(0, 40),
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
              width: r.width,
              height: r.height,
            });
          }
        });
      }

      return {
        dir: html.dir || htmlStyle.direction,
        lang: html.lang,
        computedDirection: bodyStyle.direction,
        fontFamily: bodyStyle.fontFamily,
        scrollWidth: html.scrollWidth,
        innerWidth: window.innerWidth,
        navButtons,
      };
    },
    { navSelector: options.navSelector ?? null }
  );

  expect(metrics.dir, 'Expected RTL direction on <html>').toBe('rtl');
  expect(metrics.lang, 'Expected lang="ar" on <html>').toBe('ar');
  expect(metrics.computedDirection).toBe('rtl');

  if (requireArabicFont) {
    expect(metrics.fontFamily.toLowerCase()).toMatch(/cairo|tajawal|system-ui|sans-serif/);
  }

  expect(
    metrics.scrollWidth,
    `Horizontal overflow detected: scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}`
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);

  for (let i = 0; i < metrics.navButtons.length; i += 1) {
    const a = metrics.navButtons[i];
    expect(a.left, `Nav button "${a.text}" clipped on left`).toBeGreaterThanOrEqual(-1);
    expect(
      a.right,
      `Nav button "${a.text}" clipped on right`
    ).toBeLessThanOrEqual(metrics.innerWidth + 1);
    for (let j = i + 1; j < metrics.navButtons.length; j += 1) {
      const b = metrics.navButtons[j];
      const overlapsHorizontally = a.left < b.right - 1 && a.right > b.left + 1;
      const overlapsVertically = a.top < b.bottom - 1 && a.bottom > b.top + 1;
      expect(
        overlapsHorizontally && overlapsVertically,
        `Nav buttons "${a.text}" and "${b.text}" overlap`
      ).toBe(false);
    }
  }
}
