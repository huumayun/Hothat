export interface NsfwCheckResult {
  flagged: boolean;
  topClass: string;
  probability: number;
}

interface NsfwPrediction {
  className: string;
  probability: number;
}

interface NsfwModelLike {
  classify(
    img: HTMLCanvasElement | HTMLVideoElement,
    topk?: number,
  ): Promise<NsfwPrediction[]>;
}

let modelPromise: Promise<NsfwModelLike | null> | null = null;

/**
 * Lazy-loads TensorFlow.js + nsfwjs in the browser only when an active video call starts.
 * Fails gracefully (returns null) in headless/WebGL-disabled environments without crashing the call.
 */
async function loadNsfwModel(): Promise<NsfwModelLike | null> {
  if (!modelPromise) {
    modelPromise = (async () => {
      try {
        const tf = await import('@tensorflow/tfjs');
        await tf.ready();
        const nsfwjs = await import('nsfwjs');
        const model = await nsfwjs.load();
        return model as unknown as NsfwModelLike;
      } catch {
        return null;
      }
    })();
  }
  return modelPromise;
}

/**
 * Evaluates a single frame from a `<video>` element locally on-device.
 * Video frames NEVER leave the user's browser.
 */
export async function inspectVideoFrameForNsfw(
  videoEl: HTMLVideoElement | null,
  canvasEl: HTMLCanvasElement,
  threshold = 0.72,
): Promise<NsfwCheckResult | null> {
  if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
    return null;
  }

  const model = await loadNsfwModel();
  if (!model) return null;

  try {
    canvasEl.width = 224;
    canvasEl.height = 224;
    const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(videoEl, 0, 0, 224, 224);
    const predictions = await model.classify(canvasEl, 3);

    let explicitScore = 0;
    let topClass = 'Neutral';

    for (const p of predictions) {
      if (p.className === 'Porn' || p.className === 'Hentai') {
        if (p.probability > explicitScore) {
          explicitScore = p.probability;
          topClass = p.className;
        }
      } else if (p.className === 'Sexy' && p.probability * 0.85 > explicitScore) {
        explicitScore = p.probability * 0.85;
        topClass = p.className;
      }
    }

    return {
      flagged: explicitScore >= threshold,
      topClass,
      probability: explicitScore,
    };
  } catch {
    return null;
  }
}
