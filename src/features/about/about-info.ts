// Track H — single source for the in-app About facts.
// The version comes from package.json, which `pnpm release` keeps equal to desktop/package.json.
import packageJson from '../../../package.json';

export const ABOUT = {
  productName: 'VibeForge',
  version: packageJson.version,
  creator: 'Muhamad Nur',
  creatorHandle: 'nurd0tid',
  licenseName: 'MIT License',
  licenseSpdx: 'MIT',
  repositoryUrl: 'https://github.com/nurd0tid/VibeForge',
  releasesUrl: 'https://github.com/nurd0tid/VibeForge/releases',
} as const;

export type { ThirdPartyPackage, ThirdPartyList, ThirdPartyTexts } from './third-party-filter';
export { filterPackages } from './third-party-filter';
