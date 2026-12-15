/** Flood (ADR-0020): every text colour stays readable (WCAG AA 4.5:1) on the page, on cards, and on each module's flood. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrast, parseColor } from '../src/color.js';

const T = JSON.parse(readFileSync(join(__dirname, '..', 'tokens.json'), 'utf8'));
type Mode = 'light' | 'dark';
const AA = 4.5;

describe('contrast', () => {
  for (const mode of ['light', 'dark'] as Mode[]) {
    const m = T.modes[mode];
    for (const surface of ['bg', 'card', 'chip']) {
      const s = parseColor(m[surface]);
      for (const key of ['text', 'muted', 'success', 'danger']) {
        it(`${mode}: ${key} on ${surface}`, () => {
          expect(contrast(parseColor(m[key]), s)).toBeGreaterThanOrEqual(AA);
        });
      }
      for (const [mod, a] of Object.entries<{ light: string; dark: string }>(T.modules)) {
        it(`${mode}: ${mod} accent text on ${surface}`, () => {
          expect(contrast(parseColor(a[mode]), s)).toBeGreaterThanOrEqual(AA);
        });
      }
      if (surface !== 'chip') {
        for (const [label, a] of Object.entries<Record<Mode, string>>(T.labels)) {
          it(`${mode}: ${label} label on ${surface}`, () => {
            expect(contrast(parseColor(a[mode]), s)).toBeGreaterThanOrEqual(AA);
          });
        }
      }
    }
    for (const [mod, a] of Object.entries<{ fill: Record<Mode, string>; on: Record<Mode, string> }>(
      T.modules,
    )) {
      it(`${mode}: text on the ${mod} flood`, () => {
        expect(contrast(parseColor(a.on[mode]), parseColor(a.fill[mode]))).toBeGreaterThanOrEqual(AA);
      });
    }
    it(`${mode}: ink button text`, () => {
      expect(contrast(parseColor(m.inkOn), parseColor(m.ink))).toBeGreaterThanOrEqual(AA);
    });
  }
});
