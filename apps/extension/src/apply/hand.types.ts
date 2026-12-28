import type { ApplyField, ApplyPage } from '@orvyn/contracts';

export type Field = ApplyField;
export interface HandButton {
  kind: 'google' | 'create' | 'signin' | 'verify' | 'manual' | 'submit' | 'next' | 'apply';
  id: string;
  text: string;
  off: boolean;
  /** how many different ones of this kind could be meant */
  n: number;
  /** not by its words: the pilot should look first */
  guess?: boolean;
}
/** One thing on the page that can be pressed or typed in, for the pilot (spec 0036). */
export interface Thing {
  is: string;
  text: string;
  value: string;
  off: boolean;
  on: boolean;
  sends: boolean;
  seen: boolean;
}
/** Where to press; `hit` = it is really this that lies there; `go` = a link that opens a new tab */
export interface Aim {
  x: number;
  y: number;
  hit: boolean;
  go?: string;
  no?: string;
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
  /** the site's check for a human has not passed */
  guarded: boolean;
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
  /** the same checks as press() and send(), but the real mouse does it */
  aim(kind: string): Aim;
  aimSend(words: string): Aim;
  /** the page may take a submit from here on, or not any more */
  arm(on: boolean): void;
  map(): Thing[];
  /** draws the numbers over the things, for one picture; '' takes them away */
  tags(from: number | null): void;
  /** a password or a code box is on the page: no picture of it */
  secret(): boolean;
  aimAt(i: number, sends: boolean): Aim;
  pressAt(i: number, sends: boolean): string;
  typeAt(i: number, text: string): string;
  valueAt(i: number): string;
  /** this one sends it (found by looking): its words */
  mine(i: number): string;
  keyOn(key: string): void;
  /** the next keys are mine, not a person typing */
  hush(ms: number): void;
  scroll(down: boolean): void;
  /** an embedded frame tells its parent where it is */
  knock(token: string): void;
  heard(token: string): { x: number; y: number } | null;
  sign(host: string, user: string, password: string): string;
  code(c: string): string;
  mark(sign: string): void;
  guard(on: boolean): void;
  banners(): boolean;
}
