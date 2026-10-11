// Parakeet and the speaker encoder live here, off the socket loop.
// in:  {id, samples: Float32Array 16 kHz, embed?: true, print?: number[][], line?: number}
// out: {id, text, ms, emb?: number[256], filt?}
// Same as the RTL Command Center's ears-worker.mjs, minus the spectral log columns.
import { parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
import ort from 'onnxruntime-node';
import { Embedder, cosine } from './gate-core.mjs';
import { filterWords } from './ears-filter.mjs';
const sherpa = createRequire(import.meta.url)('sherpa-onnx-node');
const M = workerData.modelsDir, P = `${M}/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8`;
const rec = new sherpa.OfflineRecognizer({
	featConfig: { sampleRate: 16000, featureDim: 80 },
	modelConfig: {
		transducer: { encoder: `${P}/encoder.int8.onnx`, decoder: `${P}/decoder.int8.onnx`, joiner: `${P}/joiner.int8.onnx` },
		tokens: `${P}/tokens.txt`,
		modelType: 'nemo_transducer',
		numThreads: Number(workerData.threads || 4),
		provider: 'cpu',
		debug: 0
	},
	decodingMethod: 'greedy_search'
});
const spk = new Embedder(await ort.InferenceSession.create(`${M}/spk_model.onnx`), ort, 0.5);
parentPort.postMessage({ ready: true });
parentPort.on('message', async (m) => {
	const t0 = performance.now();
	try {
		let text = '', filt = null, emb = null, whole = null;
		const cents = m.print && m.print.length ? m.print.map((c) => Float32Array.from(c)) : null;
		if (m.embed) { const w = m.samples.length > 16000 * 6 ? m.samples.subarray(m.samples.length - 16000 * 6) : m.samples; const e = await spk.embed(w); if (e) { emb = Array.from(e); if (cents) whole = Math.max(...cents.map((c) => cosine(e, c))); } }
		const s = rec.createStream(); s.acceptWaveform({ samples: m.samples, sampleRate: 16000 }); rec.decode(s); const r = rec.getResult(s); text = r.text.trim();
		// word filter on every long utterance: a high whole score does not mean nobody else spoke in it. An utterance that is
		// the login overall only loses words that are clearly another voice (<= 0.30); below the line, the line applies.
		if (cents) { const line = m.line ?? 0.45; filt = await filterWords(r, m.samples, spk, cents, whole !== null && whole > line ? Math.min(line, 0.30) : line); if (filt) text = filt.text; }
		parentPort.postMessage({ id: m.id, text, emb, filt: filt ? { kept: filt.kept, dropped: filt.dropped, droppedText: filt.droppedText, curve: filt.curve } : null, ms: Math.round(performance.now() - t0) });
	} catch (e) {
		parentPort.postMessage({ id: m.id, text: '', emb: null, error: String(e), ms: Math.round(performance.now() - t0) });
	}
});
