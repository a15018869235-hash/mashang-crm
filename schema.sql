begin;
create table public.crm_customers (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 name text not null check (length(btrim(name)) between 1 and 200),
 contact text not null default '',
 phone text not null default '',
 region text not null default '',
 industry text not null default '',
 stage text not null default 'lead' check (stage in ('lead','contacted','proposal','won','lost')),
 next_followup date,
 notes text not null default '',
 created_at timestamptz not null default now(),
 unique (id, owner_id)
);
create table public.crm_activities (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null default auth.uid(),
 customer_id uuid not null,
 note text not null check (length(btrim(note)) between 1 and 5000),
 created_at timestamptz not null default now(),
 foreign key (customer_id, owner_id) references public.crm_customers(id, owner_id) on delete cascade
);
create index on public.crm_customers (owner_id, created_at, id);
create index on public.crm_activities (owner_id, customer_id, created_at, id);
alter table public.crm_customers enable row level security;
alter table public.crm_activities enable row level security;
revoke all on public.crm_customers, public.crm_activities from public, anon, authenticated;
grant select on public.crm_customers, public.crm_activities to authenticated;
grant insert (name, contact, phone, region, industry, stage, next_followup, notes),
 update (name, contact, phone, region, industry, stage, next_followup, notes)
 on public.crm_customers to authenticated;
grant insert (customer_id, note) on public.crm_activities to authenticated;
create policy customer_read on public.crm_customers for select to authenticated using ((select auth.uid()) = owner_id);
create policy customer_add on public.crm_customers for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy customer_edit on public.crm_customers for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy activity_read on public.crm_activities for select to authenticated using ((select auth.uid()) = owner_id);
create policy activity_add on public.crm_activities for insert to authenticated with check ((select auth.uid()) = owner_id);
commit;
