// Family ears: the RTL Command Center's ears (rtl-command-center/server/src/ears.ts) for Classroom's call mode.
// The browser streams 16 kHz Int16 PCM over a WebSocket; Silero VAD finds each utterance; Parakeet writes the words.
// Partials ~0.6 s into speech then every 0.4 s, a final 0.6 s after speech stops.
// Gates, same as RTL:
//   distance: an utterance much quieter than the person talking to it, or below -48 dBFS -> dropped "far"
//   stranger: when the account has a voiceprint (EARS_PRINTS/<user id>.json), score <= 0.45 -> dropped "stranger";
//             long utterances go through the word filter, so only the account's own words reach the chat.
//   Accounts without a voiceprint get the distance gate only. Stop phrases pass the voiceprint gates.
//   GET /ears/status                 {ready}
//   WS  /ears?token=<Open WebUI JWT>  binary = PCM; text = {"type":"reset"|"abort"}
//       (with EARS_SESSION_URL set, the browser's session cookie is checked there instead of ?token)
//       -> ready{me} | start | partial{text} | final{text,ms,secs,level,score,stop} | dropped{reason,level,score,text} | end | error
import http from 'node:http';
import { Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer } from 'ws';

const sherpa = createRequire(import.meta.url)('sherpa-onnx-node');
const MODELS = process.env.EARS_MODELS || '/models';
const PRINTS = process.env.EARS_PRINTS || '/prints';
const PORT = Number(process.env.EARS_PORT || 8132);
const WEBUI = process.env.WEBUI_URL || 'http://127.0.0.1:3000';
// Other apps (Open Bot): check the caller's own session cookie against this URL instead of an Open WebUI token.
// It must answer {user: {id, name}} for a signed-in cookie. Unset = Classroom's Open WebUI token check.
const SESSION_URL = process.env.EARS_SESSION_URL || '';
const SR = 16000, WIN = 512;
const FAR_DB = Number(process.env.EARS_FAR_DB || 12);
const FLOOR_DB = Number(process.env.EARS_FLOOR_DB || -48);
const STRANGER = Number(process.env.EARS_STRANGER || 0.45); // at or below this against the account's print = stranger (RTL: Ian 0.64-0.75, family 0.1-0.3, a podcast 0.48)
// Live adaptation (RTL 2026-09-20): a confident utterance (>= LIVE_MIN, >= 1.5 s, not a stop word) is averaged into a
// "live" channel of the print, so the print learns this room and this mic. Strangers never reach LIVE_MIN.
const LIVE_MIN = Number(process.env.EARS_LIVE_MIN || 0.6), LIVE_CAP = 60;
// Same phrase list as the RTL panel: a stop phrase ends the reply and is never sent as a question.
const STOP_WORDS = /(^|\b)(stop|wait|hold on|cancel|never ?mind|enough|that'?s (enough|fine|good|all)|shut up|(you )?(don'?t|do not) (have to|need to) (keep|continue|go on|carry on|look)|(i )?don'?t need (you to )?(keep|continue)|no need to (keep|continue|go on)|you can stop|okay,? stop|stop there|that'?ll do)\b/i;
const isStop = (t) => { const w = String(t ?? '').trim(); return !!w && STOP_WORDS.test(w) && w.split(/\s+/).length <= 12 && !/\?$/.test(w); };
const dbfs = (x) => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return 20 * Math.log10(Math.sqrt(s / Math.max(1, x.length)) + 1e-9); };
const cosine = (a, b) => { let d = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return na && nb ? d / Math.sqrt(na * nb) : 0; };
const concat = (parts, len) => { const out = new Float32Array(len); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const log = (m) => console.log(new Date().toISOString(), m);

let ready = false, seq = 0;
const pending = new Map();
const worker = new Worker(new URL('./worker.mjs', import.meta.url), { workerData: { modelsDir: MODELS, threads: Number(process.env.EARS_THREADS || 4) } });
worker.on('message', (m) => { if (m.ready) { ready = true; log('ears: Parakeet + speaker encoder ready'); return; } const cb = pending.get(m.id); if (cb) { pending.delete(m.id); cb(m); } });
worker.on('error', (e) => { ready = false; log(`ears: worker error ${e}`); });
worker.on('exit', (c) => { log(`ears: worker exited ${c}`); process.exit(1); });
const ask = (samples, embed = false, print = null) => new Promise((res) => { if (!ready) return res({ text: '', emb: null, ms: 0 }); const id = ++seq; pending.set(id, res); worker.postMessage({ id, samples, embed, print: print ? print.centroids.map((c) => c.centroid) : null, line: STRANGER }); });

// Voiceprints are files named by Open WebUI user id, so renaming an account does not lose its print.
const printFile = (uid) => path.join(PRINTS, uid.replace(/[^a-zA-Z0-9-]/g, '') + '.json');
const readPrint = (uid) => { try { return JSON.parse(fs.readFileSync(printFile(uid), 'utf8')); } catch { return null; } };
const learn = (uid, print, emb) => {
	let live = print.centroids.find((c) => c.label === 'live');
	if (!live) { live = { label: 'live', n: 0, centroid: emb.slice() }; print.centroids.push(live); }
	const n = Math.min(live.n, LIVE_CAP);
	for (let i = 0; i < emb.length; i++) live.centroid[i] = (live.centroid[i] * n + emb[i]) / (n + 1);
	live.n = live.n + 1;
	try { const f = printFile(uid); fs.writeFileSync(f + '.tmp', JSON.stringify(print)); fs.renameSync(f + '.tmp', f); } catch (e) { log(`ears: could not save the live channel (${e})`); }
	return live.n;
};

// Who is calling: the Open WebUI session token, checked against Open WebUI itself.
const whoIsByCookie = async (cookie) => {
	if (!cookie) return null;
	try {
		const r = await fetch(SESSION_URL, { headers: { cookie } });
		if (!r.ok) return null;
		const u = (await r.json())?.user;
		return u?.id ? { id: u.id, name: u.name || u.email || u.id } : null;
	} catch { return null; }
};
const whoIs = async (token) => {
	if (!token) return null;
	try {
		const r = await fetch(`${WEBUI}/api/v1/auths/`, { headers: { Authorization: `Bearer ${token}` } });
		if (!r.ok) return null;
		const u = await r.json();
		return u.role === 'pending' ? null : { id: u.id, name: u.name || u.email || u.id };
	} catch { return null; }
};

const server = http.createServer((req, res) => {
	if (req.url.startsWith('/ears/status')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ready })); return; }
	res.statusCode = 404; res.end();
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
server.on('upgrade', async (req, sock, head) => {
	const url = new URL(req.url, 'http://x');
	if (url.pathname !== '/ears') { sock.destroy(); return; }
	const who = SESSION_URL ? await whoIsByCookie(req.headers.cookie) : await whoIs(url.searchParams.get('token'));
	if (!who) { sock.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); sock.destroy(); return; }
	wss.handleUpgrade(req, sock, head, (ws) => session(ws, who.name, who.id));
});

