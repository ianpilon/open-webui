// ears-filter.mjs - keep only the words spoken by the login's voice inside one utterance.
// The recognizer gives a time per token. A coarse curve (1.5 s windows, 0.75 s hop) scored against the
// voiceprint says roughly where the login is talking; around every flip of that curve a fine pass (0.8 s
// windows, 0.2 s steps) decides the boundary words, so a stranger's last word before the login starts,
// or first word after they stop, is not carried in on the login's coattails.
// Handles the shop/office case where a radio or a video never pauses: the detector hears one long
// utterance, the user's question sits in the middle of it, and only the question should reach the bubble.
import { cosine } from "./gate-core.mjs";
const SR = 16000;
export async function filterWords(result, samples, embedder, centroids, line, { win = 1.5, hop = 0.75, fineWin = 0.8, fineHop = 0.2 } = {}) {
  const toks = result.tokens || [], ts = result.timestamps || [];
  if (!toks.length || !ts.length || samples.length < SR * 2.5) return null;   // short: the whole-utterance score decides
  const dur = samples.length / SR;
  const scoreAt = async (center, w) => { const a = Math.max(0, Math.min(samples.length - Math.floor(w * SR), Math.floor((center - w / 2) * SR))); const x = samples.subarray(a, a + Math.floor(w * SR)); if (x.length < SR * 0.5) return 0; const e = await embedder.embed(x); return e ? Math.max(...centroids.map((c) => cosine(e, c))) : 0; };
  // coarse curve
  const centers = [], scores = [];
  for (let c = win / 2; c <= dur - win / 2 + hop; c += hop) { const cc = Math.min(c, dur - win / 2); centers.push(cc); scores.push(await scoreAt(cc, win)); if (cc >= dur - win / 2) break; }
  const coarse = (t) => { let best = 0, bd = 1e9; for (let i = 0; i < centers.length; i++) { const d = Math.abs(centers[i] - t); if (d < bd) { bd = d; best = i; } } return scores[best] ?? 0; };
  // seams: where the coarse verdict flips between neighbouring windows
  const seams = []; for (let i = 1; i < centers.length; i++) if ((scores[i] > line) !== (scores[i - 1] > line)) seams.push((centers[i] + centers[i - 1]) / 2);
  const nearSeam = (t) => seams.some((s) => Math.abs(s - t) <= win);
  const fineCache = new Map();
  const fine = async (t) => { const k = Math.round(t / fineHop) * fineHop; if (!fineCache.has(k)) fineCache.set(k, await scoreAt(k, fineWin)); return fineCache.get(k); };
  // tokens -> words (a token starting with a space begins a word); each word judged at its midpoint
  const words = []; let cur = null;
  for (let i = 0; i < toks.length; i++) { const t = toks[i]; if (t.startsWith(" ") || !cur) { if (cur) words.push(cur); cur = { text: t.trimStart(), t0: ts[i], t1: ts[i] }; } else { cur.text += t; cur.t1 = ts[i]; } }
  if (cur) words.push(cur);
  for (let i = 0; i < words.length; i++) words[i].t1 = Math.min((words[i + 1]?.t0 ?? dur), words[i].t1 + 0.4);
  const kept = [], dropped = [];
  for (const w of words) { const mid = (w.t0 + w.t1) / 2; const s = nearSeam(mid) ? await fine(mid) : coarse(mid); (s > line ? kept : dropped).push(w); }
  return { text: kept.map((w) => w.text).join(" ").replace(/\s+([,.?!])/g, "$1"), raw: result.text, kept: kept.length, dropped: dropped.length, droppedText: dropped.map((w) => w.text).join(" "), curve: scores.map((s) => +s.toFixed(2)), fine: fineCache.size };
}
