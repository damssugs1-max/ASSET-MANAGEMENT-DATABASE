/* AssetPro – logika aplikasi. Data: Google Sheet via /api/proxy (Apps Script) */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const now = new Date(), nf = n => Number(n).toLocaleString('id-ID');
const cfg = Object.assign({periode: now.toISOString().slice(0,7), petugas: '', co: '', wajibFoto: '1'}, JSON.parse(localStorage.getItem('assetpro') || '{}'));
let S = {total:0, sudah:0, belum:0, rows:[]}, xlsRows = [], scanner = null, curAsset = null;

const CAT = { ok:['Sesuai','#16a34a'], nf:['Belum Ditemukan','#f59e0b'], rl:['Pindah Lokasi','#3b82f6'], dm:['Perlu Perhatian','#ef4444'] };
const cat = r => r.status === 'Belum Opname' ? 'nf' : (r.status === 'Perlu Perhatian' || /^(Rusak|Hilang)/.test(r.kondisi)) ? 'dm' : r.status === 'Lokasi Berbeda' ? 'rl' : 'ok';
const badge = r => { const c = cat(r); return `<span class="badge s-${c}">${CAT[c][0]}</span>`; };

async function api(fn, ...args){
  const r = await fetch('/api/proxy', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({fn, args})});
  const t = await r.text(); let j;
  try { j = JSON.parse(t); }
  catch(e){ throw new Error('API tidak merespons (HTTP ' + r.status + '). ' + (r.status===404 ? 'File api/proxy.js tidak ada di deployment Vercel.' : 'Cek Vercel → Logs. Balasan: ' + t.slice(0,80))); }
  if(!j.ok) throw new Error(j.error || 'Terjadi kesalahan');
  return j.data;
}
let tt; function toast(m){ const t=$('#toast'); t.textContent=m; t.style.display='block'; clearTimeout(tt); tt=setTimeout(()=>t.style.display='none',3200); }
const guard = fn => async (...a) => { try { await fn(...a); } catch(e){ toast('⚠ ' + (e.message||e)); } };

/* ---------- Navigasi ---------- */
const TITLES = {dashboard:['Dashboard','Ringkasan kondisi aset perusahaan Anda'], upload:['Upload Master Excel','Import data aset dari file Excel'], barcode:['Barcode Generator','Buat dan cetak QR code aset'], listaset:['List Asset','Seluruh aset beserta status pemeriksaan'], opname:['Stock Opname','Scan QR, foto dokumentasi, dan pemeriksaan aset'], hasil:['Hasil Pemeriksaan','Status pemeriksaan setiap aset'], laporan:['Laporan','Ringkasan dan ekspor data'], riwayat:['Riwayat Aktivitas','Log pemeriksaan terbaru'], setelan:['Pengaturan','Periode, petugas, dan label']};
function go(p){
  $$('.pg').forEach(x=>x.classList.toggle('on', x.id==='p-'+p));
  $$('#menu a').forEach(x=>x.classList.toggle('on', x.dataset.p===p));
  $('#pTitle').textContent = TITLES[p][0]; $('#pSub').textContent = TITLES[p][1];
  $('#side').classList.remove('open'); $('#scrim').classList.remove('show');
  if(p!=='opname') stopCam();
  if(p==='opname') setTimeout(()=>$('#mCode').focus(), 100);
  window.scrollTo(0,0);
}
$$('#menu a').forEach(a=>a.onclick=()=>go(a.dataset.p));
document.addEventListener('click', e=>{ const g=e.target.closest('[data-go]'); if(g) go(g.dataset.go); });
$('#burger').onclick = ()=>{ $('#side').classList.add('open'); $('#scrim').classList.add('show'); };
$('#scrim').onclick = ()=>{ $('#side').classList.remove('open'); $('#scrim').classList.remove('show'); };

/* ---------- Data & render ---------- */
const refresh = guard(async ()=>{ S = await api('getRekap', cfg.periode); render(); });

function render(){
  const pct = S.total ? S.sudah / S.total * 100 : 0, f1 = n => n.toFixed(1).replace('.', ',');
  $('#kTotal').textContent = nf(S.total); $('#kQr').textContent = nf(S.total);
  $('#kSudah').textContent = nf(S.sudah); $('#kBelum').textContent = nf(S.belum);
  $('#kSudahP').textContent = f1(pct) + '% dari total'; $('#kBelumP').textContent = f1(100-pct) + '% dari total';
  $('#ring').style.setProperty('--p', pct); $('#ringP').textContent = f1(pct) + '%';
  $('#lgS').textContent = nf(S.sudah); $('#lgB').textContent = nf(S.belum); $('#lgT').textContent = nf(S.total);
  $('#perLbl').textContent = 'Periode ' + cfg.periode;
  // status donut
  const cnt = {ok:0,nf:0,rl:0,dm:0}; S.rows.forEach(r=>cnt[cat(r)]++);
  let acc = 0, stops = [];
  Object.keys(CAT).forEach(k=>{ const a = S.total ? cnt[k]/S.total*100 : 0; stops.push(`${CAT[k][1]} ${acc}% ${acc+a}%`); acc += a; });
  $('#donut').style.setProperty('--c', stops.join(',') || '#e2e8f0 0 100%');
  $('#stLegend').innerHTML = Object.keys(CAT).map(k=>`<li><i class="d" style="background:${CAT[k][1]}"></i>${CAT[k][0]}<b>${nf(cnt[k])} (${S.total?(cnt[k]/S.total*100).toFixed(1).replace('.',','):0}%)</b></li>`).join('');
  $('#bellN').textContent = cnt.rl + cnt.dm;
  // laporan
  $('#lapStats').innerHTML = `<div><b>${nf(S.total)}</b>Total Aset</div>` + Object.keys(CAT).map(k=>`<div><b style="color:${CAT[k][1]}">${nf(cnt[k])}</b>${CAT[k][0]}</div>`).join('');
  lineChart(); renderActs(); renderHasil(); renderPick(); renderOp(); renderList();
}

