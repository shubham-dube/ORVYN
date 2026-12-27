/** Every text colour must stay readable (WCAG AA 4.5:1) on every Ink & Paper surface, in light and dark (ADR-0020). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrast, parseColor } from '../src/color.js';

const T = JSON.parse(readFileSync(join(__dirname, '..', 'tokens.json'), 'utf8'));
const MODES = ['light', 'dark'] as const;
const SURFACES = ['bg', 'surface', 'raised', 'sunken'] as const;

describe('contrast on Ink & Paper surfaces', () => {
  for (const mode of MODES) {
    const m = T.modes[mode];
    for (const s of SURFACES) {
      const surface = parseColor(m[s]);
      for (const key of ['text', 'text2', 'text3', 'muted', 'faint', 'success', 'warning', 'danger']) {
        it(`${mode}: ${key} on ${s}`, () => {
          expect(contrast(parseColor(m[key]), surface)).toBeGreaterThanOrEqual(4.5);
        });
      }
      for (const [label, a] of Object.entries<Record<string, string>>(T.labels)) {
        it(`${mode}: ${label} label on ${s}`, () => {
          expect(contrast(parseColor(a[mode]!), surface)).toBeGreaterThanOrEqual(4.5);
        });
      }
      for (const [mod, a] of Object.entries<Record<string, string>>(T.modules)) {
        it(`${mode}: ${mod} place colour on ${s}`, () => {
          expect(contrast(parseColor(a[mode]!), surface)).toBeGreaterThanOrEqual(4.5); // place colours also label small text
        });
      }
    }
    it(`${mode}: accent ink on accent soft`, () => {
      expect(contrast(parseColor(m.accentInk), parseColor(m.accentSoft))).toBeGreaterThanOrEqual(4.5);
    });
    it(`${mode}: text on the accent fill`, () => {
      expect(contrast(parseColor(m.onAccent), parseColor(m.accentFill))).toBeGreaterThanOrEqual(4.5);
    });
    it(`${mode}: text on the inverse surface`, () => {
      expect(contrast(parseColor(m.onInverse), parseColor(m.inverse))).toBeGreaterThanOrEqual(4.5);
    });
    for (const st of ['success', 'warning', 'danger']) {
      it(`${mode}: ${st} on its soft background`, () => {
        expect(contrast(parseColor(m[st]), parseColor(m[`${st}Soft`]))).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
  it('white reads on every place colour used as a fill', () => {
    for (const a of Object.values<Record<string, string>>(T.modules)) {
      expect(contrast(parseColor('#FFFFFF'), parseColor(a.from!))).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('white letters read on every person and company tile', () => {
    for (const c of [...T.avatar.people, ...T.avatar.companies, T.avatar.unknown, T.avatar.quiet]) {
      expect(contrast(parseColor('#FFFFFF'), parseColor(c))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
