const fs = require('node:fs');
const path = require('node:path');
let sessionPromise;
const yieldNow = () => new Promise(resolve => setImmediate(resolve));

async function getSession() {
  if (sessionPromise) return sessionPromise;
  sessionPromise = (async () => {
    const ort = require('onnxruntime-node');
    const model = path.join(__dirname, '..', 'assets', 'silero_vad.onnx');
    const session = await ort.InferenceSession.create(new Uint8Array(fs.readFileSync(model)), { executionProviders: ['cpu'], intraOpNumThreads: 1, interOpNumThreads: 1, logSeverityLevel: 3 });
    return { ort, session };
  })();
  return sessionPromise;
}

async function speechScores(buffer, sampleRate = 16000, progress = () => {}) {
  try {
    const { ort, session } = await getSession();
    const size = 1536, samples = new Float32Array(Math.floor(buffer.length / 2));
    for (let i = 0; i < samples.length; i++) {
      samples[i] = buffer.readInt16LE(i * 2) / 32768;
      if (i % 100000 === 0) await yieldNow();
    }
    let h = new ort.Tensor('float32', new Float32Array(128), [2, 1, 64]);
    let c = new ort.Tensor('float32', new Float32Array(128), [2, 1, 64]);
    const sr = new ort.Tensor('int64', new BigInt64Array([16000n]), [1]);
    const scores = [];
    for (let start = 0; start < samples.length; start += size) {
      const chunk = new Float32Array(size); chunk.set(samples.subarray(start, Math.min(start + size, samples.length)));
      const input = new ort.Tensor('float32', chunk, [1, size]);
      const result = await session.run({ input, sr, h, c });
      h = result.hn; c = result.cn;
      scores.push({ time: start / sampleRate, end: Math.min((start + size) / sampleRate, samples.length / sampleRate), probability: Number(result.output.data[0]) });
      if (scores.length % 100 === 0) progress(scores.length * size / sampleRate);
      if (scores.length % 20 === 0) await yieldNow();
    }
    return scores;
  } catch (error) {
    console.warn('Detecção de voz indisponível; usando volume:', error.message);
    return [];
  }
}

module.exports = { speechScores };
