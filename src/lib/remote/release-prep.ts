// DEP-0006..0008: what a Flutter project's own configuration says about a web, Android or iOS release, and what the user
// still has to do. It reads project files only. It never opens key.properties, a keystore, a certificate, a provisioning
// profile or the keychain, and it signs, builds and uploads nothing.
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export type CheckState = 'ok' | 'todo' | 'info';
export interface ReleaseCheck { id: string; state: CheckState; title: string; detail: string }
export interface ReleasePlatform { platform: 'web' | 'android' | 'ios'; present: boolean; checks: ReleaseCheck[]; docs: string }
export interface ReleaseReport { flutter: boolean; name?: string; version?: string; platforms: ReleasePlatform[] }

const read = async (file: string) => {
  try { return (await fs.stat(file)).size > 4 * 1024 * 1024 ? '' : await fs.readFile(file, 'utf8'); } catch { return ''; }
};
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const check = (id: string, state: CheckState, title: string, detail: string): ReleaseCheck => ({ id, state, title, detail });

/** The body of the first `name { ... }` block, matched by braces. */
export function block(text: string, name: RegExp) {
  const start = name.exec(text);
  if (!start) return '';
  const open = text.indexOf('{', start.index);
  for (let index = open, depth = 0; open >= 0 && index < text.length; index++) {
    if (text[index] === '{') depth++;
    else if (text[index] === '}' && --depth === 0) return text.slice(open + 1, index);
  }
  return '';
}

