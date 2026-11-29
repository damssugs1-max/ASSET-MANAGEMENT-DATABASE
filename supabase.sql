-- Jalankan di Supabase: SQL Editor -> New query -> tempel -> Run

create table if not exists public.assets (
  kode        text primary key,
  nama        text not null,
  kategori    text default '',
  lokasi      text default '',
  kondisi     text default 'Baik',
  created_at  timestamptz default now(),
  last_opname timestamptz
);

create table if not exists public.opname (
  id            bigserial primary key,
  waktu         timestamptz default now(),
  periode       text not null,
  kode          text not null references public.assets(kode) on delete cascade,
  nama          text,
  lokasi_sistem text,
  lokasi_aktual text,
  kondisi       text,
  catatan       text,
  petugas       text,
  status        text
);

create index if not exists opname_periode_kode on public.opname (periode, kode);

-- Keamanan: tabel dikunci untuk publik. Hanya server Vercel (secret key) yang bisa akses.
alter table public.assets enable row level security;
alter table public.opname enable row level security;
