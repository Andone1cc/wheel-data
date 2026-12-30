#!/usr/bin/env node
/**
 * QUANT-04 多周期叠 Buff 离线复跑与 Binance 官方数据校验聚合脚本
 * 只读研究，不写生产存储、不触发提醒、不修改 v10 策略或归档。
 *
 * 常用命令：
 * 1) 从 Binance 官方 data.binance.vision 校验下载并聚合 BTCUSDT 5m（2026-09~11月包 + 12-01~28日包 = 34,272 根，
 *    含同源 2026-08 官方 4H 月包预热以保证 10-01 00:00 UTC+8 前已有 ≥220 根 4H）：
 *    node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON research/quant04-shadow-replay.mjs \
 *      --fetch-binance --symbol BTC --cache-dir /tmp/quant04-cache --json-out /tmp/quant04-btc.json
 *
 * 2) 纯离线本地导入 CSV/JSON（无外网环境供 Codex 独立复跑）：
 *    node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON research/quant04-shadow-replay.mjs \
 *      --input-5m /path/to/BTCUSDT-5m.csv --exchange BINANCE-UM --contract BTCUSDT --symbol BTC \
 *      [--warmup-4h /path/to/BTCUSDT-4h-warmup.csv] [--tv-events /path/to/tv-events.json]
 *
 * 3) 七标的（BTC/ETH/SOL/HYPE/BNB/XAU/XAG）可用性探测与可下载标的回归：
 *    node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON research/quant04-shadow-replay.mjs \
 *      --check-7sym --cache-dir /tmp/quant04-cache [--fetch-7sym] --json-out /tmp/quant04-7sym.json
 *
 * 4) 小型合成夹具演示（仅验证流程，严禁宣称收益效果）：
 *    node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON research/quant04-shadow-replay.mjs --fixture
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import {
  SHADOW_FROZEN_PARAMS,
  SHADOW_RESEARCH_VERSION,
  aggregateFrom5mStrict,
  buildSyntheticShadowFixture,
  formatUtc8,
  parseOfflineOhlcvImport,
  runShadowBuffResearch,
} from '../src/cryptoShadowResearch.js';

const BINANCE_VISION_BASE = 'https://data.binance.vision/data/futures/um';
const DEFAULT_MONTHS_5M = ['2026-09', '2026-10', '2026-11'];
const DEFAULT_DEC_DAYS = Array.from({ length: 28 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
const DEFAULT_WARMUP_MONTH_4H = '2026-08';
const SEVEN_SYMBOLS = ['BTC', 'ETH', 'SOL', 'HYPE', 'BNB', 'XAU', 'XAG'];

const DEFAULT_START_ISO = '2026-10-01T00:00:00+08:00';
const DEFAULT_END_ISO = '2026-12-29T08:00:00+08:00';

function parseArgs(argv) {
  const out = {
    symbol: 'BTC',
    cacheDir: '/tmp/quant04-binance-cache',
    includeAug4hWarmup: true,
    start: DEFAULT_START_ISO,
    end: DEFAULT_END_ISO,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--fetch-binance') out.fetchBinance = true;
    else if (a === '--check-7sym') out.check7sym = true;
    else if (a === '--fetch-7sym') { out.check7sym = true; out.fetch7sym = true; }
    else if (a === '--fixture') out.fixture = true;
    else if (a === '--no-aug-4h-warmup') out.includeAug4hWarmup = false;
    else if (a === '--symbol') out.symbol = String(argv[++i] || 'BTC').toUpperCase();
    else if (a === '--exchange') out.exchange = String(argv[++i] || '').toUpperCase();
    else if (a === '--contract') out.contract = String(argv[++i] || '').toUpperCase();
    else if (a === '--cache-dir') out.cacheDir = argv[++i];
    else if (a === '--input-5m') out.input5m = argv[++i];
    else if (a === '--input-json') out.inputJson = argv[++i];
    else if (a === '--warmup-4h') out.warmup4h = argv[++i];
    else if (a === '--tv-events') out.tvEvents = argv[++i];
    else if (a === '--start') out.start = argv[++i];
    else if (a === '--end') out.end = argv[++i];
    else if (a === '--json-out') out.jsonOut = argv[++i];
    else if (a === '--export-5m-csv') out.export5mCsv = argv[++i];
  }
  return out;
}

/**
 * 零外部依赖 ZIP 首文件解压器（支持 Binance Vision 官方单文件 CSV ZIP：Stored=0 / Deflate=8）
 */
