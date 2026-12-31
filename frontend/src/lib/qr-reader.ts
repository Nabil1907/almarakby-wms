interface Detector {
  detect(image: HTMLCanvasElement): Promise<{ rawValue: string }[]>;
}
interface DetectorClass {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
}

/** Reads the square code of a picture without the browser's help. Its code is fetched when it is first needed. */
export async function readPicture(image: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}): Promise<string | null> {
  const { default: jsQR } = await import('jsqr');
  return (
    jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data || null
  );
}

/** What reads a square code here: the browser itself where it can, as on Android, or else our own reader. */
export async function qrReader(): Promise<(frame: HTMLCanvasElement) => Promise<string | null>> {
  const ours = (frame: HTMLCanvasElement) =>
    readPicture(
      frame
        .getContext('2d', { willReadFrequently: true })!
        .getImageData(0, 0, frame.width, frame.height),
    );
  const Native = (window as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  try {
    if (!Native || !(await Native.getSupportedFormats()).includes('qr_code')) return ours;
    const detector = new Native({ formats: ['qr_code'] });
    let broken = false;
    return async (frame) => {
      if (broken) return ours(frame);
      try {
        return (await detector.detect(frame))[0]?.rawValue ?? null;
      } catch {
        // Some phones say they can and then fail.
        broken = true;
        return ours(frame);
      }
    };
  } catch {
    return ours;
  }
}
