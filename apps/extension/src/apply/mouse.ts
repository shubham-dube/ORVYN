/**
 * A real mouse and keyboard, and a picture of the tab (spec 0036, ADR-0034): `chrome.debugger`, only in the build that has the
 * permission. Attached while one application is being filled, and only to its tab. Cancel in Chrome's bar is respected.
 */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export type Key = 'Enter' | 'Escape' | 'ArrowDown' | 'Tab';
const CODE: Record<Key, number> = { Enter: 13, Escape: 27, ArrowDown: 40, Tab: 9 };

export class Mouse {
  private readonly tabs = new Set<number>();
  private at = { x: 40, y: 40 };
  /** I pressed Cancel in Chrome's bar: scripts only, for a while */
  private offUntil = 0;

  /** "choose a file" was asked for by the page: never shown, answered with my resume */
  private readonly asked = new Map<number, Promise<string | null>>();

  constructor() {
    globalThis.chrome?.debugger?.onEvent?.addListener((source, method, params) => {
      const node = (params as { backendNodeId?: number } | undefined)?.backendNodeId;
      if (method === 'Page.fileChooserOpened' && source.tabId !== undefined && node)
        this.asked.set(
          source.tabId,
          // held at once: a box the page never showed is thrown away a moment later
          this.send<{ object: { objectId: string } }>(source.tabId, 'DOM.resolveNode', {
            backendNodeId: node,
          })
            .then((r) => r.object.objectId)
            .catch(() => null),
        );
    });
    globalThis.chrome?.debugger?.onDetach?.addListener((source, reason) => {
      if (source.tabId !== undefined) this.tabs.delete(source.tabId);
      if (reason === 'canceled_by_user') this.offUntil = Date.now() + 30 * 60_000;
    });
  }

  /** Ready to be used on this tab? */
  async on(tabId: number): Promise<boolean> {
    if (!globalThis.chrome?.debugger?.attach || Date.now() < this.offUntil) return false;
    if (this.tabs.has(tabId)) return true;
    try {
      await chrome.debugger.attach({ tabId }, '1.3').catch((e: Error) => {
        // our own, from before this worker was started again
        if (!/already attached/i.test(e.message)) throw e;
      });
      // without this, mouse input to a tab that is not in front never returns
      await this.send(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true });
      // a press on an upload area must not open Chrome's file window in front of the person
      await this.send(tabId, 'Page.enable', {});
      await this.send(tabId, 'DOM.enable', {});
      await this.send(tabId, 'Page.setInterceptFileChooserDialog', { enabled: true });
      this.tabs.add(tabId);
      return true;
    } catch {
      return false;
    }
  }
  async off(): Promise<void> {
    for (const tabId of [...this.tabs]) {
      this.tabs.delete(tabId);
      await chrome.debugger.detach({ tabId }).catch(() => undefined);
    }
  }

  private async send<T = unknown>(tabId: number, method: string, params: object, ms = 4000): Promise<T> {
    const late = sleep(ms).then(() => Promise.reject(new Error(`${method} took too long`)));
    return (await Promise.race([
      chrome.debugger.sendCommand({ tabId }, method, params as Record<string, unknown>),
      late,
    ])) as T;
  }

  /** Is this point inside what the tab shows? A press outside would land on nothing. */
  async inside(tabId: number, p: { x: number; y: number }): Promise<boolean> {
    try {
      const m = await this.send<{ cssLayoutViewport: { clientWidth: number; clientHeight: number } }>(
        tabId,
        'Page.getLayoutMetrics',
        {},
      );
      const v = m.cssLayoutViewport;
      return p.x >= 0 && p.y >= 0 && p.x < v.clientWidth && p.y < v.clientHeight;
    } catch {
      return false;
    }
  }

  /** Moves there and presses. Throws only before the button went down. */
  async click(tabId: number, p: { x: number; y: number }): Promise<void> {
    const move = (x: number, y: number) =>
      this.send(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
    await move((this.at.x + p.x) / 2, (this.at.y + p.y) / 2);
    await move(p.x, p.y);
    this.at = p;
    const button = { x: p.x, y: p.y, button: 'left', clickCount: 1 };
    try {
      await this.send(tabId, 'Input.dispatchMouseEvent', { ...button, type: 'mousePressed', buttons: 1 });
      await sleep(40);
      await this.send(tabId, 'Input.dispatchMouseEvent', { ...button, type: 'mouseReleased' });
    } catch {
      // the page left while the button was down: it was pressed
    }
  }

  /** Types over what is in the box that has the cursor. */
  async type(tabId: number, text: string): Promise<void> {
    const all = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 };
    await this.send(tabId, 'Input.dispatchKeyEvent', { ...all, type: 'keyDown', commands: ['selectAll'] });
    await this.send(tabId, 'Input.dispatchKeyEvent', { ...all, type: 'keyUp' });
    // all but the last letter at once, the last one as a key: lists that search listen for a key
    const last = text.slice(-1);
    const plain = /^[a-z0-9 ]$/i.test(last) && text.length < 200;
    await this.send(tabId, 'Input.insertText', { text: plain ? text.slice(0, -1) : text });
    if (!plain) return;
    const k = { key: last, text: last, windowsVirtualKeyCode: last.toUpperCase().charCodeAt(0) };
    await this.send(tabId, 'Input.dispatchKeyEvent', { ...k, type: 'keyDown' });
    await this.send(tabId, 'Input.dispatchKeyEvent', { ...k, text: undefined, type: 'keyUp' });
  }

  async key(tabId: number, key: Key): Promise<void> {
    const k = {
      key,
      code: key,
      windowsVirtualKeyCode: CODE[key],
      ...(key === 'Enter' ? { text: '\r' } : {}),
    };
    await this.send(tabId, 'Input.dispatchKeyEvent', { ...k, type: 'keyDown' });
    await this.send(tabId, 'Input.dispatchKeyEvent', { ...k, text: undefined, type: 'keyUp' });
  }

  /** Did the last press ask for a file? */
  wantsFile = (tabId: number): boolean => this.asked.has(tabId);
  forgetFile = (tabId: number): void => void this.asked.delete(tabId);
  /** Puts the file where the page asked for one. */
  async file(tabId: number, f: { name: string; type: string; b64: string }): Promise<boolean> {
    const objectId = await this.asked.get(tabId);
    this.asked.delete(tabId);
    if (!objectId) return false;
    try {
      const put = function (this: HTMLInputElement, name: string, type: string, b64: string) {
        const dt = new DataTransfer();
        dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type }));
        this.files = dt.files;
        this.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        this.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        return this.files?.length === 1;
      };
      const r = await this.send<{ result: { value?: boolean } }>(
        tabId,
        'Runtime.callFunctionOn',
        {
          objectId,
          functionDeclaration: put.toString(),
          arguments: [{ value: f.name }, { value: f.type }, { value: f.b64 }],
          returnByValue: true,
        },
        15_000,
      );
      return !!r.result.value;
    } catch {
      return false;
    }
  }

  /** What the tab shows now, as a small picture; null when Chrome gives none. */
  async picture(tabId: number): Promise<string | null> {
    try {
      const r = await this.send<{ data: string }>(
        tabId,
        'Page.captureScreenshot',
        { format: 'jpeg', quality: 55 },
        8000,
      );
      const url = `data:image/jpeg;base64,${r.data}`;
      return url.length < 1_600_000 ? url : null;
    } catch {
      return null;
    }
  }
}