export function extractFirstZipEntryText(zipBuffer) {
  const buf = Buffer.isBuffer(zipBuffer) ? zipBuffer : Buffer.from(zipBuffer);
  // 1) 从尾部搜索 End of Central Directory (0x06054b50)
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error('无效 ZIP 文件：未找到 EOCD');
  const cdOffset = buf.readUInt32LE(eocdPos + 16);
  if (buf.readUInt32LE(cdOffset) !== 0x02014b50) {
    throw new Error('无效 ZIP 文件：中央目录头损坏');
  }
  const compressionMethod = buf.readUInt16LE(cdOffset + 10);
  const compSize = buf.readUInt32LE(cdOffset + 20);
  const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);
  if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
    throw new Error('无效 ZIP 文件：本地文件头损坏');
  }
  const fnameLen = buf.readUInt16LE(localHeaderOffset + 26);
  const extraLen = buf.readUInt16LE(localHeaderOffset + 28);
  const dataStart = localHeaderOffset + 30 + fnameLen + extraLen;
  const compressed = buf.subarray(dataStart, dataStart + compSize);

  let raw;
  if (compressionMethod === 0) raw = compressed;
  else if (compressionMethod === 8) raw = zlib.inflateRawSync(compressed);
  else throw new Error(`不支持的 ZIP 压缩方式: ${compressionMethod}`);
  return raw.toString('utf8');
}

function sha256Hex(bufOrStr) {
  return crypto.createHash('sha256').update(bufOrStr).digest('hex');
}

async function fetchWithRetry(url, opts = {}, retries = 2) {
  let lastErr = null;
  for (let i = 0; i <= retries; i += 1) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(opts.timeoutMs || 15000), ...opts });
      return res;
    } catch (e) {
      lastErr = e;
      if (i < retries) await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

/**
 * 下载并校验单个 Binance Vision ZIP + .CHECKSUM（缓存至 cacheDir，严禁写进仓库）
 */
async function downloadVerifiedBinanceZip(relPath, cacheDir) {
  const zipPath = path.join(cacheDir, relPath);
  const sumPath = `${zipPath}.CHECKSUM`;
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });

  let sumText;
  let zipBuf;
  if (fs.existsSync(zipPath) && fs.existsSync(sumPath)) {
    zipBuf = fs.readFileSync(zipPath);
    sumText = fs.readFileSync(sumPath, 'utf8');
  } else {
    const zipUrl = `${BINANCE_VISION_BASE}/${relPath}`;
    const sumUrl = `${zipUrl}.CHECKSUM`;
    const [rZip, rSum] = await Promise.all([
      fetchWithRetry(zipUrl),
      fetchWithRetry(sumUrl),
    ]);
    if (!rZip.ok) {
      return { ok: false, status: rZip.status, relPath, reason: `HTTP_${rZip.status}` };
    }
    if (!rSum.ok) {
      return { ok: false, status: rSum.status, relPath, reason: `CHECKSUM_HTTP_${rSum.status}` };
    }
    zipBuf = Buffer.from(await rZip.arrayBuffer());
    sumText = await rSum.text();
    fs.writeFileSync(zipPath, zipBuf);
    fs.writeFileSync(sumPath, sumText);
  }

  const expectedHash = String(sumText || '').trim().split(/\s+/)[0]?.toLowerCase();
  const actualHash = sha256Hex(zipBuf).toLowerCase();
  if (!expectedHash || expectedHash.length !== 64 || actualHash !== expectedHash) {
    throw new Error(`SHA-256 校验失败: ${relPath} (expected=${expectedHash}, actual=${actualHash})`);
  }
  return { ok: true, relPath, sha256: actualHash, bytes: zipBuf.length, zipBuf };
}

function parseBinanceKlineCsv(csvText, tfSec) {
  const lines = String(csvText || '').replace(/\r\n/g, '\n').split('\n');
  const bars = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    const cols = t.split(',');
    if (cols.length < 6) continue;
    const openMs = Number(cols[0]);
    if (!Number.isFinite(openMs) || openMs <= 0) continue; // 跳过表头
    const time = Math.floor(openMs / 1000);
    if (time % tfSec !== 0) continue;
    bars.push({
      time,
      open: Number(cols[1]),
      high: Number(cols[2]),
      low: Number(cols[3]),
      close: Number(cols[4]),
      volume: Number(cols[5]),
    });
  }
  return bars;
}

