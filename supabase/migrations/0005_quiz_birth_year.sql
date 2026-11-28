-- An optional year for aggregate research. Existing submissions have no year.
alter table public.anonymous_quiz_submissions
  add column birth_year integer
  constraint anonymous_quiz_birth_year_valid
  check (birth_year between 1900 and extract(year from now() at time zone 'UTC'));

comment on column public.anonymous_quiz_submissions.birth_year is
  'Optional year shared with research consent. This column stores a year only.';

-- Validate the required JSON keys with PostgreSQL's built-in key operators.
create or replace function public.is_valid_anonymous_quiz_answers(p_answers jsonb, p_phase text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  answer record;
  expected_keys constant text[] := array[
    'q1', 'q2', 'q3', 'q4', 'q5', 'q6',
    'q7', 'q8', 'q9', 'q10', 'q11', 'q12'
  ];
begin
  if coalesce(jsonb_typeof(p_answers), '') <> 'object' then
    return false;
  end if;

  if p_phase = 'pre' then
    return p_answers = '{}'::jsonb;
  end if;

  if p_phase <> 'post'
     or not (p_answers ?& expected_keys)
     or (p_answers - expected_keys) <> '{}'::jsonb then
    return false;
  end if;

  for answer in select key, value from jsonb_each(p_answers) loop
    if jsonb_typeof(answer.value) <> 'string'
       or answer.value #>> '{}' not in ('a', 'b', 'c', 'd', 'idk') then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

create or replace function public.is_valid_anonymous_quiz_likert(p_likert jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  rating record;
  expected_keys constant text[] := array['l1', 'l2', 'l3', 'l4'];
begin
  if coalesce(jsonb_typeof(p_likert), '') <> 'object'
     or not (p_likert ?& expected_keys)
     or (p_likert - expected_keys) <> '{}'::jsonb then
    return false;
  end if;

  for rating in select key, value from jsonb_each(p_likert) loop
    if rating.value <> 'null'::jsonb
       and (
         jsonb_typeof(rating.value) <> 'number'
         or rating.value #>> '{}' not in ('1', '2', '3', '4', '5')
       ) then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

-- The trailing default also accepts clients that omit the year.
drop function public.submit_anonymous_quiz(uuid, text, text, text, text, jsonb, jsonb, text, boolean);

create function public.submit_anonymous_quiz(
  p_submission_id uuid,
  p_quiz_version text,
  p_phase text,
  p_quiz_type text,
  p_language text,
  p_answers jsonb,
  p_likert jsonb,
  p_country_code text,
  p_country_consent boolean,
  p_birth_year integer default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_submission_id is null
     or coalesce(p_quiz_version, '') !~ '^[A-Za-z0-9._-]{1,32}$'
     or p_phase is null
     or p_phase not in ('pre', 'post')
     or p_quiz_type is null
     or p_quiz_type not in ('basic', 'advanced')
     or p_language is null
     or p_language not in ('en', 'es')
     or not public.is_valid_anonymous_quiz_answers(p_answers, p_phase)
     or not public.is_valid_anonymous_quiz_likert(p_likert)
     or p_country_code is null
     or p_country_code !~ '^[A-Z]{2}$'
     or p_country_consent is distinct from true
     or (p_birth_year is not null and p_birth_year not between 1900 and extract(year from now() at time zone 'UTC')) then
    raise exception 'Invalid anonymous quiz submission';
  end if;

  insert into public.anonymous_quiz_submissions (
    submission_id,
    quiz_version,
    phase,
    quiz_type,
    language,
    answers,
    likert,
    country_code,
    country_consent,
    birth_year
  )
  values (
    p_submission_id,
    p_quiz_version,
    p_phase,
    p_quiz_type,
    p_language,
    p_answers,
    p_likert,
    p_country_code,
    p_country_consent,
    p_birth_year
  )
  on conflict (submission_id) do nothing;
end;
$$;

revoke all on function public.submit_anonymous_quiz(uuid, text, text, text, text, jsonb, jsonb, text, boolean, integer)
  from public, anon, authenticated;
grant execute on function public.submit_anonymous_quiz(uuid, text, text, text, text, jsonb, jsonb, text, boolean, integer)
  to anon, authenticated;
