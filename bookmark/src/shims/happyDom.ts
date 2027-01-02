/** The browser already has an inert HTML parser: DOMParser never runs scripts or loads subresources. */
export class Window {
  constructor(_options?: unknown) {}
  readonly DOMParser = globalThis.DOMParser;
  readonly happyDOM = {close: async () => {}};
}
