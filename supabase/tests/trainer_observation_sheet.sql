begin;
do $verify$
declare
 owner_id uuid := gen_random_uuid();
 other_id uuid := gen_random_uuid();
 exercise_id uuid := gen_random_uuid();
 order_id text := gen_random_uuid()::text;
 second_order text := gen_random_uuid()::text;
 command jsonb;
 result jsonb;
 recipient_task jsonb := '{"recipient":"HLF 1","task":"Rückseite erkunden"}';
 edited jsonb := '{"recipient":"DLK","task":"Lage von oben erkunden"}';
 m text;
begin
 insert into auth.users(id,email,email_confirmed_at)
 select id,'test+'||id::text||'@example.invalid',clock_timestamp() from (values(owner_id),(other_id)) x(id);
 insert into traumasim_private.trainers(email)
 select 'test+'||id::text||'@example.invalid' from (values(owner_id),(other_id)) x(id);
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
 insert into public.traumasim_sessions(id,title,trainer_id) values(exercise_id,'Zugführung Test',owner_id);
 result := public.traumasim_observation(exercise_id);
 if result->'section_count'<>'1'::jsonb or result->'editable'<>'true'::jsonb or result->'orders'<>'{}'::jsonb
    or result#>'{vehicles,gwr2}' is distinct from 'null'::jsonb then raise exception 'defaults'; end if;
 if exists(select from traumasim_private.exercise_observation_sheets where session_id=exercise_id) then raise exception 'read caused a write'; end if;
 perform public.traumasim_observation(exercise_id,'{"path":["section_count"],"value":3,"expected":1}');
 perform public.traumasim_observation(exercise_id,'{"path":["sections","3","name"],"value":"Technische Rettung","expected":""}');
 perform public.traumasim_observation(exercise_id,'{"path":["include_gwr2"],"value":true,"expected":false}');
 perform public.traumasim_observation(exercise_id,'{"path":["vehicles","gwr2"],"value":3,"expected":null}');
 foreach m in array array['medical','rolling','sliding','fire','stabilization','traffic','technical','pneumatic','hydraulic'] loop
   perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['sections','3','measures',m],'value',true,'expected',false));
 end loop;
 result := public.traumasim_observation(exercise_id,'{"path":["sections","3","measures","technical"],"value":false,"expected":true}');
 if result#>'{sections,3,measures,pneumatic}' <> 'true'::jsonb then raise exception 'losing hidden rescue method'; end if;
 perform public.traumasim_observation(exercise_id,'{"path":["sections","3","measures","hydraulic"],"value":false,"expected":true}');
 begin
   perform public.traumasim_observation(exercise_id,'{"path":["sections","3","measures","hydraulic"],"value":true,"expected":false}');
   raise exception 'stale rescue method';
 exception when serialization_failure then null; end;
 perform public.traumasim_observation(exercise_id,'{"path":["section_count"],"value":1,"expected":3}');
 result := public.traumasim_observation(exercise_id,'{"path":["include_gwr2"],"value":false,"expected":true}');
 if result#>>'{sections,3,name}' <> 'Technische Rettung' or result#>>'{vehicles,gwr2}' <> '3' then raise exception 'losing hidden layout'; end if;
 begin
   perform public.traumasim_observation(exercise_id,'{"path":["sections","3","name"],"value":"Veralteter Name","expected":"Technische Rettung"}');
   raise exception 'hidden section edited';
 exception when serialization_failure then null; end;
 begin
   perform public.traumasim_observation(exercise_id,'{"path":["vehicles","elw"],"value":1,"expected":null}');
   raise exception 'ELW assigned';
 exception when invalid_parameter_value then null; end;
 begin
   perform public.traumasim_observation(exercise_id,'{"path":["section_count"],"value":4,"expected":1}');
   raise exception 'section count invalid';
 exception when invalid_parameter_value then null; end;
 begin
   perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['orders',order_id],'value','{"recipient":"HLF 1","task":""}'::jsonb,'expected',null));
   raise exception 'empty order';
 exception when invalid_parameter_value then null; end;
 command := jsonb_build_object('path',array['orders',order_id],'expected',null,'value',recipient_task);
 perform public.traumasim_observation(exercise_id,command);
 perform public.traumasim_observation(exercise_id,command);
 perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['orders',second_order],'expected',null,'value',edited));
 result:=public.traumasim_observation(exercise_id,jsonb_build_object('path',array['orders',order_id],'expected',recipient_task,'value',edited));
 if result->'order_ids'<>jsonb_build_array(order_id,second_order) then raise exception 'order sequencing'; end if;
 begin
   perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['orders',order_id],'expected',recipient_task,'value',null));
   raise exception 'lost update';
 exception when serialization_failure then null; end;
 result := public.traumasim_observation(exercise_id,jsonb_build_object('path',array['orders',order_id],'expected',edited,'value',null));
 if result->'order_ids'<>jsonb_build_array(second_order) or (result->'orders') ? order_id then raise exception 'order removal'; end if;
 perform public.traumasim_trainer('reset_all',exercise_id,null,null);
 perform public.traumasim_trainer('close',exercise_id,null,null);
 result := public.traumasim_observation(exercise_id);
 if result->'editable' <> 'false'::jsonb or result#>array['orders',second_order] is distinct from edited then raise exception 'archival read'; end if;
 begin
   perform public.traumasim_observation(exercise_id,'{"path":["section_count"],"value":2,"expected":1}');
   raise exception 'archive edited';
 exception when object_not_in_prerequisite_state then null; end;
 if public.traumasim_trainer('archive_report',exercise_id,null,null) ? 'orders' then raise exception 'sheet in shareable report'; end if;
 -- A second legitimate instructor cannot read/write another owner's sheet.
 perform set_config('request.jwt.claim.sub',other_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',other_id,'role','authenticated')::text,true);
 begin
   perform public.traumasim_observation(exercise_id);
   raise exception 'other owner';
 exception when insufficient_privilege then null; end;
 if has_function_privilege('anon','public.traumasim_observation(uuid,jsonb)','execute')
    or has_table_privilege('authenticated','traumasim_private.exercise_observation_sheets','select')
    or has_table_privilege('anon','traumasim_private.exercise_observation_sheets','select')
    or not has_function_privilege('authenticated','public.traumasim_observation(uuid,jsonb)','execute') then raise exception 'ACL'; end if;
 delete from public.traumasim_sessions where id=exercise_id;
 if exists(select from traumasim_private.exercise_observation_sheets where session_id=exercise_id) then raise exception 'orphaned sheet'; end if;
end;
$verify$;
rollback;
