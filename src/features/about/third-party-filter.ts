// Track H — pure helpers for the third-party notices list (no package.json import, so node:test can load it).
export type ThirdPartyPackage = {
  name: string;
  version: string;
  license: string;
  classification: 'permissive' | 'weak-copyleft' | 'strong-copyleft' | 'unknown';
  repository: string;
  note: string | null;
};

export type ThirdPartyList = {
  project: { name: string; version: string; license: string };
  packages: ThirdPartyPackage[];
  crates: { name: string; version: string; license: string }[];
};

export type ThirdPartyTexts = { texts: string[]; index: Record<string, number> };

export function filterPackages(packages: ThirdPartyPackage[], query: string): ThirdPartyPackage[] {
  const q = query.trim().toLowerCase();
  if (!q) return packages;
  return packages.filter((p) => p.name.toLowerCase().includes(q) || p.license.toLowerCase().includes(q));
}
