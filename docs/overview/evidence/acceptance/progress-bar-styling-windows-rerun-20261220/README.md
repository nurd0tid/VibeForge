# Progress Bar percent sizing and text style — Windows rerun

Date: 2026-12-20  
Platform: Windows 11 x64  
Slice: `FF-WGT-0071`

## Result

Progress Bar now supports diameter and width as percentages of the available parent width, while retaining pixel sizing. Center text supports font weight, font family, line height, letter spacing and alignment in the model, generated Flutter and HTML preview.

## Verification

- `pnpm exec node --experimental-strip-types --test src/lib/flutter-builder.test.ts`: 81/81 passed.
- `pnpm exec tsc --noEmit`: passed.
- `$env:FLUTTER='C:\\flutter\\bin\\flutter.bat'; pnpm exec node --experimental-strip-types scripts/flutter-builder-verify.mjs`: passed; 79 widget types, 14 routes, 4 components, Flutter analyze, formatter and widget tests all passed.
- Generated source assertions cover `diameterPercent`, `widthPercent`, `FontWeight.w700`, font family, line height, letter spacing and `TextAlign.end`.

## Boundary

This closes the implementation and Windows model/generator/preview gate. Native macOS/Linux observation and formal visual comparison remain separate platform evidence gates.
