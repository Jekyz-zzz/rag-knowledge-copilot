-- RAG Knowledge Copilot schema
-- Run this once in the Supabase SQL editor.

create extension if not exists vector;

create table if not exists documents (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  source_type text not null default 'text',
  created_at timestamptz not null default now()
);

create table if not exists chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references documents(id) on delete cascade,
  content text not null,
  chunk_index int not null,
  embedding vector(768) not null,
  created_at timestamptz not null default now()
);

create index if not exists chunks_embedding_idx
  on chunks using ivfflat (embedding vector_cosine_ops)
  with (lists = 100);

create table if not exists queries (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  answer text not null,
  contexts jsonb not null default '[]'::jsonb,
  latency_ms int not null,
  feedback int null,
  created_at timestamptz not null default now()
);

-- Cosine similarity search. similarity = 1 - cosine distance.
-- ivfflat.probes = lists (100) makes the index scan exhaustive: with a small
-- corpus (or an index built on an empty table) the default probes = 1 would
-- miss most rows and return nothing.
create or replace function match_chunks(
  query_embedding vector(768),
  match_threshold float,
  match_count int
)
returns table (id uuid, document_id uuid, content text, similarity float)
language sql stable
set ivfflat.probes = 100
as $$
  select
    c.id,
    c.document_id,
    c.content,
    1 - (c.embedding <=> query_embedding) as similarity
  from chunks c
  where 1 - (c.embedding <=> query_embedding) > match_threshold
  order by c.embedding <=> query_embedding
  limit match_count;
$$;
