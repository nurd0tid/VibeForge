function selectUpdateInstaller(assets, version, platform, arch) {
  const find = (filename) => assets.find((asset) => asset && typeof asset.browser_download_url === 'string'
    && asset.browser_download_url.startsWith('https://') && String(asset.name).toLowerCase() === filename.toLowerCase());
  if (platform === 'darwin') {
    const fallback = find(`VibeForge-${version}-mac.dmg`);
    if (arch === 'x64' || arch === 'arm64') return find(`VibeForge-${version}-mac-${arch}.DMG`) ?? fallback;
    return fallback;
  }
  if (platform === 'win32') return find(`VibeForge-${version}-windows.exe`);
  return undefined;
}

module.exports = { selectUpdateInstaller };