export function androidChecks(gradleSource: string, manifest: string, keyPropertiesPresent: boolean): ReleaseCheck[] {
  const gradle = withoutComments(gradleSource);
  const id = /\bapplicationId\s*=?\s*["']([^"']+)["']/.exec(gradle)?.[1];
  const release = block(block(gradle, /\bbuildTypes\s*\{/), /\b(?:release|getByName\(\s*["']release["']\s*\)|named\(\s*["']release["']\s*\))\s*\{/);
  const signing = /signingConfig\s*=?\s*signingConfigs(?:\.(?:getByName|named)\(\s*["'](\w+)["']\s*\)|\[\s*["'](\w+)["']\s*\]|\.(\w+)\b(?!\s*\())/.exec(release);
  const config = signing?.[1] ?? signing?.[2] ?? signing?.[3];
  const usesKeyProperties = /key\.properties/.test(gradle);
  const label = /android:label\s*=\s*"([^"]*)"/.exec(manifest)?.[1];
  return [
    id ? check('application-id', /^com\.example\b/.test(id) ? 'todo' : 'ok', 'Application ID', /^com\.example\b/.test(id) ? `${id} is the template value. Choose your own before the first release; it cannot change afterwards.` : id)
      : check('application-id', 'todo', 'Application ID', 'No applicationId was found in the app Gradle file.'),
    !config ? check('signing', 'todo', 'Release signing', 'The release build names no signing configuration, so the package would be unsigned.')
      : config === 'debug' ? check('signing', 'todo', 'Release signing', 'The release build uses the debug key. Stores refuse it. Create an upload key yourself and point a release signing configuration at it.')
        : check('signing', 'ok', 'Release signing', `The release build uses the "${config}" signing configuration. VibeForge does not open the key or check its password.`),
    ...(usesKeyProperties ? [keyPropertiesPresent
      ? check('key-properties', 'ok', 'key.properties', 'The file the Gradle script refers to is present. Its content was not read. Keep it out of Git.')
      : check('key-properties', 'todo', 'key.properties', 'The Gradle script reads android/key.properties, which is missing. Create it on this computer with the path and passwords of your upload key, and keep it out of Git.')] : []),
    /android\.permission\.INTERNET/.test(manifest) ? check('internet', 'ok', 'Internet permission', 'Declared in the main manifest.')
      : check('internet', 'info', 'Internet permission', 'Not declared in the main manifest. Debug builds add it on their own; a release that calls a server needs it.'),
    label ? check('label', 'ok', 'App name', label) : check('label', 'todo', 'App name', 'android:label was not found in the manifest.'),
  ];
}

export function iosChecks(project: string, infoPlist: string, platform: NodeJS.Platform = process.platform): ReleaseCheck[] {
  const values = (name: string) => [...new Set([...project.matchAll(new RegExp(`\\b${name}\\s*=\\s*"?([^";]+)"?;`, 'g'))].map((match) => match[1].trim()))];
  const bundle = values('PRODUCT_BUNDLE_IDENTIFIER').find((value) => !/RunnerTests$/.test(value));
  const team = values('DEVELOPMENT_TEAM').some(Boolean);
  const style = values('CODE_SIGN_STYLE')[0];
  const manualProfile = values('PROVISIONING_PROFILE_SPECIFIER').some(Boolean);
  const target = values('IPHONEOS_DEPLOYMENT_TARGET')[0];
  const name = /<key>CFBundleDisplayName<\/key>\s*<string>([^<]*)<\/string>/.exec(infoPlist)?.[1];
  return [
    platform === 'darwin' ? check('mac', 'info', 'Build computer', 'iOS archives are made with Xcode on this Mac.') : check('mac', 'todo', 'Build computer', 'An iOS archive needs Xcode on a Mac. This computer can prepare the project but not build it.'),
    bundle ? check('bundle-id', /^com\.example\b/.test(bundle) ? 'todo' : 'ok', 'Bundle identifier', /^com\.example\b/.test(bundle) ? `${bundle} is the template value. Choose your own and register it in your Apple Developer account.` : bundle)
      : check('bundle-id', 'todo', 'Bundle identifier', 'No bundle identifier was found in the Xcode project.'),
    team ? check('team', 'ok', 'Signing team', 'A development team is set in the Xcode project. Whether its certificate is on this Mac was not checked.')
      : check('team', 'todo', 'Signing team', 'No team is set. In Xcode, open ios/Runner.xcworkspace, select Runner, then Signing & Capabilities, and choose your team.'),
    check('style', style === 'Manual' && !manualProfile ? 'todo' : 'info', 'Signing style', style === 'Manual' ? (manualProfile ? 'Manual, with a provisioning profile named in the project.' : 'Manual, but no provisioning profile is named. Choose one in Xcode.') : 'Automatic: Xcode manages the certificate and profile after you sign in and choose a team.'),
    target ? check('deployment-target', 'ok', 'Minimum iOS version', target) : check('deployment-target', 'info', 'Minimum iOS version', 'Not set in the Xcode project; the Flutter default applies.'),
    name ? check('display-name', 'ok', 'App name', name) : check('display-name', 'todo', 'App name', 'CFBundleDisplayName was not found in Info.plist.'),
  ];
}

export function webChecks(index: string, builtIndex: string): ReleaseCheck[] {
  const title = /<title>([^<]*)<\/title>/.exec(index)?.[1]?.trim();
  const base = /<base\s+href="([^"]*)"/.exec(index)?.[1];
  const builtBase = /<base\s+href="([^"]*)"/.exec(builtIndex)?.[1];
  return [
    base === '$FLUTTER_BASE_HREF' ? check('base-href', 'ok', 'Base path', 'Set at build time. The default is /; add --base-href /folder/ to the build command when the app is served from a subfolder.')
      : check('base-href', 'todo', 'Base path', `web/index.html has ${base === undefined ? 'no <base href>' : `a fixed base path (${base})`}, so --base-href has no effect. Use <base href="$FLUTTER_BASE_HREF">.`),
    title ? check('title', 'ok', 'Page title', title) : check('title', 'todo', 'Page title', 'web/index.html has no title.'),
    builtBase === undefined ? check('output', 'info', 'Build output', 'build/web does not exist yet. Build the target to create it.')
      : check('output', 'ok', 'Build output', `build/web exists and expects to be served from ${builtBase}.`),
  ];
}

export async function inspectRelease(folder: string): Promise<ReleaseReport> {
  if (!path.isAbsolute(folder)) throw new Error('Choose the project folder on this computer.');
  const pubspec = await read(path.join(folder, 'pubspec.yaml'));
  if (!/^\s+sdk:\s*flutter\s*$/m.test(pubspec)) return { flutter: false, platforms: [] };
  const at = (...parts: string[]) => path.join(folder, ...parts);
  const version = /^version:\s*["']?([^\s"'#]+)/m.exec(pubspec)?.[1];
  const versionCheck = version ? check('version', 'ok', 'Version', `${version} (pubspec.yaml)`) : check('version', 'todo', 'Version', 'pubspec.yaml has no version. Add one such as 1.0.0+1; stores need a higher number for each upload.');
  const [web, builtWeb, kotlinGradle, groovyGradle, manifest, xcode, info] = await Promise.all([
    read(at('web', 'index.html')), read(at('build', 'web', 'index.html')), read(at('android', 'app', 'build.gradle.kts')), read(at('android', 'app', 'build.gradle')),
    read(at('android', 'app', 'src', 'main', 'AndroidManifest.xml')), read(at('ios', 'Runner.xcodeproj', 'project.pbxproj')), read(at('ios', 'Runner', 'Info.plist')),
  ]);
  const gradle = kotlinGradle || groovyGradle;
  const platform = (name: ReleasePlatform['platform'], present: boolean, docs: string, checks: () => ReleaseCheck[]): ReleasePlatform => ({
    platform: name, present, docs,
    checks: present ? [versionCheck, ...checks()] : [check('platform', 'info', 'Not in this project', `Add it with: flutter create --platforms=${name} .`)],
  });
  return {
    flutter: true, name: /^name:\s*(\S+)/m.exec(pubspec)?.[1], version,
    platforms: [
      platform('web', Boolean(web), 'https://docs.flutter.dev/deployment/web', () => webChecks(web, builtWeb)),
      platform('android', Boolean(gradle), 'https://docs.flutter.dev/deployment/android', () => androidChecks(gradle, manifest, existsSync(at('android', 'key.properties')))),
      platform('ios', Boolean(xcode), 'https://docs.flutter.dev/deployment/ios', () => iosChecks(xcode, info)),
    ],
  };
}
