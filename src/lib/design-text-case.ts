// Letter case of text as shown; the stored characters stay as typed.
import type { TextCase } from '@/features/design/client';

/** One character in a text case; title case capitalizes the first letter of each word and keeps the rest. */
export function caseChar(character: string, previous: string | undefined, textCase?: TextCase) {
  if (textCase === 'upper') return character.toUpperCase();
  if (textCase === 'lower') return character.toLowerCase();
  if (textCase === 'title') return previous === undefined || /\s/.test(previous) ? character.toUpperCase() : character;
  return character;
}

/** Text as shown in its letter case; the stored characters stay as typed. */
export function applyCase(text: string, textCase?: TextCase) {
  if (!textCase) return text;
  const characters = Array.from(text);
  return characters.map((character, index) => caseChar(character, characters[index - 1], textCase)).join('');
}