/**
 * 构建完整数据集的确定性 SHA-256 指纹
 */
export function computeDatasetFingerprint(dataset) {
  const hash = crypto.createHash('sha256');
  hash.update(`${dataset.exchange}|${dataset.contract}|${dataset.symbol}\n`);
  for (const tf of ['4h', '1h', '15m', '5m']) {
    const bars = dataset.timeframes?.[tf] || [];
    hash.update(`TF:${tf}:${bars.length}\n`);
    for (const b of bars) {
      hash.update(`${b.time},${b.open},${b.high},${b.low},${b.close},${b.volume ?? ''}\n`);
    }
  }
  return hash.digest('hex');
}

/**
 * 从 Binance Vision 下载校验并聚合指定标的（默认 BTCUSDT：2026-09~11 5m 月包 + 12-01~28 5m 日包 = 34,272 根）
 */
export async function loadBinanceUmDataset(sym, cacheDir, options = {}) {
  const contract = `${sym}USDT`;
  const includeAug4h = options.includeAug4hWarmup !== false;
  const filesChecked = [];
  const missingFiles = [];
  const all5mMap = new Map();

  // 1) 月包 5m: 2026-09, 2026-10, 2026-11
  for (const ym of DEFAULT_MONTHS_5M) {
    const rel = `monthly/klines/${contract}/5m/${contract}-5m-${ym}.zip`;
    const r = await downloadVerifiedBinanceZip(rel, cacheDir);
    if (!r.ok) {
      missingFiles.push({ rel, reason: r.reason });
      continue;
    }
    filesChecked.push({ rel, sha256: r.sha256, bytes: r.bytes });
    const csv = extractFirstZipEntryText(r.zipBuf);
    for (const b of parseBinanceKlineCsv(csv, 300)) all5mMap.set(b.time, b);
  }

  // 2) 日包 5m: 2026-12-01 .. 2026-12-28（并发 6 路加速）
  const dayRels = DEFAULT_DEC_DAYS.map((d) => `daily/klines/${contract}/5m/${contract}-5m-${d}.zip`);
  const concurrency = 6;
  for (let i = 0; i < dayRels.length; i += concurrency) {
    const batch = dayRels.slice(i, i + concurrency);
    const results = await Promise.all(batch.map((rel) => downloadVerifiedBinanceZip(rel, cacheDir)));
    for (const r of results) {
      if (!r.ok) {
        missingFiles.push({ rel: r.relPath, reason: r.reason });
        continue;
      }
      filesChecked.push({ rel: r.relPath, sha256: r.sha256, bytes: r.bytes });
      const csv = extractFirstZipEntryText(r.zipBuf);
      for (const b of parseBinanceKlineCsv(csv, 300)) all5mMap.set(b.time, b);
    }
  }

  const bars5m = [...all5mMap.values()].sort((a, b) => a.time - b.time);
  const agg15 = aggregateFrom5mStrict(bars5m, '15m');
  const agg1h = aggregateFrom5mStrict(bars5m, '1h');
  const agg4h = aggregateFrom5mStrict(bars5m, '4h');

  // 3) 可选：同源官方 2026-08 4H 月包预热（确保 2026-10-01 00:00 UTC+8 前已有 ≥220 根已收 4H）
  let bars4h = agg4h.candles;
  let aug4hCount = 0;
  if (includeAug4h) {
    const augRel = `monthly/klines/${contract}/4h/${contract}-4h-${DEFAULT_WARMUP_MONTH_4H}.zip`;
    const rAug = await downloadVerifiedBinanceZip(augRel, cacheDir);
    if (rAug.ok) {
      filesChecked.push({ rel: augRel, sha256: rAug.sha256, bytes: rAug.bytes });
      const csv = extractFirstZipEntryText(rAug.zipBuf);
      const augBars = parseBinanceKlineCsv(csv, 14400);
      aug4hCount = augBars.length;
      const merged4h = new Map();
      for (const b of augBars) merged4h.set(b.time, b);
      for (const b of agg4h.candles) merged4h.set(b.time, b);
      bars4h = [...merged4h.values()].sort((a, b) => a.time - b.time);
    } else {
      missingFiles.push({ rel: augRel, reason: rAug.reason });
    }
  }

  const prov5m = { exchange: 'BINANCE-UM', contract, sourceLabel: `Binance UM Futures (${contract}) official data.binance.vision 5m` };
  const provAgg = { exchange: 'BINANCE-UM', contract, sourceLabel: `Binance UM Futures (${contract}) aggregated strictly from 5m` };
  const prov4h = {
    exchange: 'BINANCE-UM',
    contract,
    sourceLabel: aug4hCount > 0
      ? `Binance UM Futures (${contract}) 2026-08 official 4h + 2026-09~12 5m-aggregated`
      : `Binance UM Futures (${contract}) aggregated strictly from 5m`,
  };

  const dataset = {
    symbol: sym,
    exchange: 'BINANCE-UM',
    contract,
    sourcesByTf: {
      '4h': prov4h,
      '1h': provAgg,
      '15m': provAgg,
      '5m': prov5m,
    },
    timeframes: {
      '4h': bars4h,
      '1h': agg1h.candles,
      '15m': agg15.candles,
      '5m': bars5m,
    },
    downloadMeta: {
      filesVerifiedCount: filesChecked.length,
      missingFiles,
      aug4hWarmupBars: aug4hCount,
      dropped15mBuckets: agg15.droppedIncompleteBuckets,
      dropped1hBuckets: agg1h.droppedIncompleteBuckets,
      dropped4hBuckets: agg4h.droppedIncompleteBuckets,
      checksumManifestSha256: sha256Hex(filesChecked.map((f) => `${f.rel}:${f.sha256}`).sort().join('\n')),
    },
  };
  dataset.fingerprintSha256 = computeDatasetFingerprint(dataset);
  return dataset;
}

