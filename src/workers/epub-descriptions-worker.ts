import { prepareEpubDescriptions } from '../core/epub-descriptions';

declare const self: {
  onmessage: (event: MessageEvent<Uint8Array>) => void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

self.onmessage = ({ data }) => {
  try {
    const copy = prepareEpubDescriptions(data);
    self.postMessage({ bytes: copy }, copy ? [copy.buffer] : []);
  } catch {
    // Parser errors may contain source text. Keep it in this worker.
    self.postMessage({ failed: true });
  }
};
