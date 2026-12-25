import type { ApplyField, ApplyPage } from '@orvyn/contracts';

export type Field = ApplyField;
export interface HandButton {
  kind: 'google' | 'create' | 'signin' | 'verify' | 'manual' | 'submit' | 'next' | 'apply';
  id: string;
  text: string;
  off: boolean;
  /** how many of this kind are on the page */
  n: number;
}
export interface LoginPage {
  signup: boolean;
  passwords: number;
}
export interface HandPage extends Omit<ApplyPage, 'buttons'> {
  buttons: HandButton[];
  login: LoginPage | null;
  hidden: boolean;
  busy: boolean;
  /** I am typing here right now: leave it alone */
  typing: boolean;
  size: number;
}
export interface HandApi {
  read(): HandPage;
  set(id: string, value: string | string[]): string;
  file(id: string, f: { name: string; type: string; b64: string }): string;
  shows(name: string): boolean;
  open(id: string): string;
  options(id: string): string[];
  type(id: string, q: string): string;
  enter(id: string): void;
  pick(id: string, label: string): string;
  near(id: string): string[] | null;
  pickNear(id: string, label: string): string;
  close(id: string): void;
  rect(id: string, label?: string): { x: number; y: number } | null;
  press(kind: string): string;
  send(words: string): string;
  links(): { n: number; text: string }[];
  choose(n: number, words: string): string;
  sign(host: string, user: string, password: string): string;
  code(c: string): string;
  mark(sign: string): void;
  guard(on: boolean): void;
  banners(): boolean;
}
