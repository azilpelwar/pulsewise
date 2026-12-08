import { expect, type Page } from '@playwright/test';

export const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1280, height: 720 },
] as const;

/** Asserts no horizontal overflow; the failure message lists the widest offending elements. */
export async function expectNoOverflow(page: Page): Promise<void> {
  const result = await page.evaluate(() => {
    const doc = document.documentElement;
    const clientWidth = doc.clientWidth;
    const offenders = Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .map((el) => ({ el, right: el.getBoundingClientRect().right, width: el.getBoundingClientRect().width }))
      .filter((x) => x.right > clientWidth + 0.5 && x.width > 0)
      .sort((a, b) => b.right - a.right)
      .slice(0, 5)
      .map(
        ({ el, right }) =>
          `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(/\s+/).slice(0, 3).join('.') : ''} right=${Math.round(right)}`,
      );
    return { scrollWidth: doc.scrollWidth, clientWidth, offenders };
  });
  expect(
    result.scrollWidth,
    `horizontal overflow: scrollWidth ${result.scrollWidth} > clientWidth ${result.clientWidth}; widest: ${result.offenders.join(' | ')}`,
  ).toBeLessThanOrEqual(result.clientWidth);
}
