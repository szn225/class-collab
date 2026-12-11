-- Retire the independent grades schema and its stored records.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

drop function if exists public.hui_grades(uuid, text, text, text, bigint, text, text, jsonb) restrict;
drop table if exists public.hui_grade_operations restrict;
drop table if exists public.hui_grade_plans restrict;
drop table if exists public.hui_grade_exams restrict;
drop table if exists public.hui_grade_workspaces restrict;
drop table if exists public.hui_grade_students restrict;

notify pgrst, 'reload schema';
commit;
