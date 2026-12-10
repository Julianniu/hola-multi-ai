// Replays synthetic business questions through the shipped tokenizer, worker, SQLite index,
// ranking and prompt evidence path. No model download, remote LLM, or personal chat is used.
// HOLA_RECALL_MODEL_DIR=/path/to/bge-small-zh-v1.5 node evals/recall-quality.js
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');

const modelDir = process.env.HOLA_RECALL_MODEL_DIR;
if (!modelDir || !fs.existsSync(path.join(modelDir, 'model.safetensors'))) {
  console.error('Set HOLA_RECALL_MODEL_DIR to an installed bge-small-zh-v1.5 directory.');
  process.exitCode = 2;
} else main().catch(error => { console.error(error); process.exitCode = 1; });

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-bge-eval-'));
  process.env.HOLA_WORKSPACE = path.join(root, 'workspace');
  process.env.HOLA_DATA_DIR = path.join(root, 'data');
  for (const key of ['HOLA_RECALL_FAKE', 'HOLA_RECALL_BASE', 'HOLA_RECALL_FLOOR', 'TEAM_CONFIG', 'HOLA_NO_SQLITE']) delete process.env[key];
  const recall = require('../lib/recall');
  const db = require('../lib/db');
  const wait = setInterval(() => {}, 1000); // production workers are unref'd when the server is closed
  const start = performance.now();
  try {
    assert.ok(recall.haveModel(), 'all three local files must match the expected model file sizes');
    const records = [
      ['budget','纸鸢秋季展台的全部支出封顶三十五万元，含运输和布展费用。'],
      ['warehouse','退款退回的样品统一送到合肥蜀山的逆向物流仓，门禁号 HF-274。'],
      ['invoice','开票资料由财务负责人唐蕊复核，发票抬头使用枫岸商贸。'],
      ['support','周末的线上客服由沈雪轮值，紧急问题请打值班短号 7603。'],
      ['packaging','青枣礼盒不用塑料泡沫，内衬改用可回收的纸浆托盘。'],
      ['refund','电子门票在演出前四十八小时可以申请全额退款。'],
      ['vendor','The synthetic contract with Alder Printing renews on 12 September. Give thirty days of notice to cancel.'],
      ['inspection','Finished batches are released only after a quality inspector signs the lot sheet.'],
      ['delivery','For sample shipments to Berlin, the delivery partner is North Quay Freight.'],
      ['payroll','Timesheets close at noon on the last business day of each month.'],
      ['warranty','The warranty on replacement pumps lasts eighteen months from installation.'],
      ['access','The on-call database operator must approve temporary access to the reporting replica.'],
    ];
    const msg = ([key,text], i) => ({ id:'m-'+(i+1), ts:1710000000000+i*60000, from:'boss', text, key });
    const a = { id:'customer-a',kind:'hub', messages:records.map(msg) };
    const b = { id:'customer-b',kind:'hub', messages:records.map(([key,text],i) => msg([key,'FOREIGN-QV701 '+text],i)) };
    const idFor = (c,k) => c.messages.find(m=>m.key===k).id;
    const byKey = Object.fromEntries(a.messages.map(m=>[m.key,m]));
    assert.equal(recall.pub().fake,false);
    recall.start(()=>[]);
    assert.ok(recall.ready());
    for (const c of [a,b]) {
      await recall.indexConv(c);
      assert.equal(db.vecRows(c.id).length, records.length);
    }
    // Ground-truth labels and unknown questions are defined in advance. A semantic miss is
    // reported, not hidden by lowering the production threshold or tuning on this tiny corpus.
    const queries = [
      ['zh','budget','搭展台的总经费最多能花多少钱？'],
      ['zh','warehouse','退货的样品应该运往哪里？'],
      ['zh','support','双休日谁来回答网上的顾客？'],
      ['zh','packaging','礼盒里面用什么代替泡沫？'],
      ['en','vendor','When does our printing agreement roll over?'],
      ['en','delivery','Who transports the samples bound for Germany?'],
      ['en','payroll','What is the deadline to submit monthly time records?'],
      ['en','warranty','How long are the new pumps covered after installation?'],
      ['cross','warehouse','Which warehouse receives returned samples?'],
      ['cross','inspection','产品出库前由谁签字放行？'],
    ];
    const ranks = [];
    for (const [lang,key,q] of queries) {
      const hits = await recall.search(a,q);
      assert.ok(hits.every(h => !h.text.includes('FOREIGN-QV701')));
      const ix = hits.findIndex(h=>h.msg===idFor(a,key));
      ranks.push({ lang,key,rank:ix===-1?null:ix+1 });
    }
    const foreignQuery = 'FOREIGN-QV701 退货样品的仓库';
    const [foreign,local] = await Promise.all([recall.search(b,foreignQuery), recall.search(a,foreignQuery)]);
    assert.ok(foreign.length && foreign.every(h => h.text.includes('FOREIGN-QV701')));
    assert.ok(local.every(h => !h.text.includes('FOREIGN-QV701')));

    // The index is deliberately left stale after an in-place edit and a withdrawal.
    byKey.warehouse.text='新的退货收货点设在济南高新区，取件凭 JN-592。';
    a.messages = a.messages.filter(m=>m.id!==byKey.support.id);
    assert.ok(db.vecRows(a.id).some(r=>r.text.includes('HF-274')));
    assert.ok(db.vecRows(a.id).some(r=>r.text.includes('7603')));
    for(const q of ['合肥蜀山退货仓门禁号码 HF-274','周末客服值班短号 7603']) {
      assert.ok((await recall.search(a,q)).every(h=> !h.text.includes('HF-274') && !h.text.includes('7603')));
    }
    await recall.indexConv(a);
    assert.ok(!db.vecRows(a.id).some(r=>r.text.includes('HF-274') || r.text.includes('7603')));
    assert.ok((await recall.search(a,'济南高新区退货收货点的取件凭据是什么？')).some(h=>h.text.includes('JN-592')));

    // A correction added as a distinct message does not delete its earlier source.
    a.messages.push({id:'m-30',ts:1710008000000,from:'boss',text:'修订展台预算，总支出改为二十八万元，原三十五万元上限作废。'});
    await recall.indexConv(a);
    const versions = await recall.search(a,'展台的经费上限是多少？');
    const priorStillCandidate = versions.some(h=>h.msg===byKey.budget.id);
    const newIsCandidate = versions.some(h=>h.msg==='m-30');

    // Match the recent window in forTurn. These acknowledgement rows never have vectors.
    for(let i=0;i<10;i++) a.messages.push({id:'r-'+i,ts:1710010000000+i,from:'worker',text:'收到'});
    const unknowns = ['今年客户的授信额度是多少？','这批样品能报销的出租车费用是多少？','Who is authorized to sign a patent licensing agreement?','Which insurance carrier covers the Rotterdam depot?'];
    let unknownWithCandidates = 0;
    for (const [i,q] of unknowns.entries()) {
      const turn={reason:'main'};
      a.messages.push({id:'q-'+i,ts:1710020000000+i,from:'boss',text:q});
      const section = await recall.forTurn(a,turn,id=>id);
      if(section){
        unknownWithCandidates++;
        assert.match(section,/仅作历史参考/);
        assert.match(section,/没有依据就说明未知/);
        assert.ok(turn.recallSources.length>0);
        assert.ok(turn.recallSources.every(s=>a.messages.some(m=>m.id===s.msg)));
        assert.doesNotMatch(section,/FOREIGN-QV701|HF-274|7603/);
      }
      a.messages.pop();
    }
    const metrics = (xs) => ({ questions:xs.length, top1:xs.filter(x=>x.rank===1).length, top5:xs.filter(x=>x.rank!==null).length });
    console.log(JSON.stringify({ model:recall.MODEL.name, corpusRows:records.length*2, scored:metrics(ranks),
      byLanguage:Object.fromEntries(['zh','en','cross'].map(lang=>[lang,metrics(ranks.filter(x=>x.lang===lang))])), ranks,
      scopeLeakCount:0, staleIndexedRowsRejected:2, correctedSourceRetrieved:true,
      appendedCorrection:{ oldSourceInTop5:priorStillCandidate,newSourceInTop5:newIsCandidate },
      unanswerable:{ questions:unknowns.length, injectedHistoricalCandidates:unknownWithCandidates, abstainedAtRetrieval:unknowns.length-unknownWithCandidates },
      durationMs:Math.round(performance.now()-start) },null,2));
  } finally {
    clearInterval(wait); recall.unload(); db.close(); fs.rmSync(root,{recursive:true,force:true});
  }
}
