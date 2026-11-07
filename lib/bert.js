// 本机小模型（记忆索引用）：用纯 JavaScript 跑 bge-small-zh-v1.5（北京智源，MIT 许可，4 层 BERT，512 维），
// 把一段话变成一串数字（向量），意思相近的话向量也接近。不用装任何东西，也不用显卡：分词、矩阵乘法都在这里。
// 权重文件是官方的 model.safetensors（约 96 MB，下载后存在数据文件夹，见 recall.js），这里只负责读和算。
// 分词照官方 tokenizer.json 的设置：BertNormalizer（清掉控制字符、汉字两边加空格、不转小写、不去重音）
// → BertPreTokenizer（按空白和标点切）→ WordPiece（最长匹配，## 接续，超过 100 个字的词 = [UNK]）
'use strict';
const fs = require('fs');

// ---------------------------------------------------------------- 分词
const CJK = (cp) => (cp >= 0x4E00 && cp <= 0x9FFF) || (cp >= 0x3400 && cp <= 0x4DBF) || (cp >= 0x20000 && cp <= 0x2A6DF) || (cp >= 0x2A700 && cp <= 0x2B73F)
  || (cp >= 0x2B740 && cp <= 0x2B81F) || (cp >= 0x2B820 && cp <= 0x2CEAF) || (cp >= 0xF900 && cp <= 0xFAFF) || (cp >= 0x2F800 && cp <= 0x2FA1F);
const CONTROL = /\p{C}/u, SPACE = /[\s\p{Zs}]/u, PUNCT = /\p{P}/u;
const asciiPunct = (cp) => (cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126);

class Tokenizer {
  constructor(vocabText) {
    this.vocab = new Map();
    vocabText.split(/\r?\n/).forEach((w, i) => { if (w !== '' || i === 0) this.vocab.set(w, i); });
    this.unk = this.vocab.get('[UNK]'); this.cls = this.vocab.get('[CLS]'); this.sep = this.vocab.get('[SEP]');
  }
  // 清掉控制字符、空白统一成空格、汉字和标点单独成词
  words(text) {
    const out = [];
    let cur = '';
    const flush = () => { if (cur) { out.push(cur); cur = ''; } };
    for (const ch of String(text || '')) {
      const cp = ch.codePointAt(0);
      if (cp === 0 || cp === 0xFFFD) continue;
      if (ch === '\t' || ch === '\n' || ch === '\r' || SPACE.test(ch)) { flush(); continue; }
      if (CONTROL.test(ch)) continue;
      if (CJK(cp) || asciiPunct(cp) || PUNCT.test(ch)) { flush(); out.push(ch); continue; }
      cur += ch;
    }
    flush();
    return out;
  }
  wordpiece(word, ids) {
    const chars = [...word];
    if (chars.length > 100) { ids.push(this.unk); return; }
    const pieces = [];
    let start = 0;
    while (start < chars.length) {
      let end = chars.length, hit = -1;
      while (start < end) {
        const sub = (start > 0 ? '##' : '') + chars.slice(start, end).join('');
        const id = this.vocab.get(sub);
        if (id !== undefined) { hit = id; break; }
        end--;
      }
      if (hit < 0) { ids.push(this.unk); return; }
      pieces.push(hit);
      start = end;
    }
    ids.push(...pieces);
  }
  // [CLS] … [SEP]，最多 max 个（含两头）
  encode(text, max = 512) {
    const ids = [this.cls];
    for (const w of this.words(text)) { this.wordpiece(w, ids); if (ids.length >= max - 1) break; }
    ids.length = Math.min(ids.length, max - 1);
    ids.push(this.sep);
    return ids;
  }
}

