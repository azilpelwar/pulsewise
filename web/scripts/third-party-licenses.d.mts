export const LICENSES_FILE: string;
export function buildThirdPartyLicenses(): Promise<string>;
export function ensureThirdPartyLicenses(opts?: { quiet?: boolean }): Promise<void>;
