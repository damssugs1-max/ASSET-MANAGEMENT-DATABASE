// Vercel Function: API aplikasi -> Supabase (REST). Kunci rahasia hanya ada di Environment Variables.
const ALLOWED = ['getAssets','getAssetByCode','addAsset','addAssetsBulk','deleteAsset','saveOpname','getRekap','uploadFoto','getOpsi','addOpsi','renameOpsi','deleteOpsi'];
const enc = encodeURIComponent;
const fmt = w => w ? new Date(w).toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' }).slice(0, 16) : '';

function hdr(extra) {
  const k = (process.env.SUPABASE_SERVICE_KEY || '').trim();
  const h = Object.assign({ apikey: k, 'Content-Type': 'application/json' }, extra);
  if (!k.startsWith('sb_')) h.Authorization = 'Bearer ' + k;   // key lama (JWT) butuh header ini
  return h;
}

async function sb(path, opt = {}) {
  const base = (process.env.SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const r = await fetch(base + '/rest/v1/' + path, {
    method: opt.method || 'GET', headers: hdr(opt.headers),
    body: opt.body ? JSON.stringify(opt.body) : undefined
  });
  const t = await r.text();
  let j = null; try { j = t ? JSON.parse(t) : null; } catch (e) {}
  if (!r.ok) { const err = new Error((j && j.message) || t || ('HTTP ' + r.status)); err.code = j && j.code; throw err; }
  return j;
}

async function all(path) {            // ambil semua baris (Supabase membatasi 1000 per request)
  let out = [], off = 0;
  for (;;) {
    const part = await sb(path + (path.includes('?') ? '&' : '?') + 'limit=1000&offset=' + off);
    out = out.concat(part);
    if (part.length < 1000) break;
    off += 1000;
  }
  return out;
}

const BUCKET = 'dokumentasi';
const sbBase = () => (process.env.SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
const putFile = (path, buf) => fetch(sbBase() + '/storage/v1/object/' + BUCKET + '/' + path,
  { method: 'POST', headers: hdr({ 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }), body: buf });

async function storageUpload(path, buf) {
  let r = await putFile(path, buf);
  if (r.ok) return;
  const t = await r.text();
  if (!/bucket not found/i.test(t) && r.status !== 404) throw new Error('Upload foto gagal: ' + t);
  const c = await fetch(sbBase() + '/storage/v1/bucket', { method: 'POST', headers: hdr(), body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true }) });
  if (!c.ok) throw new Error('Gagal membuat bucket penyimpanan: ' + (await c.text()));
  r = await putFile(path, buf);
  if (!r.ok) throw new Error('Upload foto gagal: ' + (await r.text()));
}

async function nextN() {
  const r = await sb('assets?select=kode&kode=like.AST-*&order=kode.desc&limit=1');
  return r.length ? (parseInt(r[0].kode.replace('AST-', ''), 10) || 0) + 1 : 1;
}
const JENIS_OPSI = ['kategori', 'kondisi', 'lokasi', 'pic'];
async function ensureOpsi(jenis, vals) {      // isi dropdown otomatis dari data aset (abaikan jika tabel belum ada)
  try {
    const u = [...new Set(vals.map(v => String(v || '').trim()).filter(Boolean))];
    if (u.length) await sb('opsi?on_conflict=jenis,nilai', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: u.map(nilai => ({ jenis, nilai })) });
  } catch (e) {}
}
const mk = n => 'AST-' + String(n).padStart(5, '0');