function session(socket, who, uid) {
	const send = (o) => { if (socket.readyState === 1) socket.send(JSON.stringify(o)); };
	if (!ready) { send({ type: 'error', message: 'ears not ready' }); socket.close(4503, 'ears not ready'); return; }
	const vad = new sherpa.Vad({ sileroVad: { model: path.join(MODELS, 'silero_vad.onnx'), threshold: 0.5, minSilenceDuration: 0.6, minSpeechDuration: 0.2, windowSize: WIN, maxSpeechDuration: 20 }, sampleRate: SR, numThreads: 1 }, 40);
	const print = readPrint(uid);
	let carry = new Float32Array(0), speaking = false, speech = [], speechLen = 0, lastPartial = 0, partialBusy = false, closed = false, suspect = false;
	const preroll = []; let prerollLen = 0;
	let ref = null; // level of the person who has been talking to it
	const score = (emb) => (print && emb ? Math.max(...print.centroids.map((c) => cosine(emb, c.centroid))) : null);
	const judge = (level, sc = null) => {
		if (level < FLOOR_DB || (ref !== null && level < ref - FAR_DB)) return 'far';
		if (print && sc !== null && sc <= STRANGER) return 'stranger';
		if (print && sc === null) return 'unscored'; // too short to score: not a question
		return null;
	};
	const finalize = async (samples) => {
		if (samples.length < SR * 0.25) { send({ type: 'end' }); return; }
		const level = dbfs(samples);
		const r = await ask(samples, !!print, print);
		const sc = score(r.emb);
		let why = judge(level, sc);
		if (r.filt) { // long utterance: the word filter's verdict wins over the whole-utterance score
			if (r.filt.kept > 0 && why === 'stranger') why = null; // the account's owner spoke inside it: keep their words
			if (!why && r.filt.kept === 0 && r.filt.dropped > 0) why = 'stranger'; // every word belonged to someone else
		}
		const stop = isStop(r.text);
		if ((why === 'stranger' || why === 'unscored') && stop) why = null; // a stop word gets through regardless of who said it
		const secs = +(samples.length / SR).toFixed(2), scTxt = sc === null ? null : +sc.toFixed(2);
		log(`ears: ${who} ${why ? 'DROP ' + why : stop ? 'keep (stop word)' : 'keep'} level=${level.toFixed(1)} ref=${ref === null ? '-' : ref.toFixed(1)} score=${sc === null ? '-' : sc.toFixed(2)} ${secs}s ${r.ms}ms ${JSON.stringify(r.text)}${r.filt && r.filt.dropped ? ` | dropped words: ${JSON.stringify(r.filt.droppedText)} curve=[${r.filt.curve.join(' ')}]` : ''}`);
		if (why) send({ type: 'dropped', reason: why, level: +level.toFixed(1), score: scTxt, text: r.text });
		else {
			if (!stop && r.text) {
				ref = ref === null ? level : 0.7 * ref + 0.3 * level;
				if (print && r.emb && sc !== null && sc >= LIVE_MIN && samples.length >= SR * 1.5) { const n = learn(uid, print, r.emb); if (n === 1 || n % 10 === 0) log(`ears: ${who} live channel learned from ${n} utterance${n === 1 ? '' : 's'}`); }
			}
			send({ type: 'final', text: r.text, ms: r.ms, secs, level: +level.toFixed(1), score: scTxt, stop });
		}
		send({ type: 'end' });
	};
	const drain = async () => { while (!vad.isEmpty()) { const seg = vad.front(); vad.pop(); speaking = false; suspect = false; speech = []; speechLen = 0; await finalize(Float32Array.from(seg.samples)); } };
	socket.on('message', async (data, isBinary) => {
		if (closed) return;
		if (!isBinary) {
			let m = {}; try { m = JSON.parse(String(data)); } catch { return; }
			if (m.type === 'abort' || m.type === 'reset') { vad.reset(); speaking = false; suspect = false; speech = []; speechLen = 0; send({ type: 'end' }); }
			return;
		}
		const i16 = new Int16Array(data.buffer, data.byteOffset, data.byteLength >> 1);
		const f = new Float32Array(carry.length + i16.length); f.set(carry); for (let i = 0; i < i16.length; i++) f[carry.length + i] = i16[i] / 32768;
		let o = 0;
		for (; o + WIN <= f.length; o += WIN) {
			const w = f.subarray(o, o + WIN);
			vad.acceptWaveform(w);
			if (!speaking && vad.isDetected()) { speaking = true; suspect = false; speech = preroll.slice(); speechLen = prerollLen; lastPartial = Date.now(); send({ type: 'start', level: +dbfs(w).toFixed(1) }); }
			if (speaking) { speech.push(Float32Array.from(w)); speechLen += WIN; }
			preroll.push(Float32Array.from(w)); prerollLen += WIN; while (prerollLen > SR * 0.3 && preroll.length > 1) prerollLen -= preroll.shift().length;
		}
		carry = Float32Array.from(f.subarray(o));
		if (!vad.isEmpty()) await drain();
		else if (speaking && !partialBusy && !suspect && Date.now() - lastPartial > 400 && speechLen >= SR * 0.5) {
			partialBusy = true; lastPartial = Date.now();
			const s = concat(speech, speechLen); const tail = s.length > SR * 8 ? s.subarray(s.length - SR * 8) : s;
			const level = dbfs(tail);
			// a stranger's partial must not cut the reply; a partial too short to score is still shown, the final decides
			ask(tail, !!print && tail.length >= SR * 1.0, print).then((r) => { partialBusy = false; if (!speaking) return; const why = judge(level, score(r.emb)); if (why && why !== 'unscored') { suspect = true; return; } if (r.text) send({ type: 'partial', text: r.text }); });
		}
	});
	socket.on('close', () => { closed = true; });
	log(`ears: ${who} connected, voiceprint ${print ? 'on' : 'none (distance gate only)'}`);
	send({ type: 'ready', me: !!print });
}

server.listen(PORT, '127.0.0.1', () => log(`family ears on 127.0.0.1:${PORT}, models ${MODELS}`));
