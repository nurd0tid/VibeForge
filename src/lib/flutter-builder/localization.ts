// App languages: the fixed texts of a page can have a translation per language, and the app switches between them at
// runtime. The first language is the one the texts are written in; a text without a translation shows in that one.
import type { BuilderDocument, PropValue } from './model.ts';

/** Languages both Flutter's own widgets (flutter_localizations) and the Builder offer, by language code. */
export const languageNames: Record<string, string> = {
  ar: 'Arabic', bn: 'Bengali', cs: 'Czech', da: 'Danish', de: 'German', el: 'Greek', en: 'English', es: 'Spanish', fa: 'Persian', fi: 'Finnish',
  fr: 'French', he: 'Hebrew', hi: 'Hindi', hu: 'Hungarian', id: 'Indonesian', it: 'Italian', ja: 'Japanese', ko: 'Korean', ms: 'Malay', nb: 'Norwegian',
  nl: 'Dutch', pl: 'Polish', pt: 'Portuguese', ro: 'Romanian', ru: 'Russian', sv: 'Swedish', ta: 'Tamil', th: 'Thai', tr: 'Turkish', uk: 'Ukrainian',
  ur: 'Urdu', vi: 'Vietnamese', zh: 'Chinese',
};
export const MAX_LANGUAGES = 20;
/** Texts that can be translated, by widget type. */
export const translatableProps: Record<string, readonly string[]> = {
  Text: ['text'], Button: ['label'], TextField: ['label', 'hint'], Scaffold: ['appBarTitle'], SwitchListTile: ['title'], CheckboxListTile: ['title'], FloatingActionButton: ['label'],
};
/** Property → language code → text. */
export type Translations = Record<string, Record<string, string>>;

export function languagesProblem(languages: unknown): string | undefined {
  if (!Array.isArray(languages) || languages.length < 2 || languages.length > MAX_LANGUAGES) return `An app with translations has 2 to ${MAX_LANGUAGES} languages.`;
  if (!languages.every((code) => typeof code === 'string' && code in languageNames) || new Set(languages).size !== languages.length) return 'Each language is one of the offered languages, listed once.';
  return undefined;
}

/** The app as it reads in `language`: each translated text replaces the original. */
export function localized(document: BuilderDocument, language: string | undefined): BuilderDocument {
  if (!language || language === document.languages?.[0] || !document.languages?.includes(language)) return document;
  const widgets = Object.fromEntries(Object.entries(document.widgets).map(([id, widget]) => {
    const props: Record<string, PropValue> = {};
    for (const [name, texts] of Object.entries(widget.translations ?? {})) if (texts[language] !== undefined) props[name] = texts[language];
    return [id, Object.keys(props).length ? { ...widget, props: { ...widget.props, ...props } } : widget];
  }));
  return { ...document, widgets };
}

export function localizationFile(languages: readonly string[]): string {
  return `import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// The app's languages and the one it shows. Without a choice the app follows the device, and a device language the
/// app does not have falls back to the first one.
class AppLocale {
  static const supported = [${languages.map((code) => `Locale('${code}')`).join(', ')}];
  static const _key = 'vibeforge.language';

  static final ValueNotifier<Locale?> current = ValueNotifier(null);

  /// Reads the saved choice once; the app waits for it before its first page.
  static final Future<void> ready = _read();

  static Future<void> _read() async {
    try {
      final preferences = await SharedPreferences.getInstance();
      final locale = _find(preferences.getString(_key));
      if (locale != null) current.value = locale;
    } catch (_) {
      // Without storage the app still runs in the device's language.
    }
  }

  static Locale? _find(String? code) {
    for (final locale in supported) {
      if (locale.languageCode == code) return locale;
    }
    return null;
  }

  /// Switches the whole app to [code], or back to the device's language when empty, and remembers the choice.
  static Future<void> use(String code) async {
    final locale = _find(code);
    current.value = locale;
    try {
      final preferences = await SharedPreferences.getInstance();
      if (locale == null) {
        await preferences.remove(_key);
      } else {
        await preferences.setString(_key, locale.languageCode);
      }
    } catch (_) {
      // The switch applies now even when it cannot be remembered.
    }
  }
}

extension Translate on BuildContext {
  /// [text], or its translation in the language the app shows.
  String tr(String text, Map<String, String> translations) =>
      translations[Localizations.localeOf(this).languageCode] ?? text;
}
`;
}
