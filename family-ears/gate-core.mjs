// gate-core.js - speaker gate core shared by the browser (onnxruntime-web) and Node tests (onnxruntime-node).
// A port of SovereignVoice's spk.py (WeSpeaker ResNet34-LM, Kaldi fbank recipe) plus the streaming scorer
// from voice-gate/speaker_gate.py. Same numbers as the Python side, so voiceprints built there work here.
export const SR = 16000;
const NFFT = 400, HOP = 160, NMEL = 80, EPS = 1.1920929e-07;

function melFbanks() {
  const mel = f => 1127 * Math.log1p(f / 700);
  const lo = mel(20), hi = mel(SR / 2);
  const pts = []; for (let i = 0; i < NMEL + 2; i++) pts.push(700 * (Math.exp((lo + (hi - lo) * i / (NMEL + 1)) / 1127) - 1));
  const nb = NFFT / 2 + 1, fb = new Float32Array(NMEL * nb);
  for (let m = 0; m < NMEL; m++) {
    const l = pts[m], c = pts[m + 1], r = pts[m + 2];
    for (let k = 0; k < nb; k++) {
      const f = k * SR / NFFT;
      const up = (f - l) / Math.max(c - l, 1e-9), dn = (r - f) / Math.max(r - c, 1e-9);
      fb[m * nb + k] = Math.max(0, Math.min(up, dn));
    }
  }
  return fb;
}
const FB = melFbanks();
const WIN = (() => { const w = new Float32Array(NFFT); for (let i = 0; i < NFFT; i++) w[i] = Math.pow(0.5 - 0.5 * Math.cos(2 * Math.PI * i / (NFFT - 1)), 0.85); return w; })();
// DFT tables for a 400-point real FFT (400 is not a power of two; a table DFT is 80k MACs per frame, fine)
const NB = NFFT / 2 + 1;
const COS = new Float32Array(NB * NFFT), SIN = new Float32Array(NB * NFFT);
for (let k = 0; k < NB; k++) for (let n = 0; n < NFFT; n++) { const a = 2 * Math.PI * k * n / NFFT; COS[k * NFFT + n] = Math.cos(a); SIN[k * NFFT + n] = Math.sin(a); }

/** float32 16 kHz pcm -> Float32Array [T*80] log-mel fbank (Kaldi recipe: remove_dc, preemph .97, povey, no dither). */
export function fbank80(pcm) {
  const n = pcm.length; if (n < NFFT) return { data: new Float32Array(0), T: 0 };
  const T = 1 + Math.floor((n - NFFT) / HOP), out = new Float32Array(T * NMEL), fr = new Float32Array(NFFT), spec = new Float32Array(NB);
  for (let t = 0; t < T; t++) {
    const o = t * HOP; let mean = 0;
    for (let i = 0; i < NFFT; i++) mean += pcm[o + i]; mean /= NFFT;
    for (let i = 0; i < NFFT; i++) fr[i] = pcm[o + i] - mean;
    for (let i = NFFT - 1; i > 0; i--) fr[i] = fr[i] - 0.97 * fr[i - 1];   // preemph within the frame, x0 kept
    for (let i = 0; i < NFFT; i++) fr[i] *= WIN[i];
    for (let k = 0; k < NB; k++) { let re = 0, im = 0; const kb = k * NFFT; for (let i = 0; i < NFFT; i++) { re += fr[i] * COS[kb + i]; im -= fr[i] * SIN[kb + i]; } spec[k] = re * re + im * im; }
    for (let m = 0; m < NMEL; m++) { let s = 0; const mb = m * NB; for (let k = 0; k < NB; k++) s += spec[k] * FB[mb + k]; out[t * NMEL + m] = Math.log(Math.max(s, EPS)); }
  }
  return { data: out, T };
}
/** per-utterance cepstral mean normalisation over time, in place */
export function cmn(f) {
  const { data, T } = f; if (!T) return f;
  for (let m = 0; m < NMEL; m++) { let s = 0; for (let t = 0; t < T; t++) s += data[t * NMEL + m]; s /= T; for (let t = 0; t < T; t++) data[t * NMEL + m] -= s; }
  return f;
}
export function unit(v) { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n); const o = new Float32Array(v.length); if (n > 0) for (let i = 0; i < v.length; i++) o[i] = v[i] / n; return o; }
export function cosine(a, b) { let d = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return na && nb ? d / Math.sqrt(na * nb) : 0; }
export function centroid(embs) { const c = new Float32Array(embs[0].length); for (const e of embs) { const u = unit(e); for (let i = 0; i < c.length; i++) c[i] += u[i]; } return unit(c); }

/** Wraps an onnxruntime InferenceSession (web or node). embed(pcm) -> unit Float32Array[256] or null if too short. */
export class Embedder {
  constructor(session, ort, minSec = 0.5) { this.s = session; this.ort = ort; this.minSec = minSec; this.inName = session.inputNames[0]; this.outName = session.outputNames[0]; }
  async embed(pcm) {
    if (pcm.length < SR * this.minSec) return null;
    const f = cmn(fbank80(pcm)); if (!f.T) return null;
    const x = new this.ort.Tensor("float32", f.data, [1, f.T, NMEL]);
    const r = await this.s.run({ [this.inName]: x });
    return unit(r[this.outName].data);
  }
}