/**
 * 探测七标的在 Binance Vision UM 上的可用性（轻量化 HEAD 检查）
 */
async function probeSevenSymbolsBinance() {
  const probeFiles = [
    `monthly/klines/{C}/4h/{C}-4h-2026-08.zip`,
    `monthly/klines/{C}/5m/{C}-5m-2026-09.zip`,
    `monthly/klines/{C}/5m/{C}-5m-2026-10.zip`,
    `monthly/klines/{C}/5m/{C}-5m-2026-11.zip`,
    `daily/klines/{C}/5m/{C}-5m-2026-12-01.zip`,
    `daily/klines/{C}/5m/{C}-5m-2026-12-28.zip`,
  ];
  const report = [];
  for (const sym of SEVEN_SYMBOLS) {
    const contract = `${sym}USDT`;
    const checks = {};
    for (const tpl of probeFiles) {
      const rel = tpl.replaceAll('{C}', contract);
      const key = rel.split('/').pop().replace(`${contract}-`, '').replace('.zip', '');
      try {
        const res = await fetchWithRetry(`${BINANCE_VISION_BASE}/${rel}`, { method: 'HEAD', timeoutMs: 8000 }, 1);
        checks[key] = res.status;
      } catch (e) {
        checks[key] = `ERR:${e.message}`;
      }
    }
    const all200 = Object.values(checks).every((s) => s === 200);
    const any200 = Object.values(checks).some((s) => s === 200);
    report.push({
      symbol: sym,
      contract,
      status: all200 ? 'FULL_AVAILABLE' : (any200 ? 'PARTIAL' : 'UNAVAILABLE_ON_BINANCE_UM'),
      checks,
    });
  }
  return report;
}

function fmtPct(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${v >= 0 ? '+' : ''}${v.toFixed(3)}%`;
}

function fmtRate(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${v.toFixed(1)}%`;
}

function printSummaryLine(label, s) {
  console.log(
    `  ${label.padEnd(28)} | n=${String(s.n).padStart(3)} (总${String(s.totalEvents).padStart(3)})`
    + ` | 净正=${fmtRate(s.netPositiveRatePct).padStart(6)}`
    + ` | 均值=${fmtPct(s.meanNetPct).padStart(9)}`
    + ` | 中位=${fmtPct(s.medianNetPct).padStart(9)}`
    + ` | MFE=${fmtPct(s.meanMfePct).padStart(8)}`
    + ` | MAE=${fmtPct(s.meanMaePct).padStart(8)}`
    + ` | 振幅=${fmtPct(s.meanRangePct).padStart(8)}`
  );
}