// ---------------------------------------------------------------- 读权重（safetensors：8 字节长度 + JSON 头 + 原始数据）
// buf：文件内容（Buffer / Uint8Array，可以放在 SharedArrayBuffer 里给几个线程共用，不各自复制一份）
function readSafetensors(buf) {
  if (typeof buf === 'string') buf = fs.readFileSync(buf);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = Number(dv.getBigUint64(0, true));
  const head = JSON.parse(Buffer.from(buf.buffer, buf.byteOffset + 8, n).toString('utf8'));
  const base = 8 + n, out = {};
  for (const [k, v] of Object.entries(head)) {
    if (k === '__metadata__' || v.dtype !== 'F32') continue;
    const [a, b] = v.data_offsets;
    const at = buf.byteOffset + base + a;
    // Float32Array 要 4 字节对齐，对不齐就复制一份
    out[k] = at % 4 === 0 ? new Float32Array(buf.buffer, at, (b - a) / 4) : new Float32Array(new Uint8Array(buf.buffer, at, b - a).slice().buffer);
  }
  return out;
}

// ---------------------------------------------------------------- 计算
// erf 用 Abramowitz-Stegun 7.1.26（误差 < 1.5e-7），GELU 用精确的 erf 形式（和官方一致）
function erf(x) {
  const s = x < 0 ? -1 : 1; x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x));
}
// y[r][j] = b[j] + x[r] · W[j]（W 是 [out, in] 一行一个输出，和 PyTorch 一样）
function linear(x, rows, inn, W, b, out, y) {
  let r = 0;
  // 四行一组：同一行权重读一次给四行用（权重读得少，快一倍多）
  for (; r + 3 < rows; r += 4) {
    const x0 = r * inn, x1 = x0 + inn, x2 = x1 + inn, x3 = x2 + inn;
    for (let j = 0; j < out; j++) {
      const wo = j * inn;
      let a = 0, c = 0, e = 0, g = 0;
      for (let k = 0; k < inn; k++) {
        const wk = W[wo + k];
        a += x[x0 + k] * wk; c += x[x1 + k] * wk; e += x[x2 + k] * wk; g += x[x3 + k] * wk;
      }
      const bj = b[j];
      y[r * out + j] = a + bj; y[(r + 1) * out + j] = c + bj; y[(r + 2) * out + j] = e + bj; y[(r + 3) * out + j] = g + bj;
    }
  }
  for (; r < rows; r++) {
    const xo = r * inn, yo = r * out;
    for (let j = 0; j < out; j++) {
      const wo = j * inn;
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0, k = 0;
      for (; k + 3 < inn; k += 4) {
        s0 += x[xo + k] * W[wo + k]; s1 += x[xo + k + 1] * W[wo + k + 1];
        s2 += x[xo + k + 2] * W[wo + k + 2]; s3 += x[xo + k + 3] * W[wo + k + 3];
      }
      for (; k < inn; k++) s0 += x[xo + k] * W[wo + k];
      y[yo + j] = s0 + s1 + s2 + s3 + b[j];
    }
  }
  return y;
}
function layerNorm(x, rows, d, g, b, eps) {
  for (let r = 0; r < rows; r++) {
    const o = r * d;
    let m = 0; for (let k = 0; k < d; k++) m += x[o + k]; m /= d;
    let v = 0; for (let k = 0; k < d; k++) { const t = x[o + k] - m; v += t * t; } v /= d;
    const inv = 1 / Math.sqrt(v + eps);
    for (let k = 0; k < d; k++) x[o + k] = (x[o + k] - m) * inv * g[k] + b[k];
  }
}