function lineChart(){
  const m = {}; S.rows.filter(r=>r.waktu).forEach(r=>{ const d=r.waktu.slice(0,10); m[d]=(m[d]||0)+1; });
  const days = Object.keys(m).sort(), el = $('#chart');
  if(!days.length){ el.innerHTML = '<p class="mut">Belum ada data opname pada periode ini.</p>'; return; }
  let c = 0; const v = days.map(d=>c+=m[d]), W=520, H=210, p=36, mx = Math.max(S.total, c, 1);
  const x = i => p + (days.length>1 ? i*(W-p*2)/(days.length-1) : (W-p*2)/2), y = n => H-p-(n/mx)*(H-p*2);
  const pts = v.map((n,i)=>`${x(i)},${y(n)}`).join(' ');
  const grid = [0,.25,.5,.75,1].map(t=>`<line x1="${p}" x2="${W-p}" y1="${y(mx*t)}" y2="${y(mx*t)}" stroke="#e5eaf3"/><text x="${p-6}" y="${y(mx*t)+4}" text-anchor="end" font-size="10" fill="#64748b">${nf(Math.round(mx*t))}</text>`).join('');
  const lbl = days.map((d,i)=>(days.length<9||i%Math.ceil(days.length/8)===0)?`<text x="${x(i)}" y="${H-12}" text-anchor="middle" font-size="10" fill="#64748b">${d.slice(8)}/${d.slice(5,7)}</text>`:'').join('');
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${grid}${lbl}<polygon points="${x(0)},${y(0)} ${pts} ${x(days.length-1)},${y(0)}" fill="rgba(29,95,224,.12)"/><polyline points="${pts}" fill="none" stroke="#1d5fe0" stroke-width="2.5"/>${v.map((n,i)=>`<circle cx="${x(i)}" cy="${y(n)}" r="3.5" fill="#1d5fe0"/>`).join('')}</svg>`;
}

const actRows = n => [...S.rows].filter(r=>r.waktu).sort((a,b)=>b.waktu.localeCompare(a.waktu)).slice(0,n)
  .map(r=>`<tr><td>${esc(r.waktu)}</td><td>Scan Aset Berhasil</td><td>${esc(r.petugas||'-')}</td><td>${esc(r.nama)} &nbsp;${badge(r)}</td></tr>`).join('') || '<tr><td colspan="4" class="mut">Belum ada aktivitas</td></tr>';
function renderActs(){ $('#tbAct').innerHTML = actRows(5); $('#tbHist').innerHTML = actRows(300); }

const fotoCell = r => [['Kode Aset', r.fotoKode], ['Fisik Aset', r.fotoFisik]].filter(x=>x[1])
  .map(x=>`<a href="${esc(x[1])}" target="_blank" rel="noopener"><img class="tn" src="${esc(x[1])}" title="${x[0]}" loading="lazy" alt=""></a>`).join('') || '-';
const peta = r => (r.lat !== null && r.lat !== undefined && r.lat !== '') ? `${r.alamat ? esc(r.alamat) + '<br>' : ''}<a href="https://www.google.com/maps?q=${r.lat},${r.lng}" target="_blank" rel="noopener">Lihat peta</a>` : '-';
function renderHasil(){
  const q = $('#hQ').value.toLowerCase(), st = $('#hStatus').value;
  const list = S.rows.filter(r=>(!st||cat(r)===st) && (r.kode+r.nama+r.kategori+r.lokasi+r.lokasiAktual).toLowerCase().includes(q)).slice(0,500);
  $('#tbHasil').innerHTML = list.map(r=>`<tr><td><b>${esc(r.kode)}</b></td><td>${esc(r.nama)}</td><td>${esc(r.kategori||'-')}</td><td>${esc(r.kondisi||'-')}</td><td>${esc(r.lokasi||'-')}</td><td>${esc(r.lokasiAktual||'-')}</td><td>${badge(r)}</td><td>${esc(r.petugas||'-')}</td><td>${esc(r.waktu||'-')}</td><td>${fotoCell(r)}</td><td style="white-space:normal;min-width:230px">${peta(r)}</td></tr>`).join('') || '<tr><td colspan="11" class="mut">Tidak ada data</td></tr>';
}
$('#hQ').oninput = renderHasil; $('#hStatus').onchange = renderHasil;

/* ---------- Upload Excel ---------- */
const hdr = (o, keys) => { const k = Object.keys(o).find(h=>keys.some(x=>h.toLowerCase().replace(/[^a-z]/g,'').includes(x))); return k ? String(o[k]).replace(/[;\n\t]/g,' ').trim() : ''; };
$('#xlsFile').onchange = e=>{
  const f = e.target.files[0]; if(!f) return;
  const fr = new FileReader();
  fr.onload = ev=>{
    const wb = XLSX.read(ev.target.result, {type:'array'});
    const js = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {defval:''});
    xlsRows = js.map(o=>[hdr(o,['nama']), hdr(o,['kategori']), hdr(o,['lokasi']), hdr(o,['kode'])]).filter(r=>r[0]);
    $('#xlsInfo').textContent = f.name + ' – ' + nf(xlsRows.length) + ' aset terbaca';
    $('#btnImport').disabled = !xlsRows.length;
    if(!xlsRows.length) toast('Kolom "Nama Aset" tidak ditemukan');
  };
  fr.readAsArrayBuffer(f);
};
$('#btnImport').onclick = guard(async ()=>{
  const b = $('#btnImport'); b.disabled = true; $('#impBar').hidden = false;
  let done = 0, added = 0;
  for(let i=0; i<xlsRows.length; i+=150){
    const part = xlsRows.slice(i, i+150);
    added += await api('addAssetsBulk', part.map(r=>r.join(';')).join('\n'));
    done += part.length; $('#impBar i').style.width = (done/xlsRows.length*100)+'%';
  }
  toast(`✔ ${nf(added)} aset tersimpan`); xlsRows = []; $('#xlsInfo').textContent = 'Pilih file Excel / CSV'; $('#xlsFile').value=''; $('#impBar').hidden = true; refresh();
});
const tpl = ()=>{ const ws = XLSX.utils.aoa_to_sheet([['Kode Aset','Nama Aset','Kategori','Lokasi'],['AST-00001','Laptop Dell Latitude','Elektronik','Ruang IT']]); const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Aset'); XLSX.writeFile(wb, 'template_aset.xlsx'); };
$('#btnTpl').onclick = $('#qaTpl').onclick = tpl;
$('#btnAdd').onclick = guard(async ()=>{
  const k = await api('addAsset', {kode:$('#mKode').value, nama:$('#mNama').value, kategori:$('#mKat').value, lokasi:$('#mLok').value});
  toast('Tersimpan: ' + k); ['#mKode','#mNama','#mKat','#mLok'].forEach(i=>$(i).value=''); refresh();
});

/* ---------- Barcode Generator (filter nama / kategori / lokasi) ---------- */
const bcSel = new Set();
function fillSel(id, key, label){
  const el = $(id), cur = el.value, m = {};
  S.rows.forEach(r=>{ const v = (r[key]||'').trim(); if(v) m[v] = (m[v]||0) + 1; });
  el.innerHTML = `<option value="">${label}</option>` + Object.keys(m).sort((x,y)=>x.localeCompare(y,'id')).map(v=>`<option value="${esc(v)}">${esc(v)} (${m[v]})</option>`).join('');
  el.value = cur;
}
const bcList = ()=>{
  const q = $('#bcQ').value.toLowerCase().trim(), k = $('#bcKat').value, l = $('#bcLok').value;
  return S.rows.filter(r=>(!k || r.kategori===k) && (!l || r.lokasi===l) && (!q || (r.kode+' '+r.nama).toLowerCase().includes(q)));
};
function renderPick(){
  fillSel('#bcKat', 'kategori', 'Semua kategori'); fillSel('#bcLok', 'lokasi', 'Semua lokasi');
  $('#dlNama').innerHTML = [...new Set(S.rows.map(r=>r.nama))].slice(0,300).map(v=>`<option value="${esc(v)}">`).join('');
  $('#bcTot').textContent = nf(S.total); renderPickBody();
}
function renderPickBody(){
  const list = bcList();
  $('#tbPick').innerHTML = list.slice(0,200).map(r=>`<tr><td style="width:34px"><input type="checkbox" class="chk" value="${esc(r.kode)}"${bcSel.has(r.kode)?' checked':''}></td><td><b>${esc(r.kode)}</b></td><td>${esc(r.nama)}</td><td>${esc(r.kategori||'-')}</td><td>${esc(r.lokasi||'-')}</td></tr>`).join('') || '<tr><td colspan="5" class="mut">Tidak ada aset yang cocok</td></tr>';
  $('#bcInfo').textContent = `${nf(list.length)} aset cocok filter • ${nf(bcSel.size)} dicentang` + (list.length>200 ? ' • daftar menampilkan 200 pertama' : '');
}
['#bcQ'].forEach(i=>$(i).oninput = renderPickBody); ['#bcKat','#bcLok'].forEach(i=>$(i).onchange = renderPickBody);
$('#tbPick').onchange = e=>{ const c = e.target.closest('.chk'); if(!c) return; c.checked ? bcSel.add(c.value) : bcSel.delete(c.value); renderPickBody(); };
$('#bcSelAll').onclick = ()=>{ bcList().forEach(r=>bcSel.add(r.kode)); renderPickBody(); };
$('#bcClear').onclick = ()=>{ bcSel.clear(); renderPickBody(); };
$('#bcReset').onclick = ()=>{ $('#bcQ').value = ''; $('#bcKat').value = ''; $('#bcLok').value = ''; renderPickBody(); };
$('#bcGen').onclick = ()=>{
  let items = bcSel.size ? S.rows.filter(r=>bcSel.has(r.kode)) : bcList();
  if(!items.length) return toast('Tidak ada aset untuk dibuat label');
  const MAX = 500, cut = items.length > MAX; items = items.slice(0, MAX);
  const size = +$('#bcSize').value, area = $('#printArea');
  area.style.setProperty('--w', (size+30)+'px'); area.innerHTML = '';
  items.forEach(a=>{
    const d = document.createElement('div'); d.className = 'label';
    d.innerHTML = '<div class="co"></div><div class="qr"></div><div class="nm"></div><div class="cd"></div><div class="mt"></div>';
    d.querySelector('.co').textContent = $('#bcTitle').value.trim() || cfg.co;
    d.querySelector('.nm').textContent = a.nama;   // nama aset di bawah QR
    d.querySelector('.cd').textContent = a.kode;   // kode aset di bawah nama
    d.querySelector('.mt').textContent = [$('#bcShowKat').checked && a.kategori, $('#bcShowLok').checked && a.lokasi].filter(Boolean).join(' • ');
    area.appendChild(d);
    new QRCode(d.querySelector('.qr'), {text:a.kode, width:size, height:size, correctLevel:QRCode.CorrectLevel.M});
  });
  $('#bcCnt').textContent = `(${items.length} label${cut ? ', dibatasi maks. ' + MAX : ''})`;
  toast(items.length + ' label dibuat');
};
$('#bcPrint').onclick = ()=>{ if(!$('#printArea').children.length) $('#bcGen').click(); setTimeout(()=>window.print(), 400); };

/* ---------- List Asset (semua aset + status, filter per header) ---------- */
const LA = {sort:'kode', dir:1, page:1, size:50};
const LCOLS = {kode:r=>r.kode, nama:r=>r.nama, kategori:r=>r.kategori||'', kondisi:r=>r.kondisi||'', lokasi:r=>r.lokasi||'', aktual:r=>r.lokasiAktual||'', status:r=>CAT[cat(r)][0], pic:r=>r.petugas||'', waktu:r=>r.waktu||''};
const LSEL = ['kategori','kondisi','lokasi','aktual','status','pic'];
function fillLaFilters(){
  LSEL.forEach(k=>{
    const el = $('#lf-'+k), cur = el.value;
    const vals = [...new Set(S.rows.map(LCOLS[k]).filter(Boolean))].sort((x,y)=>x.localeCompare(y,'id',{numeric:true}));
    el.innerHTML = '<option value="">Semua</option>' + vals.map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join('');
    el.value = cur;
  });
}
function laFiltered(){
  const q = $('#laQ').value.toLowerCase().trim(), kd = $('#lf-kode').value.toLowerCase().trim(), nm = $('#lf-nama').value.toLowerCase().trim();
  const list = S.rows.filter(r=>{
    if(kd && !r.kode.toLowerCase().includes(kd)) return false;
    if(nm && !r.nama.toLowerCase().includes(nm)) return false;
    for(const k of LSEL){ const v = $('#lf-'+k).value; if(v && LCOLS[k](r) !== v) return false; }
    return !q || Object.values(LCOLS).map(g=>g(r)).join(' ').toLowerCase().includes(q);
  });
  const g = LCOLS[LA.sort];
  return list.sort((x,y)=>LA.dir * String(g(x)).localeCompare(String(g(y)), 'id', {numeric:true}));
}
function renderList(){ fillLaFilters(); renderListBody(); }
function renderListBody(){
  const list = laFiltered(), pages = Math.max(1, Math.ceil(list.length / LA.size));
  LA.page = Math.min(Math.max(1, LA.page), pages);
  const rows = list.slice((LA.page-1)*LA.size, LA.page*LA.size);
  $('#tbLA').innerHTML = rows.map(r=>`<tr><td><b>${esc(r.kode)}</b></td><td>${esc(r.nama)}</td><td>${esc(r.kategori||'-')}</td><td>${esc(r.kondisi||'-')}</td><td>${esc(r.lokasi||'-')}</td><td>${esc(r.lokasiAktual||'-')}</td><td>${badge(r)}</td><td>${esc(r.petugas||'-')}</td><td>${esc(r.waktu||'-')}</td></tr>`).join('') || '<tr><td colspan="9" class="mut">Tidak ada aset yang cocok</td></tr>';
  $('#laCount').textContent = `(${nf(list.length)} dari ${nf(S.total)} aset)`;
  $('#laPg').textContent = `Halaman ${LA.page} dari ${pages}`;
  $('#laPrev').disabled = LA.page <= 1; $('#laNext').disabled = LA.page >= pages;
  $$('#laHead th').forEach(t=>{ t.textContent = t.dataset.t + (LA.sort === t.dataset.k ? (LA.dir > 0 ? ' ▲' : ' ▼') : ''); });
}
$('#laHead').onclick = e=>{ const t = e.target.closest('th'); if(!t) return; LA.dir = LA.sort === t.dataset.k ? -LA.dir : 1; LA.sort = t.dataset.k; LA.page = 1; renderListBody(); };
['#laQ','#lf-kode','#lf-nama'].forEach(i=>$(i).oninput = ()=>{ LA.page = 1; renderListBody(); });
LSEL.forEach(k=>$('#lf-'+k).onchange = ()=>{ LA.page = 1; renderListBody(); });
$('#laSize').onchange = ()=>{ LA.size = +$('#laSize').value; LA.page = 1; renderListBody(); };
$('#laPrev').onclick = ()=>{ LA.page--; renderListBody(); };
$('#laNext').onclick = ()=>{ LA.page++; renderListBody(); };
$('#laReset').onclick = ()=>{ ['#laQ','#lf-kode','#lf-nama'].concat(LSEL.map(k=>'#lf-'+k)).forEach(i=>$(i).value = ''); LA.page = 1; renderListBody(); };
$('#laXls').onclick = ()=>{
  const data = [['Kode Aset','Nama Aset','Kategori','Kondisi','Lokasi Sistem','Lokasi Aktual','Status','PIC','Waktu Opname'], ...laFiltered().map(r=>Object.values(LCOLS).map(g=>g(r)))];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), 'List Asset');
  XLSX.writeFile(wb, 'list_asset.xlsx');
};

/* ---------- Stock Opname + dokumentasi foto (GPS & waktu) ---------- */
let photos = {kode:null, fisik:null}, geo = null, geoWatch = null, vStream = null, vWhich = null;
const JENIS = {kode:'Kode Aset', fisik:'Fisik Aset'};
const gMsg = (m, err)=>{ const e=$('#gps'); e.textContent=m; e.style.color = err ? '#b91c1c' : '#16a34a'; };

let lastGc = null, gcBusy = false;
const jarak = (p, q)=>Math.hypot((p.lat-q.lat)*111000, (p.lng-q.lng)*111000*Math.cos(p.lat*Math.PI/180));
function updateGps(){
  if(!geo) return;
  gMsg(geo.alamat ? `✔ Lokasi: ${geo.alamat} (±${geo.acc} m)` : `✔ GPS ${geo.lat.toFixed(5)}, ${geo.lng.toFixed(5)} (±${geo.acc} m) - mencari nama lokasi...`);
}
// koordinat -> nama tempat (OpenStreetMap Nominatim, cadangan BigDataCloud)
async function reverseGeo(lat, lng){
  const sig = ms=>{ const c = new AbortController(); setTimeout(()=>c.abort(), ms); return c.signal; };
  const uniq = arr=>{ const seen = new Set(); return arr.filter(p=>p && !seen.has(p.toLowerCase()) && seen.add(p.toLowerCase())); };
  try{
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1&accept-language=id`, {signal:sig(8000)});
    const a = (await r.json()).address || {};
    const out = uniq([a.road, a.neighbourhood || a.quarter, a.village || a.suburb || a.hamlet, a.city_district, a.city || a.county || a.town || a.municipality, a.state]);
    if(out.length >= 2) return out.join(', ');
  }catch(e){}
  try{
    const r = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=id`, {signal:sig(8000)});
    const j = await r.json(), out = uniq([j.locality, j.city, j.principalSubdivision]);
    if(out.length) return out.join(', ');
  }catch(e){}
  return '';
}
async function maybeGeocode(){
  if(gcBusy || !geo || (lastGc && jarak(lastGc, geo) < 40)) return;
  gcBusy = true; const g = {lat:geo.lat, lng:geo.lng};
  try{ const a = await reverseGeo(g.lat, g.lng); if(a && geo){ geo.alamat = a; lastGc = g; } }catch(e){}
  gcBusy = false; updateGps();
}
function startGeo(){
  stopGeo(); geo = null; lastGc = null; gMsg('Mencari lokasi GPS...');
  if(!navigator.geolocation) return gMsg('⚠ GPS tidak didukung perangkat ini', true);
  geoWatch = navigator.geolocation.watchPosition(
    p=>{ geo = {lat:p.coords.latitude, lng:p.coords.longitude, acc:Math.round(p.coords.accuracy), alamat:(geo && geo.alamat) || ''}; updateGps(); maybeGeocode(); },
    e=>gMsg('⚠ Lokasi tidak tersedia: ' + (e.code===1 ? 'izin lokasi ditolak. Izinkan Lokasi di browser.' : e.message), true),
    {enableHighAccuracy:true, maximumAge:5000, timeout:20000});
}
function stopGeo(){ if(geoWatch!==null){ navigator.geolocation.clearWatch(geoWatch); geoWatch = null; } }

function resetSlots(){ ['kode','fisik'].forEach(j=>{ $('#th-'+j).innerHTML=''; $('#sl-'+j).classList.remove('done'); }); }
function setPhoto(w, d){ photos[w] = d; $('#th-'+w).innerHTML = `<img src="${d}" alt="">`; $('#sl-'+w).classList.add('done'); }

const picList = ()=>OPSI.pic.includes(cfg.petugas) || !cfg.petugas ? OPSI.pic : [cfg.petugas, ...OPSI.pic];
function openForm(code){
  code = String(code||'').trim().toLowerCase(); if(!code) return;
  const a = S.rows.find(r=>r.kode.toLowerCase()===code);
  if(!a) return toast('Aset tidak ditemukan: ' + code);
  if(!cfg.petugas){ stopCam(); go('opname'); $('#picSel').focus(); return toast('Pilih PIC Stock Opname terlebih dulu'); }
  stopCam(); stopVid(); curAsset = a; photos = {kode:null, fisik:null}; resetSlots();
  if(navigator.vibrate) navigator.vibrate(100);
  $('#oKode').value = a.kode; $('#oNama').value = a.nama; $('#oKat').value = a.kategori || '-';
  $('#oLokS').value = a.lokasi; $('#oLokA').value = a.lokasiAktual || a.lokasi; $('#oCat').value = '';
  $('#oKon').innerHTML = opts(!a.kondisi || OPSI.kondisi.includes(a.kondisi) ? OPSI.kondisi : [...OPSI.kondisi, a.kondisi], a.kondisi || 'Baik');
  $('#oPic').innerHTML = opts(picList(), cfg.petugas);
  $('#dlg').showModal(); startGeo();
}
$('#dlg').addEventListener('close', ()=>{ stopGeo(); stopVid(); });
$('#btnFind').onclick = ()=>{ openForm($('#mCode').value); $('#mCode').value=''; };
$('#mCode').onkeydown = e=>{ if(e.key==='Enter'){ e.preventDefault(); $('#btnFind').click(); } };
$('#oCancel').onclick = ()=>$('#dlg').close();

// kamera untuk foto dokumentasi
async function openVid(which){
  vWhich = which; stopVid();
  try{
    vStream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}, width:{ideal:1920}}, audio:false});
    const v = $('#vid'); v.srcObject = vStream; await v.play(); $('#vbox').hidden = false;
  }catch(e){ $('#vFile').click(); }   // cadangan: kamera bawaan perangkat
}
function stopVid(){ if(vStream){ vStream.getTracks().forEach(t=>t.stop()); vStream = null; } $('#vbox').hidden = true; }

// tempel info aset + GPS + waktu pengambilan ke foto
function wrap(x, text, maxW){
  const out = []; let line = '';
  text.split(' ').forEach(w=>{ const t = line ? line + ' ' + w : w; if(x.measureText(t).width > maxW && line){ out.push(line); line = w; } else line = t; });
  if(line) out.push(line); return out;
}
function stamp(src, w, h){
  const sc = Math.min(1, 1024/Math.max(w,h)), cw = Math.round(w*sc), ch = Math.round(h*sc);
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const x = c.getContext('2d'); x.drawImage(src, 0, 0, cw, ch);
  const fs = Math.max(12, Math.round(cw/42)), lh = Math.round(fs*1.4), maxW = cw - fs*1.2;
  x.font = `600 ${fs}px Arial, sans-serif`; x.textBaseline = 'top';
  const waktu = new Date().toLocaleString('id-ID', {timeZone:'Asia/Jakarta', day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false}) + ' WIB';
  const loc = !geo ? 'Lokasi: tidak tersedia' : 'Lokasi: ' + (geo.alamat || `${geo.lat.toFixed(6)}, ${geo.lng.toFixed(6)}`);
  const lines = [...wrap(x, `[${JENIS[vWhich]}] ${curAsset.kode} - ${curAsset.nama}`, maxW).slice(0,2), 'PIC Stock Opname: ' + ($('#oPic').value || cfg.petugas), ...wrap(x, loc, maxW).slice(0,3), 'Waktu: ' + waktu];
  const bh = lines.length*lh + fs;
  x.fillStyle = 'rgba(0,0,0,.62)'; x.fillRect(0, ch-bh, cw, bh);
  x.fillStyle = '#fff'; lines.forEach((t,i)=>x.fillText(t, fs*.6, ch-bh + fs*.5 + i*lh));
  return c.toDataURL('image/jpeg', .65);
}
$$('[data-shot]').forEach(b=>b.onclick = ()=>openVid(b.dataset.shot));
$('#vSnap').onclick = ()=>{ const v=$('#vid'); if(!v.videoWidth) return; setPhoto(vWhich, stamp(v, v.videoWidth, v.videoHeight)); stopVid(); };
$('#vCancel').onclick = stopVid;
$('#vFile').onchange = e=>{
  const f = e.target.files[0]; if(!f) return;
  const im = new Image();
  im.onload = ()=>{ setPhoto(vWhich, stamp(im, im.naturalWidth, im.naturalHeight)); URL.revokeObjectURL(im.src); };
  im.src = URL.createObjectURL(f); e.target.value = '';
};

$('#oSave').onclick = guard(async ()=>{
  if(!$('#oPic').value) return toast('PIC Stock Opname wajib dipilih');
  if(cfg.wajibFoto==='1' && (!photos.kode || !photos.fisik)) return toast('Foto dokumentasi Kode Aset dan Fisik Aset wajib diambil');
  const b = $('#oSave'); b.disabled = true; b.textContent = 'Mengunggah...';
  try{
    const up = j => photos[j] ? api('uploadFoto', {kode:curAsset.kode, jenis:j, data:photos[j]}) : Promise.resolve('');
    const [fk, ff] = await Promise.all([up('kode'), up('fisik')]);
    const r = await api('saveOpname', {kode:curAsset.kode, periode:cfg.periode, petugas:$('#oPic').value, lokasiAktual:$('#oLokA').value,
      kondisi:$('#oKon').value, catatan:$('#oCat').value, fotoKode:fk, fotoFisik:ff,
      alamat: geo ? (geo.alamat || '') : '', lat: geo ? geo.lat : null, lng: geo ? geo.lng : null, akurasi: geo ? geo.acc : null});
    $('#dlg').close(); toast(`✔ ${r.nama} → ${r.status}`); refresh();
  } finally { b.disabled = false; b.textContent = 'Simpan Opname'; }
});

/* ---------- Kamera ---------- */
const camMsg = (m, err)=>{ const e=$('#camInfo'); e.textContent=m; e.style.color = err ? '#b91c1c' : '#16a34a'; };
function camErr(e){
  const n = (e&&e.name)||'', m = String((e&&e.message)||e);
  if(!window.isSecureContext) return '⚠ Halaman harus HTTPS agar kamera bisa dipakai.';
  if(n==='NotAllowedError' || /permission|denied/i.test(m)) return '⚠ Izin kamera ditolak. Klik ikon gembok di address bar → izinkan Kamera, lalu muat ulang.';
  if(n==='NotFoundError') return '⚠ Kamera tidak ditemukan (perangkat tanpa webcam?). Gunakan HP atau scanner USB.';
  if(n==='NotReadableError') return '⚠ Kamera sedang dipakai aplikasi lain. Tutup lalu coba lagi.';
  return '⚠ Gagal membuka kamera: ' + n + ' ' + m;
}
async function startCam(){
  if(scanner) return;
  if(typeof Html5Qrcode==='undefined') return camMsg('⚠ Library scanner gagal dimuat. Cek internet.', true);
  camMsg('Membuka kamera...'); $('#camInfo').style.color='';
  const inst = new Html5Qrcode('reader', {formatsToSupport:[Html5QrcodeSupportedFormats.QR_CODE], experimentalFeatures:{useBarCodeDetectorIfSupported:true}, verbose:false});
  const cf = {fps:10, qrbox:(w,h)=>{ const s=Math.floor(Math.min(w,h)*.7); return {width:s,height:s}; }}, tries = []; let last = null;
  try{
    const cams = await Html5Qrcode.getCameras();
    if(cams.length){ const back = cams.find(c=>/back|rear|environment|belakang/i.test(c.label)) || cams[cams.length-1]; tries.push(back.id, ...cams.filter(c=>c.id!==back.id).map(c=>c.id)); }
  }catch(e){ last = e; }
  if(!last || last.name!=='NotAllowedError') tries.push({facingMode:'environment'}, {facingMode:'user'});
  for(const t of tries){
    try{
      await inst.start(t, cf, txt=>{ stopCam(); openForm(txt); }, ()=>{});
      scanner = inst; $('#camOn').hidden = true; $('#camOff').hidden = false; return camMsg('✔ Kamera aktif. Arahkan ke QR code.');
    }catch(e){ last = e; if(e&&e.name==='NotAllowedError') break; }
  }
  camMsg(camErr(last), true);
}
function stopCam(){
  if(!scanner) return; const s = scanner; scanner = null;
  s.stop().then(()=>s.clear()).catch(()=>{}); $('#camOn').hidden = false; $('#camOff').hidden = true; $('#camInfo').textContent = '';
}
$('#camOn').onclick = startCam; $('#camOff').onclick = stopCam;
$('#camFile').onchange = e=>{
  const f = e.target.files[0]; if(!f) return;
  const s = new Html5Qrcode('reader');
  s.scanFile(f, false).then(t=>{ openForm(t); s.clear(); }).catch(()=>toast('QR tidak terbaca pada foto')).finally(()=>e.target.value='');
};

/* ---------- Laporan, pengaturan, lain-lain ---------- */
$('#btnXls').onclick = ()=>{
  const data = [['Kode','Nama','Lokasi','Status','Kondisi','Waktu','Petugas','Catatan','Foto Kode Aset','Foto Fisik Aset','Alamat Lokasi','Latitude','Longitude'], ...S.rows.map(r=>[r.kode,r.nama,r.lokasi,CAT[cat(r)][0],r.kondisi,r.waktu,r.petugas,r.catatan,r.fotoKode||'',r.fotoFisik||'',r.alamat||'',r.lat??'',r.lng??''])];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), 'Opname');
  XLSX.writeFile(wb, `laporan_opname_${cfg.periode}.xlsx`);
};
$('#btnLapPrint').onclick = ()=>window.print();
const saveCfg = ()=>localStorage.setItem('assetpro', JSON.stringify(cfg));
$('#btnSet').onclick = ()=>{
  cfg.periode = $('#sPeriode').value.trim() || cfg.periode; cfg.co = $('#sCo').value.trim(); cfg.wajibFoto = $('#sFoto').value;
  saveCfg(); applyCfg(); toast('Pengaturan tersimpan'); refresh();
};
function applyCfg(){
  $('#sPeriode').value = cfg.periode; $('#sCo').value = cfg.co; $('#sFoto').value = cfg.wajibFoto;
  $('#uname').textContent = cfg.petugas || 'Admin'; $('#avatar').textContent = (cfg.petugas || 'A')[0].toUpperCase();
}
$('#qaHelp').onclick = ()=>toast('Alur: Upload Excel → Cetak Barcode → Scan/Opname → Laporan');
$('#qaAdm').onclick = ()=>toast('Hubungi administrator sistem Anda.');
$('#bell').onclick = ()=>{ $('#hStatus').value = ''; go('hasil'); };
$('#today').textContent = now.toLocaleDateString('id-ID', {day:'numeric', month:'short', year:'numeric'});

/* ---------- Master dropdown (kategori, kondisi, lokasi, PIC) ---------- */
let OPSI = {kategori:[], kondisi:['Baik','Rusak Ringan','Rusak Berat','Hilang'], lokasi:[], pic:[]};
const MASTER = [['kategori','Kategori Aset','Contoh: Elektronik'], ['kondisi','Kondisi Aset','Contoh: Baik'], ['lokasi','Lokasi','Contoh: Ruang IT'], ['pic','PIC Stock Opname','Nama petugas']];
function opts(arr, sel, ph){ return (ph !== undefined ? `<option value="">${ph}</option>` : '') + arr.map(v=>`<option${v===sel?' selected':''}>${esc(v)}</option>`).join(''); }
async function loadOpsi(){
  try{ const o = await api('getOpsi'); OPSI = Object.assign(OPSI, o); if(!OPSI.kondisi.length) OPSI.kondisi = ['Baik','Rusak Ringan','Rusak Berat','Hilang']; }catch(e){}
  renderOpsi();
}
function renderOpsi(){
  $('#dlKat').innerHTML = OPSI.kategori.map(v=>`<option value="${esc(v)}">`).join('');
  $('#dlLokasi').innerHTML = OPSI.lokasi.map(v=>`<option value="${esc(v)}">`).join('');
  $('#picSel').innerHTML = opts(picList(), cfg.petugas, OPSI.pic.length ? '- Pilih PIC -' : '- Tambahkan PIC di Pengaturan -');
  $('#masterGrid').innerHTML = MASTER.map(([j, t, ph])=>`<div class="mbox"><b>${t}</b>
    <div class="pills">${OPSI[j].map(v=>`<span class="pill">${esc(v)}<button data-ed="${j}" data-v="${esc(v)}" title="Ubah">✎</button><button data-rm="${j}" data-v="${esc(v)}" title="Hapus">✕</button></span>`).join('') || '<span class="mut">Belum ada pilihan</span>'}</div>
    <div class="row"><input data-in="${j}" placeholder="${ph}"><button class="btn" data-add="${j}">Tambah</button></div></div>`).join('');
}
$('#masterGrid').addEventListener('click', guard(async e=>{
  const t = e.target.closest('button'); if(!t) return;
  if(t.dataset.add){
    const inp = $(`[data-in="${t.dataset.add}"]`), v = inp.value.trim(); if(!v) return;
    await api('addOpsi', t.dataset.add, v); toast('Ditambahkan: ' + v);
  } else if(t.dataset.rm){
    if(!confirm(`Hapus pilihan "${t.dataset.v}"?`)) return;
    await api('deleteOpsi', t.dataset.rm, t.dataset.v); toast('Dihapus');
  } else if(t.dataset.ed){
    const n = prompt('Ubah nama pilihan:', t.dataset.v); if(!n || n.trim() === t.dataset.v) return;
    await api('renameOpsi', t.dataset.ed, t.dataset.v, n.trim()); toast('Diubah (data aset lama tidak ikut berubah)');
  } else return;
  await loadOpsi();
}));
$('#masterGrid').addEventListener('keydown', e=>{ if(e.key==='Enter' && e.target.dataset.in){ e.preventDefault(); $(`[data-add="${e.target.dataset.in}"]`).click(); } });
$('#picSel').onchange = ()=>{ cfg.petugas = $('#picSel').value; saveCfg(); applyCfg(); };

/* ---------- Daftar aset di Stock Opname ---------- */
let opLimit = 100;
function renderOp(){
  const cnt = {ok:0, nf:0, rl:0, dm:0}; S.rows.forEach(r=>cnt[cat(r)]++);
  const pct = S.total ? S.sudah/S.total*100 : 0;
  $('#opBar').style.width = pct + '%'; $('#opPct').textContent = pct.toFixed(1).replace('.', ',') + '%';
  $('#opTxt').textContent = `${nf(S.sudah)} dari ${nf(S.total)} aset sudah diperiksa`;
  $('#opChips').innerHTML = Object.keys(CAT).map(k=>`<span class="badge s-${k}">${CAT[k][0]}: ${nf(cnt[k])}</span>`).join('');
  $('#opPer').value = cfg.periode;
  const q = $('#opQ').value.toLowerCase(), f = $('#opF').value;
  const list = S.rows.filter(r=>{ const c = cat(r); return (!f || (f === 'done' ? c !== 'nf' : c === f)) && (r.kode+r.nama+r.kategori+r.lokasi+r.lokasiAktual).toLowerCase().includes(q); });
  $('#tbOp').innerHTML = list.slice(0, opLimit).map(r=>`<tr><td><b>${esc(r.kode)}</b></td><td>${esc(r.nama)}</td><td>${esc(r.kategori||'-')}</td><td>${esc(r.kondisi||'-')}</td><td>${esc(r.lokasi||'-')}</td><td>${esc(r.lokasiAktual||'-')}</td><td>${badge(r)}</td><td><button class="btn sec sm" data-chk="${esc(r.kode)}">Periksa</button></td></tr>`).join('') || '<tr><td colspan="8" class="mut">Tidak ada aset</td></tr>';
  $('#opMore').hidden = list.length <= opLimit; $('#opMore').textContent = `Tampilkan lebih banyak (${nf(list.length - opLimit)} lagi)`;
}
$('#opQ').oninput = ()=>{ opLimit = 100; renderOp(); };
$('#opF').onchange = ()=>{ opLimit = 100; renderOp(); };
$('#opMore').onclick = ()=>{ opLimit += 200; renderOp(); };
$('#tbOp').onclick = e=>{ const b = e.target.closest('[data-chk]'); if(b) openForm(b.dataset.chk); };

applyCfg(); refresh(); loadOpsi();
