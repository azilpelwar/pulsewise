/** The product name (CR-2.1). The API's `APP_NAME` (GET /api/config) defaults to the same value. */
export const APP_NAME = 'Pulsewise';

/** The browser tab title for a page: "<Page> · Pulsewise", or just the name for the landing page. */
export function pageTitle(page?: string): string {
  return page ? `${page} · ${APP_NAME}` : APP_NAME;
}
