'use strict';
// perf/native/vram.js — VRAM sampler. Native replacement for the Python VRAMSampler (pynvml), via a
// SINGLE streaming nvidia-smi process (--loop-ms) rather than one spawn per second, so it doesn't add
// CPU blips to the very frametimes being captured. Device memory.used == pynvml mem.used (same figure,
// ~±1 MiB). summarize() matches the Python vram.summarize() shape + math exactly.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');
const { pyRound } = require('./stats.js');
// v6.39.0: GPU temperature + why the card is holding its clocks back (power cap / heat), same stream.
const EXT_QUERY = 'memory.used,utilization.gpu,temperature.gpu,clocks_throttle_reasons.active';

function nvidiaSmi() {
  const sys = process.env.SystemRoot || 'C:\\Windows';
  const p = path.join(sys, 'System32', 'nvidia-smi.exe');
  return fs.existsSync(p) ? p : 'nvidia-smi';
}

class VramSampler {
  constructor(intervalMs = 1000) {
    this.interval = intervalMs;
    this.samples = [];          // memory.used in MiB, one per tick
    this.utilPct = null;        // v6.12.0: latest utilization.gpu % (free extra column, live-strip only)
    this.tempC = null;          // v6.39.0: latest GPU core temperature (°C)
    this.throttle = null;       // v6.39.0: latest clocks_throttle_reasons.active bitmask (int)
    this._ext = false;          // v6.39.0: does this driver accept the temp + throttle fields?
    this.totalMb = null;
    this.available = false;
    this._proc = null;
    this._buf = '';
    this._exe = nvidiaSmi();
    try {                        // probe total VRAM + availability up front
      const r = spawnSync(this._exe, ['--query-gpu=memory.total', '--format=csv,noheader,nounits'],
        { encoding: 'utf8', timeout: 8000, windowsHide: true });
      const total = parseInt((r.stdout || '').trim().split(/\r?\n/)[0], 10);
      if (Number.isFinite(total)) { this.totalMb = total; this.available = true; }
    } catch (_) { this.available = false; }
    // v6.39.0: an unknown field makes nvidia-smi reject the WHOLE query, which would cost the VRAM
    // line too — so probe the extended query once and only use it when it answers cleanly.
    if (this.available) {
      try {
        const r = spawnSync(this._exe, ['--query-gpu=' + EXT_QUERY, '--format=csv,noheader,nounits'],
          { encoding: 'utf8', timeout: 8000, windowsHide: true });
        const p = (r.stdout || '').trim().split(/\r?\n/)[0].split(',');
        this._ext = r.status === 0 && p.length === 4 && Number.isFinite(parseInt(p[0], 10));
      } catch (_) { this._ext = false; }
    }
  }

  start() {
    if (!this.available || this._proc) return;
    // v6.12.0: utilization.gpu added to the SAME query (free column, no extra process) — feeds the
    // live overlay perf strip. summarize() reads only the memory samples, so its output is unchanged.
    this._proc = spawn(this._exe,
      ['--query-gpu=' + (this._ext ? EXT_QUERY : 'memory.used,utilization.gpu'), '--format=csv,noheader,nounits', '--loop-ms=' + this.interval],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });   // stderr ignored: an unread pipe can wedge the child
    this._proc.stdout.on('data', (d) => {
      this._buf += d.toString();
      let nl;
      while ((nl = this._buf.indexOf('\n')) >= 0) {
        const line = this._buf.slice(0, nl).trim();
        this._buf = this._buf.slice(nl + 1);
        const parts = line.split(',');
        const v = parseInt(parts[0], 10);
        if (Number.isFinite(v)) this.samples.push(v);
        if (parts.length > 1) { const u = parseInt(parts[1], 10); if (Number.isFinite(u)) this.utilPct = u; }
        if (parts.length > 3) {   // v6.39.0: temperature.gpu, clocks_throttle_reasons.active (hex)
          const tc = parseInt(parts[2], 10); this.tempC = Number.isFinite(tc) ? tc : null;
          const th = parseInt(String(parts[3]).trim(), 16); this.throttle = Number.isFinite(th) ? th : null;
        }
      }
    });
    this._proc.on('error', () => {});   // if it dies, we just have fewer samples (summarize handles it)
  }

  latest() { return this.samples.length ? this.samples[this.samples.length - 1] : null; }
  latestUtil() { return this.utilPct; }   // GPU core utilization % (null until the first sample)
  latestThermal() { return { tempC: this.tempC, throttle: this.throttle }; }   // v6.39.0

  stop() {
    if (this._proc) { try { this._proc.kill(); } catch (_) {} this._proc = null; }
  }

  summarize() {
    if (!this.available || !this.samples.length) {
      return { available: false, avg_vram_mb: null, peak_vram_mb: null,
               total_vram_mb: this.totalMb, peak_pct: null, sample_count: 0 };
    }
    const avg = Math.trunc(this.samples.reduce((a, b) => a + b, 0) / this.samples.length);   // int()
    const peak = Math.max(...this.samples);
    const pct = this.totalMb ? pyRound(peak / this.totalMb * 100, 1) : null;                 // round(.,1)
    return { available: true, avg_vram_mb: avg, peak_vram_mb: peak,
             total_vram_mb: this.totalMb, peak_pct: pct, sample_count: this.samples.length };
  }
}

module.exports = { VramSampler, nvidiaSmi, EXT_QUERY };