class Bert {
  // src = 模型文件夹，或者 { weights（文件内容）, vocab（vocab.txt 的文字）, config }
  constructor(src) {
    const dir = typeof src === 'string' ? src : null;
    const cfg = this.cfg = dir ? JSON.parse(fs.readFileSync(dir + '/config.json', 'utf8')) : src.config;
    this.w = readSafetensors(dir ? dir + '/model.safetensors' : src.weights);
    this.tok = new Tokenizer(dir ? fs.readFileSync(dir + '/vocab.txt', 'utf8') : src.vocab);
    this.d = cfg.hidden_size; this.heads = cfg.num_attention_heads; this.layers = cfg.num_hidden_layers; this.inter = cfg.intermediate_size;
    this.eps = cfg.layer_norm_eps || 1e-12;
    for (const k of ['embeddings.word_embeddings.weight', 'embeddings.position_embeddings.weight', 'encoder.layer.0.attention.self.query.weight']) if (!this.w[k]) throw new Error('模型文件不完整：缺 ' + k);
  }
  // 一段话 → 单位长度的向量（取 [CLS]，再归一化；和 sentence-transformers 的 bge 设置一样）
  embed(text, maxTokens = 512) {
    const ids = this.tok.encode(text, Math.min(maxTokens, this.cfg.max_position_embeddings || 512));
    return this.embedIds(ids);
  }
  embedIds(ids) {
    const { d, heads, eps, inter } = this, w = this.w, n = ids.length, hd = d / heads;
    const P = (k) => w[k];
    let x = new Float32Array(n * d);
    const we = P('embeddings.word_embeddings.weight'), pe = P('embeddings.position_embeddings.weight'), te = P('embeddings.token_type_embeddings.weight');
    for (let i = 0; i < n; i++) for (let k = 0; k < d; k++) x[i * d + k] = we[ids[i] * d + k] + pe[i * d + k] + te[k];
    layerNorm(x, n, d, P('embeddings.LayerNorm.weight'), P('embeddings.LayerNorm.bias'), eps);
    const q = new Float32Array(n * d), kk = new Float32Array(n * d), v = new Float32Array(n * d), ctx = new Float32Array(n * d);
    const att = new Float32Array(n * d), h = new Float32Array(n * inter), f = new Float32Array(n * d), sc = new Float32Array(n);
    const scale = 1 / Math.sqrt(hd);
    for (let l = 0; l < this.layers; l++) {
      const L = (s) => P(`encoder.layer.${l}.${s}`);
      // 最后一层只要 [CLS] 那一行：问的那一行只算第一个，后面的前馈也只算它
      const last = l === this.layers - 1, rows = last ? 1 : n;
      linear(x, rows, d, L('attention.self.query.weight'), L('attention.self.query.bias'), d, q);
      linear(x, n, d, L('attention.self.key.weight'), L('attention.self.key.bias'), d, kk);
      linear(x, n, d, L('attention.self.value.weight'), L('attention.self.value.bias'), d, v);
      for (let hh = 0; hh < heads; hh++) {
        const ho = hh * hd;
        for (let i = 0; i < rows; i++) {
          let mx = -Infinity;
          for (let j = 0; j < n; j++) {
            let s = 0; for (let t = 0; t < hd; t++) s += q[i * d + ho + t] * kk[j * d + ho + t];
            s *= scale; sc[j] = s; if (s > mx) mx = s;
          }
          let sum = 0; for (let j = 0; j < n; j++) { sc[j] = Math.exp(sc[j] - mx); sum += sc[j]; }
          for (let t = 0; t < hd; t++) {
            let s = 0; for (let j = 0; j < n; j++) s += sc[j] * v[j * d + ho + t];
            ctx[i * d + ho + t] = s / sum;
          }
        }
      }
      linear(ctx, rows, d, L('attention.output.dense.weight'), L('attention.output.dense.bias'), d, att);
      for (let k = 0; k < rows * d; k++) att[k] += x[k];
      layerNorm(att, rows, d, L('attention.output.LayerNorm.weight'), L('attention.output.LayerNorm.bias'), eps);
      linear(att, rows, d, L('intermediate.dense.weight'), L('intermediate.dense.bias'), inter, h);
      for (let k = 0; k < rows * inter; k++) { const t = h[k]; h[k] = 0.5 * t * (1 + erf(t / Math.SQRT2)); }
      linear(h, rows, inter, L('output.dense.weight'), L('output.dense.bias'), d, f);
      for (let k = 0; k < rows * d; k++) f[k] += att[k];
      layerNorm(f, rows, d, L('output.LayerNorm.weight'), L('output.LayerNorm.bias'), eps);
      if (!last) x.set(f.subarray(0, n * d)); else x = f;
    }
    const out = new Float32Array(d);
    let norm = 0; for (let k = 0; k < d; k++) { out[k] = x[k]; norm += x[k] * x[k]; }
    norm = Math.sqrt(norm) || 1;
    for (let k = 0; k < d; k++) out[k] /= norm;
    return out;
  }
}

module.exports = { Tokenizer, Bert, readSafetensors };