/** float32 at `sr` -> float32 at 16 kHz (2-tap average then linear interpolation; enough for speaker embeddings) */
export function resampleTo16k(x, sr) {
  if (sr === SR) return x;
  const ratio = sr / SR, n = Math.round(x.length / ratio), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const p = i * ratio, j = Math.floor(p), a = p - j; const s0 = x[Math.min(j, x.length - 1)], s1 = x[Math.min(j + 1, x.length - 1)]; out[i] = s0 + (s1 - s0) * a; }
  return out;
}

/** Same recipe as enroll.py / speaker_gate.build_print: 3 s windows, 1.5 s hop, drop silence, keep the 70% nearest the mean. */
export async function buildPrint(embedder, audio, { win = 3.0, hop = 1.5, keep = 0.7 } = {}) {
  const embs = [];
  for (let s = 0; s <= Math.max(audio.length - win * SR, 0); s += hop * SR) {
    const w = audio.subarray(Math.floor(s), Math.floor(s + win * SR)); if (w.length < SR) continue;
    let e = 0; for (const v of w) e += v * v; if (Math.sqrt(e / w.length) < 0.003) continue;
    const emb = await embedder.embed(w); if (emb) embs.push(emb);
  }
  if (embs.length < 2) return { centroid: null, n: embs.length };
  const c = centroid(embs), scored = embs.map(e => ({ e, s: cosine(e, c) })).sort((a, b) => b.s - a.s);
  const kept = scored.slice(0, Math.max(2, Math.round(embs.length * keep)));
  return { centroid: centroid(kept.map(k => k.e)), n: kept.length, median: kept[Math.floor(kept.length / 2)].s };
}

/**
 * Streaming gate over 16 kHz float32 chunks. Mirrors speaker_gate.GateScorer:
 * pre-roll ring, min 1.0 s before the first score, one score every 0.2 s on the last 3 s, reject at 3 s,
 * last-chance score when speech stops with >= 0.6 s. prints = [{name, centroids:[Float32Array]}].
 */
export class GateScorer {
  constructor(embedder, prints, { threshold = 0.5, minSecs = 1.0, maxSecs = 3.0, hopSecs = 0.2, preRollSecs = 0.4, lastChanceSecs = 0.6 } = {}) {
    Object.assign(this, { embedder, prints, threshold, minSecs, maxSecs, hopSecs, preRollSecs, lastChanceSecs });
    this.ring = []; this.ringLen = 0; this.buf = []; this.bufLen = 0; this.lastCheck = 0; this.active = false; this.decided = false; this.busy = false; this.lastScore = null;
  }
  match(emb) { let best = { name: null, score: -1 }; for (const p of this.prints) for (const c of p.centroids) { const s = cosine(emb, c); if (s > best.score) best = { name: p.name, score: s }; } return best; }
  speechStarted() { this.active = true; this.decided = false; this.buf = this.ring.slice(); this.bufLen = this.ringLen; this.lastCheck = 0; this.lastScore = null; }
  async speechStopped() {
    let v = null;
    if (this.active && !this.decided) {
      if (this.bufLen >= this.lastChanceSecs * SR) v = await this._score(true, "short window");
      if (!v) v = { kind: "reject", name: null, score: this.lastScore ?? 0, secs: this.bufLen / SR, reason: "too short" };
      else if (v.kind === "reject") v.reason = "short window, below threshold";
    }
    this.active = false; this.decided = false; this.buf = []; this.bufLen = 0; return v;
  }
  async feed(pcm) {
    this.ring.push(pcm); this.ringLen += pcm.length;
    while (this.ring.length > 1 && this.ringLen - this.ring[0].length >= this.preRollSecs * SR) this.ringLen -= this.ring.shift().length;
    if (!this.active || this.decided) return null;
    this.buf.push(pcm); this.bufLen += pcm.length;
    if (this.bufLen < this.minSecs * SR || this.bufLen - this.lastCheck < this.hopSecs * SR || this.busy) return null;
    this.lastCheck = this.bufLen;
    return this._score(this.bufLen >= this.maxSecs * SR, "below threshold");
  }
  async _score(final, reason) {
    const need = Math.floor(this.maxSecs * SR), all = new Float32Array(Math.min(this.bufLen, need)); let o = all.length;
    for (let i = this.buf.length - 1; i >= 0 && o > 0; i--) { const c = this.buf[i], take = Math.min(c.length, o); all.set(c.subarray(c.length - take), o - take); o -= take; }
    this.busy = true; let emb; try { emb = await this.embedder.embed(all); } finally { this.busy = false; }
    if (!emb || !this.active) return null;
    const { name, score } = this.match(emb); this.lastScore = score; const secs = this.bufLen / SR;
    if (name !== null && score >= this.threshold) { this.decided = true; return { kind: "accept", name, score, secs, reason: reason === "below threshold" ? "" : reason }; }
    if (final) { this.decided = true; return { kind: "reject", name, score, secs, reason }; }
    return null;
  }
}
