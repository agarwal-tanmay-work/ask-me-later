// A conversation without hands: he asks out loud, you answer out loud, and at the end he tells you how long it has been done.

import { HOME } from './where.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Play something and come back when it is over. */
function play(url, stopped) {
  return new Promise((ok, no) => {
    const a = new Audio(url);
    const look = setInterval(() => { if (stopped()) { a.pause(); end(ok)(); } }, 100);
    const end = (f) => (x) => { clearInterval(look); f(x); };
    a.onended = end(ok);
    a.onerror = end(() => no(new Error('He couldn’t speak just now. The question is written above.')));
    a.play().catch(end(no));
  });
}

/** Listen until whoever it is has said something and gone quiet. Null if they never spoke. */
async function listen(stream, loud, stopped) {
  const parts = [], rec = new MediaRecorder(stream);
  rec.ondataavailable = (e) => parts.push(e.data);
  const over = new Promise((r) => { rec.onstop = r; });
  rec.start();
  const from = performance.now();
  let spoke = 0, last = 0;
  for (;;) {
    await wait(60);
    const now = performance.now();
    if (loud() > 0.025) { last = now; spoke += 1; }
    if (stopped() || now - from > 12_000 || (spoke > 3 && now - last > 1100) || (spoke <= 3 && now - from > 6500)) break;
  }
  rec.stop();
  await over;
  return spoke > 3 && !stopped() ? new Blob(parts, { type: rec.mimeType }) : null;
}

/** `next` gives the question that is open, `answer` takes what was said, `end` the version it all led to. */
export async function talk({ run, next, answer, end, mood, stopped }) {
  const at = (life) => (HOME ? `runs/${run}/${life}.mp3` : `/api/runs/${run}/speak?life=${life}`);
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch { throw new Error('He can’t hear you without the microphone. You can click the answers instead.'); }
  const ctx = new AudioContext(), ear = ctx.createAnalyser(), wave = new Float32Array(1024);
  ear.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(ear);
  const loud = () => { ear.getFloatTimeDomainData(wave); return Math.sqrt(wave.reduce((n, x) => n + x * x, 0) / wave.length); };
  try {
    for (let missed = 0, q; (q = next()) && !stopped(); ) {
      mood('asks');
      await play(at(q), stopped);
      if (stopped()) return;
      mood('listens');
      const said = await listen(stream, loud, stopped);
      if (stopped()) return;
      mood('thinks');
      if (said && (await answer(said))) { missed = 0; continue; }
      if (++missed > 1) throw new Error('He didn’t catch that. Click an answer, or try again somewhere quieter.');
    }
    const last = end();
    if (last && !stopped()) { mood('asks'); await play(at(last), stopped); }
  } finally {
    mood('');
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  }
}
