// The text font of a web app. Flutter's web engine fetches Roboto from Google's servers when an app has no font family
// of that name, so text stays missing offline. Recent SDKs bundle its regular weight in release builds made with
// --no-web-resources-cdn, but not in debug runs such as the web preview. The Flutter SDK ships Roboto (Apache License 2.0) in its own cache; three
// weights of it, about 0.5 MB, go into the project with their licence. Nothing is downloaded.
const fs = require('node:fs/promises');
const path = require('node:path');

const folder = 'fonts/roboto';
const weights = [['Roboto-Regular.ttf', 400], ['Roboto-Medium.ttf', 500], ['Roboto-Bold.ttf', 700]];
const createdMarker = '.vibeforge/created-by-builder';
const licence = 'Roboto_LICENSE.txt';

/**
 * The files to copy for `root` and how pubspec.yaml lists them; undefined when the app has no web platform, lists a
 * Roboto of its own, or its SDK has not fetched the fonts. A fonts/roboto folder that pubspec.yaml does not list means
 * the developer took the font out, so it is not added again.
 */
async function textFont(root, pubspec, resolveSdk) {
  // Only a project VibeForge itself created: a developer's own pubspec.yaml is never changed by a generation.
  if (!await fs.access(path.join(root, createdMarker)).then(() => true, () => false)) return undefined;
  if (/^\s*- family:\s*['"]?Roboto['"]?\s*(#.*)?$/m.test(pubspec)) return undefined;
  const exists = (file) => fs.access(file).then(() => true, () => false);
  if (!await exists(path.join(root, 'web', 'index.html')) || await exists(path.join(root, folder))) return undefined;
  const sdk = await Promise.resolve(resolveSdk?.(root)).catch(() => undefined);
  if (!sdk?.root) return undefined;
  const source = path.join(sdk.root, 'bin', 'cache', 'artifacts', 'material_fonts');
  const read = (name) => fs.readFile(path.join(source, name)).catch(() => undefined);
  const files = await Promise.all([...weights.map(async ([name, weight]) => ({ path: `${folder}/${name}`, weight, bytes: await read(name) })), read(licence).then((bytes) => ({ path: `${folder}/LICENSE.txt`, bytes }))]);
  return files.every((file) => file.bytes?.length) ? files : undefined;
}

module.exports = { textFont, createdMarker };
