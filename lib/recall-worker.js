// 记忆索引的后台线程：在这里跑本机小模型（bert.js），算一段话要零点几秒到几秒，放在主线程会卡住整个 Hola。
// 权重由主线程放在 SharedArrayBuffer 里传过来，几个线程共用一份。消息：{ id, texts, max } → { id, vecs } 或 { id, error }
'use strict';
const { parentPort, workerData } = require('worker_threads');
const { Bert } = require('./bert');

let model = null, err = '';
try { model = new Bert({ weights: new Uint8Array(workerData.weights), vocab: workerData.vocab, config: workerData.config }); }
catch (e) { err = String(e && e.message || e); }

parentPort.on('message', (job) => {
  if (!model) { parentPort.postMessage({ id: job.id, error: err || 'model not loaded' }); return; }
  try {
    const vecs = (job.texts || []).map((t) => model.embed(t, job.max || 256));
    parentPort.postMessage({ id: job.id, vecs }, vecs.map((v) => v.buffer));
  } catch (e) { parentPort.postMessage({ id: job.id, error: String(e && e.message || e) }); }
});