const fns = {
  async getAssets() {
    const a = await all('assets?select=*&order=kode.asc');
    return a.map(x => ({ kode: x.kode, nama: x.nama, kategori: x.kategori || '', lokasi: x.lokasi || '',
      kondisi: x.kondisi || '', dibuat: fmt(x.created_at), opname: fmt(x.last_opname) }));
  },

  async getAssetByCode(kode) {
    const r = await sb('assets?select=*&kode=eq.' + enc(String(kode || '').trim()) + '&limit=1');
    return r.length ? { kode: r[0].kode, nama: r[0].nama, kategori: r[0].kategori, lokasi: r[0].lokasi, kondisi: r[0].kondisi } : null;
  },

  async addAsset(a) {
    const nama = String(a.nama || '').trim();
    if (!nama) throw new Error('Nama aset wajib diisi');
    let kode = String(a.kode || '').trim();
    if (!kode) kode = mk(await nextN());
    try {
      await sb('assets', { method: 'POST', headers: { Prefer: 'return=minimal' },
        body: { kode, nama, kategori: a.kategori || '', lokasi: a.lokasi || '', kondisi: a.kondisi || 'Baik' } });
    } catch (e) {
      if (e.code === '23505') throw new Error('Kode aset sudah ada: ' + kode);
      throw e;
    }
    await ensureOpsi('kategori', [a.kategori]); await ensureOpsi('lokasi', [a.lokasi]);
    return kode;
  },

  // baris: Nama;Kategori;Lokasi;Kode(opsional). Kode yang sudah ada dilewati.
  async addAssetsBulk(text) {
    const lines = String(text || '').split('\n').map(s => s.trim()).filter(Boolean);
    if (!lines.length) throw new Error('Data kosong');
    let n = await nextN();
    const seen = new Set(), rows = [];
    lines.forEach(l => {
      const p = l.split(';').map(s => s.trim());
      if (!p[0]) return;
      const kode = p[3] || mk(n++);
      if (seen.has(kode.toLowerCase())) return;
      seen.add(kode.toLowerCase());
      rows.push({ kode, nama: p[0], kategori: p[1] || '', lokasi: p[2] || '', kondisi: 'Baik' });
    });
    let added = 0;
    for (let i = 0; i < rows.length; i += 500) {
      const res = await sb('assets?on_conflict=kode&select=kode', { method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates,return=representation' }, body: rows.slice(i, i + 500) });
      added += res.length;
    }
    await ensureOpsi('kategori', rows.map(r => r.kategori)); await ensureOpsi('lokasi', rows.map(r => r.lokasi));
    return added;
  },

  async uploadFoto(d) {
    const m = /^data:image\/jpeg;base64,(.+)$/.exec(String(d.data || ''));
    if (!m) throw new Error('Format foto tidak valid');
    const buf = Buffer.from(m[1], 'base64');
    if (buf.length > 3 * 1024 * 1024) throw new Error('Ukuran foto terlalu besar');
    const safe = String(d.kode || 'x').replace(/[^A-Za-z0-9_-]/g, '_');
    const path = safe + '/' + Date.now() + '-' + (d.jenis === 'fisik' ? 'fisik' : 'kode') + '-' + Math.random().toString(36).slice(2, 8) + '.jpg';
    await storageUpload(path, buf);
    return sbBase() + '/storage/v1/object/public/' + BUCKET + '/' + path;
  },

  async getOpsi() {
    const r = await all('opsi?select=jenis,nilai&order=urut.asc,nilai.asc');
    const o = { kategori: [], kondisi: [], lokasi: [], pic: [] };
    r.forEach(x => { if (o[x.jenis]) o[x.jenis].push(x.nilai); });
    return o;
  },
  async addOpsi(jenis, nilai) {
    nilai = String(nilai || '').trim();
    if (!JENIS_OPSI.includes(jenis) || !nilai) throw new Error('Data pilihan tidak valid');
    try { await sb('opsi', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: { jenis, nilai } }); }
    catch (e) { if (e.code === '23505') throw new Error('Pilihan sudah ada: ' + nilai); throw e; }
    return true;
  },
  async renameOpsi(jenis, lama, baru) {
    baru = String(baru || '').trim();
    if (!JENIS_OPSI.includes(jenis) || !baru) throw new Error('Data pilihan tidak valid');
    try { await sb('opsi?jenis=eq.' + enc(jenis) + '&nilai=eq.' + enc(lama), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { nilai: baru } }); }
    catch (e) { if (e.code === '23505') throw new Error('Pilihan sudah ada: ' + baru); throw e; }
    return true;
  },
  async deleteOpsi(jenis, nilai) {
    if (!JENIS_OPSI.includes(jenis)) throw new Error('Jenis tidak valid');
    await sb('opsi?jenis=eq.' + enc(jenis) + '&nilai=eq.' + enc(nilai), { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    return true;
  },

  async deleteAsset(kode) {
    await sb('assets?kode=eq.' + enc(kode), { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    return true;
  },

  async saveOpname(d) {
    const r = await sb('assets?select=*&kode=eq.' + enc(String(d.kode || '').trim()) + '&limit=1');
    if (!r.length) throw new Error('Aset tidak ditemukan: ' + d.kode);
    const a = r[0], lokAkt = String(d.lokasiAktual || '').trim() || a.lokasi || '', kondisi = d.kondisi || 'Baik';
    let status = 'Sesuai';
    if (lokAkt.toLowerCase() !== String(a.lokasi || '').toLowerCase()) status = 'Lokasi Berbeda';
    else if (kondisi !== 'Baik') status = 'Perlu Perhatian';
    const periode = d.periode || new Date().toISOString().slice(0, 7);
    await sb('opname', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: {
      periode, kode: a.kode, nama: a.nama, lokasi_sistem: a.lokasi, lokasi_aktual: lokAkt,
      kondisi, catatan: d.catatan || '', petugas: d.petugas || '', status,
      foto_kode: d.fotoKode || null, foto_fisik: d.fotoFisik || null,
      alamat: d.alamat || null, lat: d.lat ?? null, lng: d.lng ?? null, akurasi: d.akurasi ?? null } });
    await sb('assets?kode=eq.' + enc(a.kode), { method: 'PATCH', headers: { Prefer: 'return=minimal' },
      body: { kondisi, last_opname: new Date().toISOString() } });
    return { status, nama: a.nama };
  },

  async getRekap(periode) {
    const assets = await all('assets?select=kode,nama,kategori,lokasi,kondisi&order=kode.asc');
    const ops = await all('opname?select=kode,waktu,kondisi,petugas,catatan,status,foto_kode,foto_fisik,alamat,lat,lng,lokasi_aktual&periode=eq.' + enc(periode) + '&order=waktu.asc,id.asc');
    const latest = {};
    ops.forEach(o => { latest[o.kode] = o; });
    let sudah = 0;
    const rows = assets.map(a => {
      const o = latest[a.kode];
      if (o) sudah++;
      return { kode: a.kode, nama: a.nama, lokasi: a.lokasi || '', status: o ? o.status : 'Belum Opname',
        kategori: a.kategori || '', lokasiAktual: o ? (o.lokasi_aktual || '') : '', kondisi: o ? o.kondisi : (a.kondisi || ''), waktu: o ? fmt(o.waktu) : '', petugas: o ? o.petugas : '', catatan: o ? o.catatan : '',
        fotoKode: o ? o.foto_kode : null, fotoFisik: o ? o.foto_fisik : null, alamat: o ? o.alamat : null, lat: o ? o.lat : null, lng: o ? o.lng : null };
    });
    return { total: assets.length, sudah, belum: assets.length - sudah, rows };
  }
};

module.exports = async (req, res) => {
  const okEnv = !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SERVICE_KEY;

  if (req.method === 'GET') {          // diagnosa: /api/proxy  atau  /api/proxy?test=1
    const info = { ok: true, proxy: 'aktif', SUPABASE_URL_terisi: !!process.env.SUPABASE_URL, SUPABASE_SERVICE_KEY_terisi: !!process.env.SUPABASE_SERVICE_KEY };
    if (okEnv && req.query && req.query.test) {
      try { await sb('assets?select=kode&limit=1'); info.database_ok = true; }
      catch (e) { info.database_ok = false; info.database_error = e.message; }
    }
    return res.status(200).json(info);
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  if (!okEnv) return res.status(500).json({ ok: false, error: 'SUPABASE_URL / SUPABASE_SERVICE_KEY belum diisi di Vercel (Settings → Environment Variables), lalu Redeploy.' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const { fn, args } = body || {};
  if (!ALLOWED.includes(fn)) return res.status(400).json({ ok: false, error: 'Fungsi tidak dikenal' });
  try {
    return res.status(200).json({ ok: true, data: await fns[fn](...(args || [])) });
  } catch (e) {
    return res.status(200).json({ ok: false, error: e.message });
  }
};