function printReport(dataset, res, cmdLine) {
  console.log('========================================================================');
  console.log(`QUANT-04 多周期叠 Buff 研究报告 (${SHADOW_RESEARCH_VERSION})`);
  console.log('========================================================================');
  console.log(`运行命令: ${cmdLine}`);
  console.log(`标的/合约: ${dataset.symbol} | ${dataset.exchange} / ${dataset.contract}${dataset.isSyntheticFixture ? ' [合成夹具，仅验证流程，严禁宣称效果]' : ''}`);
  console.log(`数据指纹 SHA-256: ${dataset.fingerprintSha256}`);
  if (dataset.downloadMeta) {
    console.log(`校验文件数: ${dataset.downloadMeta.filesVerifiedCount} (缺失 ${dataset.downloadMeta.missingFiles.length}) | Manifest SHA-256: ${dataset.downloadMeta.checksumManifestSha256}`);
    console.log(`2026-08 官方 4H 预热柱: ${dataset.downloadMeta.aug4hWarmupBars} | 丢弃不完整聚合桶: 15m=${dataset.downloadMeta.dropped15mBuckets}, 1h=${dataset.downloadMeta.dropped1hBuckets}, 4h=${dataset.downloadMeta.dropped4hBuckets}`);
  }
  console.log(`同源核验: ${res.provenance.message}`);
  for (const tf of ['4h', '1h', '15m', '5m']) {
    const a = res.audits[tf];
    console.log(
      `  [${tf.padEnd(3)}] 根数=${String(a.count).padStart(5)} | 起=${formatUtc8(a.firstOpenTs)} | 终收=${formatUtc8(a.lastCloseTs)}`
      + ` | 缺口=${a.gapCount}(缺${a.gapBarsMissing}根) | 重复=${a.duplicates} | 量异常=${a.invalidVolume} | 未收盘裁剪=${a.unclosedExcluded}`
    );
  }
  console.log('------------------------------------------------------------------------');
  console.log(`合格触位总计(去重前): ${res.rawQualifiedCount} | 全局 1h 不重叠去重后: ${res.events.length} | 去重丢弃: ${res.dedupExcluded.length}`);
  console.log(`排除统计: ${JSON.stringify(res.excluded.counts)}`);
  if (res.externalEvents.validCount || res.externalEvents.unavailableCount || res.externalEvents.duplicateCount) {
    console.log(`外部 TradingView 事件: 有效=${res.externalEvents.validCount} | 不可用=${res.externalEvents.unavailableCount} | 去重=${res.externalEvents.duplicateCount}`);
  }
  console.log('------------------------------------------------------------------------');
  console.log('一、总体与 2×3 矩阵（扣往返 10bp，缺满 1h 窗不进收益，非正式策略 R）');
  printSummaryLine('ALL (全体去重事件)', res.summary.overall);
  for (const vg of ['HIGH_VOL', 'NORMAL_VOL']) {
    for (const oc of ['RECLAIM', 'CONTINUATION', 'UNCONFIRMED']) {
      printSummaryLine(`${vg} × ${oc}`, res.summary.matrix[vg][oc].all);
    }
  }
  console.log('------------------------------------------------------------------------');
  console.log('二、1H 过滤前后对照（超买/超卖 或 24根严格背离）');
  printSummaryLine('1H_FILTER: ALL', res.summary.by1hFilter.ALL);
  printSummaryLine('1H_FILTER: HIT (命中)', res.summary.by1hFilter.HIT);
  printSummaryLine('1H_FILTER: MISS (未命中)', res.summary.by1hFilter.MISS);
  printSummaryLine('1H_FILTER: NA (数据不足)', res.summary.by1hFilter.NA);
  console.log('  关键组 1H 过滤细拆:');
  printSummaryLine('  HIGH_VOL×RECLAIM | 1H HIT', res.summary.matrix.HIGH_VOL.RECLAIM.h1Hit);
  printSummaryLine('  HIGH_VOL×RECLAIM | 1H MISS', res.summary.matrix.HIGH_VOL.RECLAIM.h1Miss);
  printSummaryLine('  HIGH_VOL×CONT    | 1H HIT', res.summary.matrix.HIGH_VOL.CONTINUATION.h1Hit);
  printSummaryLine('  HIGH_VOL×CONT    | 1H MISS', res.summary.matrix.HIGH_VOL.CONTINUATION.h1Miss);
  printSummaryLine('  NORM_VOL×RECLAIM | 1H HIT', res.summary.matrix.NORMAL_VOL.RECLAIM.h1Hit);
  printSummaryLine('  NORM_VOL×RECLAIM | 1H MISS', res.summary.matrix.NORMAL_VOL.RECLAIM.h1Miss);

  console.log('------------------------------------------------------------------------');
  console.log('三、分月对照（UTC+8；10–11 月分月报告，12 月保留对照，已观察月份不宣称盲测）');
  for (const [m, stats] of Object.entries(res.summary.byMonth)) {
    console.log(`  [${m}]`);
    printSummaryLine('    全体', stats.all);
    printSummaryLine('    放量 × 收回', stats.highVolReclaim);
    printSummaryLine('    放量 × 延续', stats.highVolContinuation);
    printSummaryLine('    普通量 × 收回', stats.normalVolReclaim);
    printSummaryLine('    普通量 × 延续', stats.normalVolContinuation);
    printSummaryLine('    1H 过滤命中', stats.h1Hit);
  }

  // 反例摘要
  const completed = res.events.filter((e) => e.forward1h?.complete);
  const badHighVolReclaim = completed
    .filter((e) => e.stage15m.volGroup === 'HIGH_VOL' && e.stage5m.status === 'RECLAIM' && e.forward1h.netRetPct < 0)
    .sort((a, b) => a.forward1h.netRetPct - b.forward1h.netRetPct)
    .slice(0, 5);
  const posHighVolCont = completed
    .filter((e) => e.stage15m.volGroup === 'HIGH_VOL' && e.stage5m.status === 'CONTINUATION' && e.forward1h.netRetPct > 0)
    .sort((a, b) => b.forward1h.netRetPct - a.forward1h.netRetPct)
    .slice(0, 5);

  console.log('------------------------------------------------------------------------');
  console.log(`四、反例样本（放量×收回负收益 ${badHighVolReclaim.length} 例 / 放量×延续正收益 ${posHighVolCont.length} 例）`);
  for (const e of badHighVolReclaim) {
    console.log(`  [反例·放量收回亏] ${e.tUtc8} -> D ${e.dUtc8} | ${e.stage4h.tier} ${e.stage4h.code} ${e.stage4h.center} | vol=${e.stage15m.volRatio}x | 1H=${e.stage1h.filterStatus} | net=${fmtPct(e.forward1h.netRetPct)} MFE=${fmtPct(e.forward1h.mfePct)} MAE=${fmtPct(e.forward1h.maePct)}`);
  }
  for (const e of posHighVolCont) {
    console.log(`  [反例·放量延续赚] ${e.tUtc8} -> D ${e.dUtc8} | ${e.stage4h.tier} ${e.stage4h.code} ${e.stage4h.center} | vol=${e.stage15m.volRatio}x | 1H=${e.stage1h.filterStatus} | net=${fmtPct(e.forward1h.netRetPct)} MFE=${fmtPct(e.forward1h.mfePct)} MAE=${fmtPct(e.forward1h.maePct)}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmdLine = `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON research/quant04-shadow-replay.mjs ${process.argv.slice(2).join(' ')}`.trim();
  const startTs = Math.floor(Date.parse(args.start) / 1000);
  const endTs = Math.floor(Date.parse(args.end) / 1000);

  let tvRaw = null;
  if (args.tvEvents) {
    tvRaw = fs.readFileSync(args.tvEvents, 'utf8');
  }

  if (args.check7sym) {
    console.log('正在探测七标的在 Binance Vision UM 的数据可用性...');
    const probe = await probeSevenSymbolsBinance();
    for (const p of probe) {
      console.log(`  ${p.symbol.padEnd(4)} (${p.contract.padEnd(8)}): ${p.status.padEnd(25)} | ${JSON.stringify(p.checks)}`);
    }
    const perSymbol = {};
    if (args.fetch7sym) {
      for (const p of probe) {
        if (p.status !== 'FULL_AVAILABLE' && p.status !== 'PARTIAL') {
          perSymbol[p.symbol] = { available: false, status: p.status, checks: p.checks };
          continue;
        }
        console.log(`\n>>> 拉取并复跑 ${p.symbol} (${p.contract})...`);
        const ds = await loadBinanceUmDataset(p.symbol, args.cacheDir, { includeAug4hWarmup: args.includeAug4hWarmup });
        const res = runShadowBuffResearch({
          ...ds,
          asOf: endTs,
          startTs,
          endTs,
          externalEvents: tvRaw,
        });
        printReport(ds, res, cmdLine);
        perSymbol[p.symbol] = {
          available: true,
          status: p.status,
          checks: p.checks,
          fingerprintSha256: ds.fingerprintSha256,
          downloadMeta: ds.downloadMeta,
          audits: res.audits,
          rawQualifiedCount: res.rawQualifiedCount,
          eventCount: res.events.length,
          excludedCounts: res.excluded.counts,
          summary: res.summary,
          events: res.events,
        };
      }
    }
    if (args.jsonOut) {
      fs.writeFileSync(args.jsonOut, JSON.stringify({ version: SHADOW_RESEARCH_VERSION, params: SHADOW_FROZEN_PARAMS, start: args.start, end: args.end, probe, perSymbol }, null, 2));
      console.log(`\n已写入 JSON 报告: ${args.jsonOut}`);
    }
    return;
  }

  let dataset;
  if (args.fixture) {
    dataset = buildSyntheticShadowFixture({ symbol: args.symbol });
    dataset.fingerprintSha256 = computeDatasetFingerprint(dataset);
  } else if (args.inputJson) {
    const parsed = parseOfflineOhlcvImport(fs.readFileSync(args.inputJson, 'utf8'), {
      symbol: args.symbol,
      exchange: args.exchange,
      contract: args.contract,
    });
    if (!parsed.ok) throw new Error(parsed.error);
    dataset = parsed;
    dataset.fingerprintSha256 = computeDatasetFingerprint(dataset);
  } else if (args.input5m) {
    const parsed = parseOfflineOhlcvImport(fs.readFileSync(args.input5m, 'utf8'), {
      symbol: args.symbol,
      exchange: args.exchange,
      contract: args.contract,
    });
    if (!parsed.ok) throw new Error(parsed.error);
    if (args.warmup4h) {
      const raw4h = fs.readFileSync(args.warmup4h, 'utf8');
      const warmBars = raw4h.trim().startsWith('[') || raw4h.trim().startsWith('{')
        ? JSON.parse(raw4h)
        : parseBinanceKlineCsv(raw4h, 14400);
      const merged4h = new Map();
      for (const b of warmBars) merged4h.set(b.time, b);
      for (const b of parsed.timeframes['4h']) merged4h.set(b.time, b);
      parsed.timeframes['4h'] = [...merged4h.values()].sort((a, b) => a.time - b.time);
    }
    dataset = parsed;
    dataset.fingerprintSha256 = computeDatasetFingerprint(dataset);
  } else if (args.fetchBinance) {
    dataset = await loadBinanceUmDataset(args.symbol, args.cacheDir, { includeAug4hWarmup: args.includeAug4hWarmup });
    if (args.export5mCsv) {
      const lines = ['open_time,open,high,low,close,volume'];
      for (const b of dataset.timeframes['5m']) {
        lines.push(`${b.time * 1000},${b.open},${b.high},${b.low},${b.close},${b.volume}`);
      }
      fs.writeFileSync(args.export5mCsv, lines.join('\n') + '\n');
      console.log(`已导出合并 5m CSV（仅供本地离线复跑，勿提交仓库）: ${args.export5mCsv}`);
    }
  } else {
    console.error('请指定 --fetch-binance、--input-5m <file>、--input-json <file>、--check-7sym 或 --fixture');
    process.exit(1);
  }

  const runStart = args.fixture ? dataset.startTs : startTs;
  const runEnd = args.fixture ? dataset.asOf : endTs;
  const res = runShadowBuffResearch({
    ...dataset,
    asOf: runEnd,
    startTs: runStart,
    endTs: runEnd,
    externalEvents: tvRaw ?? dataset.externalEvents ?? null,
  });

  printReport(dataset, res, cmdLine);

  if (args.jsonOut) {
    fs.writeFileSync(args.jsonOut, JSON.stringify({
      version: SHADOW_RESEARCH_VERSION,
      params: SHADOW_FROZEN_PARAMS,
      command: cmdLine,
      start: formatUtc8(runStart),
      end: formatUtc8(runEnd),
      datasetMeta: {
        symbol: dataset.symbol,
        exchange: dataset.exchange,
        contract: dataset.contract,
        fingerprintSha256: dataset.fingerprintSha256,
        downloadMeta: dataset.downloadMeta || null,
        isSyntheticFixture: Boolean(dataset.isSyntheticFixture),
      },
      result: res,
    }, null, 2));
    console.log(`\n已写入 JSON 报告: ${args.jsonOut}`);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((err) => {
    console.error('QUANT-04 复跑失败:', err);
    process.exit(1);
  });
}
