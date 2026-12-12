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
 if result->'editable' <> 'false'::jsonb or result->'orders'<>'{}'::jsonb
    or public.traumasim_run_report(exercise_id,1)#>array['sheet','orders',second_order] is distinct from edited then raise exception 'archival read'; end if;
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

begin;
do $verify_counts$
declare
 owner_id uuid := gen_random_uuid();
 exercise_id uuid := gen_random_uuid();
 archive_id uuid := gen_random_uuid();
 legacy jsonb;
 stored jsonb;
 report jsonb;
 patch jsonb;
 bad jsonb;
begin
 insert into auth.users(id,email,email_confirmed_at)
 values(owner_id,'test+'||owner_id::text||'@example.invalid',clock_timestamp());
 insert into traumasim_private.trainers(email) values('test+'||owner_id::text||'@example.invalid');
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
 insert into public.traumasim_sessions(id,title,trainer_id,inactive_at)
 values(exercise_id,'Zähler Test',owner_id,null),(archive_id,'Zähler Altarchiv',owner_id,clock_timestamp());

 report := public.traumasim_observation(exercise_id);
 if report#>'{sections,1,medical_count}' is distinct from '0'::jsonb
    or report#>'{sections,3,medical_count}' is distinct from '0'::jsonb then raise exception 'counter defaults'; end if;
 legacy := traumasim_private.empty_observation_sheet() #- '{sections,1,medical_count}' #- '{sections,2,medical_count}' #- '{sections,3,medical_count}';
 legacy := jsonb_set(jsonb_set(legacy,'{sections,1,measures,medical}','true'),'{sections,3,measures,medical}','true');
 insert into traumasim_private.exercise_observation_sheets(session_id,sheet) values(exercise_id,legacy),(archive_id,legacy);
 report := public.traumasim_observation(archive_id);
 if report->'editable'<>'false'::jsonb or report#>'{sections,1,medical_count}' is distinct from '1'::jsonb
    or report#>'{sections,2,medical_count}' is distinct from '0'::jsonb or report#>'{sections,3,medical_count}' is distinct from '1'::jsonb then
   raise exception 'legacy archived counts';
 end if;
 select s.sheet into strict stored from traumasim_private.exercise_observation_sheets s where session_id=archive_id;
 if stored is distinct from legacy then raise exception 'archival read changed storage'; end if;
 begin
   perform public.traumasim_observation(archive_id,'{"path":["sections","1","medical_count"],"value":2,"expected":1}');
   raise exception 'archive count edited';
 exception when object_not_in_prerequisite_state then null; end;
 begin
   perform public.traumasim_observation(exercise_id,'{"path":["sections","3","medical_count"],"value":2,"expected":1}');
   raise exception 'hidden count edited';
 exception when serialization_failure then null; end;

 patch := '{"path":["sections","1","medical_count"],"value":2,"expected":1}';
 report := public.traumasim_observation(exercise_id,patch);
 if report#>'{sections,1,medical_count}' is distinct from '2'::jsonb or report#>'{sections,1,measures,medical}' is distinct from 'true'::jsonb then
   raise exception 'legacy to counter transition';
 end if;
 begin
   perform public.traumasim_observation(exercise_id,patch);
   raise exception 'a second observer incremented 1 to 2 without a conflict';
 exception when serialization_failure then null; end;
 report := public.traumasim_observation(exercise_id,'{"path":["sections","1","measures","medical"],"value":true,"expected":false}');
 if report#>'{sections,1,medical_count}' <> '2'::jsonb then raise exception 'legacy true destroyed higher count'; end if;
 report := public.traumasim_observation(exercise_id,'{"path":["sections","1","measures","medical"],"value":false,"expected":true}');
 if report#>'{sections,1,medical_count}' <> '0'::jsonb then raise exception 'legacy false did not clear count'; end if;
 report := public.traumasim_observation(exercise_id,'{"path":["sections","1","measures","medical"],"value":true,"expected":false}');
 if report#>'{sections,1,medical_count}' <> '1'::jsonb then raise exception 'legacy true did not initialize count'; end if;
 perform public.traumasim_observation(exercise_id,'{"path":["section_count"],"value":3,"expected":1}');
 report := public.traumasim_observation(exercise_id,'{"path":["sections","2","medical_count"],"value":9007199254740991,"expected":0}');
 if report#>'{sections,2,medical_count}' is distinct from '9007199254740991'::jsonb
    or report#>'{sections,1,medical_count}' is distinct from '1'::jsonb
    or report#>'{sections,3,medical_count}' is distinct from '1'::jsonb then raise exception 'independent counters'; end if;
 report := public.traumasim_observation(exercise_id,'{"path":["sections","2","medical_count"],"value":0,"expected":9007199254740991}');
 if report#>'{sections,2,measures,medical}' is distinct from 'false'::jsonb then raise exception 'zero did not clear old flag'; end if;
 for bad in select value from jsonb_array_elements('[-1,1.2,9007199254740992,"2",true,null,{}]'::jsonb) loop
   begin
     perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['sections','2','medical_count'],'value',bad,'expected',0));
     raise exception 'invalid value %',bad;
   exception when invalid_parameter_value then null; end;
   begin
     perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['sections','2','medical_count'],'value',0,'expected',bad));
     raise exception 'invalid expected %',bad;
   exception when invalid_parameter_value then null; end;
 end loop;
 perform public.traumasim_trainer('close',exercise_id,null,null);
 report := public.traumasim_observation(exercise_id);
 if report->'editable' is distinct from 'false'::jsonb or report#>'{sections,1,medical_count}' is distinct from '1'::jsonb then raise exception 'new archive count'; end if;
end;
$verify_counts$;
rollback;

begin;
do $verify_technical_counts$
declare
 owner_id uuid := gen_random_uuid();
 exercise_id uuid := gen_random_uuid();
 archive_id uuid := gen_random_uuid();
 slot text;
 measure text;
 legacy jsonb;
 stored jsonb;
 report jsonb;
 patch jsonb;
 bad jsonb;
begin
 insert into auth.users(id,email,email_confirmed_at)
 values(owner_id,'test+'||owner_id::text||'@example.invalid',clock_timestamp());
 insert into traumasim_private.trainers(email) values('test+'||owner_id::text||'@example.invalid');
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
 insert into public.traumasim_sessions(id,title,trainer_id,inactive_at)
 values(exercise_id,'Technische Rettung Test',owner_id,null),(archive_id,'Technische Rettung Altarchiv',owner_id,clock_timestamp());
 report := public.traumasim_observation(exercise_id);
 foreach slot in array array['1','2','3'] loop
   if report#>array['sections',slot,'technical_count'] is distinct from '0'::jsonb
      or report#>array['sections',slot,'measures','binding'] is distinct from 'false'::jsonb
      or report#>array['sections',slot,'measures','support'] is distinct from 'false'::jsonb then raise exception 'new sheet defaults'; end if;
 end loop;

 -- Sample of the preceding revision: current numeric medical care plus legacy technical checkbox.
 legacy := traumasim_private.empty_observation_sheet();
 foreach slot in array array['1','2','3'] loop
   legacy := legacy #- array['sections',slot,'technical_count'] #- array['sections',slot,'measures','binding'] #- array['sections',slot,'measures','support'];
 end loop;
 legacy := jsonb_set(jsonb_set(legacy,'{sections,1,medical_count}','4'),'{sections,1,measures,medical}','true');
 legacy := jsonb_set(jsonb_set(legacy,'{sections,1,measures,technical}','true'),'{sections,1,measures,pneumatic}','true');
 insert into traumasim_private.exercise_observation_sheets(session_id,sheet) values(exercise_id,legacy),(archive_id,legacy);
 report := public.traumasim_observation(archive_id);
 if report->'editable' is distinct from 'false'::jsonb or report#>'{sections,1,technical_count}' is distinct from '1'::jsonb
    or report#>'{sections,1,medical_count}' is distinct from '4'::jsonb or report#>'{sections,1,measures,pneumatic}' is distinct from 'true'::jsonb
    or report#>'{sections,2,technical_count}' is distinct from '0'::jsonb or report#>'{sections,2,measures,support}' is distinct from 'false'::jsonb
    or report#>'{sections,3,measures,binding}' is distinct from 'false'::jsonb then raise exception 'legacy archived counts or marks'; end if;
 select s.sheet into strict stored from traumasim_private.exercise_observation_sheets s where session_id=archive_id;
 if stored is distinct from legacy then raise exception 'archival read changed original'; end if;
 begin
   perform public.traumasim_observation(archive_id,'{"path":["sections","1","technical_count"],"value":2,"expected":1}');
   raise exception 'technical archive write';
 exception when object_not_in_prerequisite_state then null; end;

 patch := '{"path":["sections","1","technical_count"],"value":2,"expected":1}';
 report := public.traumasim_observation(exercise_id,patch);
 if report#>'{sections,1,technical_count}' is distinct from '2'::jsonb or report#>'{sections,1,medical_count}' is distinct from '4'::jsonb then raise exception 'count independence'; end if;
 begin
   perform public.traumasim_observation(exercise_id,patch);
   raise exception 'technical stale same-target increment';
 exception when serialization_failure then null; end;
 report := public.traumasim_observation(exercise_id,'{"path":["sections","1","measures","technical"],"value":true,"expected":false}');
 if report#>'{sections,1,technical_count}' <> '2'::jsonb then raise exception 'legacy technical true reduced count'; end if;
 report := public.traumasim_observation(exercise_id,'{"path":["sections","1","measures","technical"],"value":false,"expected":true}');
 if report#>'{sections,1,technical_count}' <> '0'::jsonb or report#>'{sections,1,measures,pneumatic}' <> 'true'::jsonb then raise exception 'legacy clear or preserved method'; end if;
 begin
   perform public.traumasim_observation(exercise_id,'{"path":["sections","1","measures","hydraulic"],"value":true,"expected":false}');
   raise exception 'zero count enabled hydraulic method';
 exception when serialization_failure then null; end;
 foreach measure in array array['binding','support'] loop
   report := public.traumasim_observation(exercise_id,jsonb_build_object('path',array['sections','1','measures',measure],'value',true,'expected',false));
   if report#>array['sections','1','measures',measure] is distinct from 'true'::jsonb
      or report#>array['sections','2','measures',measure] is distinct from 'false'::jsonb or report#>'{sections,1,technical_count}' <> '0'::jsonb then
     raise exception 'independent checkbox: %',measure;
   end if;
   begin
     perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['sections','1','measures',measure],'value',1,'expected',true));
     raise exception 'nonboolean: %',measure;
   exception when invalid_parameter_value then null; end;
 end loop;
 report := public.traumasim_observation(exercise_id,'{"path":["sections","1","measures","technical"],"value":true,"expected":false}');
 if report#>'{sections,1,technical_count}' <> '1'::jsonb then raise exception 'legacy true after clear'; end if;
 perform public.traumasim_observation(exercise_id,'{"path":["sections","1","technical_count"],"value":9007199254740991,"expected":1}');
 perform public.traumasim_observation(exercise_id,'{"path":["sections","1","measures","hydraulic"],"value":true,"expected":false}');
 for bad in select value from jsonb_array_elements('[-1,0.2,"2",true,null,9007199254740992]') loop
   begin
     perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['sections','1','technical_count'],'value',bad,'expected',9007199254740991));
     raise exception 'invalid technical count: %',bad;
   exception when invalid_parameter_value then null; end;
 end loop;
 perform public.traumasim_observation(exercise_id,'{"path":["sections","1","technical_count"],"value":0,"expected":9007199254740991}');
 perform public.traumasim_trainer('close',exercise_id,null,null);
 report := public.traumasim_observation(exercise_id);
 if report->'editable' is distinct from 'false'::jsonb or report#>'{sections,1,technical_count}' is distinct from '0'::jsonb
    or report#>'{sections,1,measures,technical}' is distinct from 'false'::jsonb or report#>'{sections,1,measures,hydraulic}' is distinct from 'true'::jsonb
    or report#>'{sections,1,medical_count}' is distinct from '4'::jsonb or report#>'{sections,1,measures,binding}' is distinct from 'true'::jsonb
    or report#>'{sections,1,measures,support}' is distinct from 'true'::jsonb then raise exception 'archive preservation'; end if;
end;
$verify_technical_counts$;
rollback;

begin;
do $verify_recon$
declare
 trainer_id uuid := gen_random_uuid();
 exercise_id uuid := gen_random_uuid();
 mixed_id text := gen_random_uuid()::text;
 repeated_id text := gen_random_uuid()::text;
 another_id text := gen_random_uuid()::text;
 keep_id text := gen_random_uuid()::text;
 vehicle2_id text := gen_random_uuid()::text;
 changed_text text;
 mixed_text text := E'Fenster prüfen\r\n \tUmfeld erkunden \t\nPKW 014 erkunden\rNähe von PKW 01 erkunden, danach melden\r\nPKW 01 erkunden\n\nPKW 01 erkunden: Auftrag erläutern';
 original_order jsonb;
 response jsonb;
 prior jsonb;
 ids jsonb;
 patch jsonb;
 bad jsonb;
 unit text;
 new_id text;
begin
 insert into auth.users(id,email,email_confirmed_at)
 values(trainer_id,'test+'||trainer_id::text||'@example.invalid',clock_timestamp());
 insert into traumasim_private.trainers(email) values('test+'||trainer_id::text||'@example.invalid');
 perform set_config('request.jwt.claim.sub',trainer_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',trainer_id,'role','authenticated')::text,true);
 insert into public.traumasim_sessions(id,title,trainer_id) values(exercise_id,'Erkundungszuordnung Test',trainer_id);

 original_order := jsonb_build_object('recipient','HLF 1','task',mixed_text);
 perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['orders',mixed_id],'expected',null,'value',original_order));
 perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['orders',repeated_id],'expected',null,'value',jsonb_build_object('recipient','HLF 1','task',E'Umfeld erkunden\r\nUmfeld erkunden')));
 perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['orders',another_id],'expected',null,'value',jsonb_build_object('recipient','HLF 1','task',E'PKW 01 erkunden\nPKW 01 erkunden')));
 perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['orders',vehicle2_id],'expected',null,'value',jsonb_build_object('recipient','HLF 2','task','Umfeld erkunden')));

 -- Free text may be edited on another device without invalidating the set.
 prior := public.traumasim_observation(exercise_id);
 perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['orders',keep_id],'expected',null,'value',jsonb_build_object('recipient','HLF 1','task','Anfahrt prüfen.')));
 changed_text := mixed_text||E'\r\nRückmeldung an Zugführer.';
 perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['orders',mixed_id],'expected',original_order,'value',jsonb_build_object('recipient','HLF 1','task',changed_text)));
 patch := '{"path":["recon_targets","HLF 1"],"expected":["PKW 01","Umfeld","PKW 014","PKW 01"],"value":["Beispiel-Pkw","PKW 014","PKW 01","Beispiel-Pkw"]}';
 response := public.traumasim_observation(exercise_id,patch);
 if response ? 'recon_targets' or response#>>array['orders',mixed_id,'task'] is distinct from
     E'Fenster prüfen\nPKW 014 erkunden\rNähe von PKW 01 erkunden, danach melden\r\nPKW 01 erkunden\n\nPKW 01 erkunden: Auftrag erläutern\r\nRückmeldung an Zugführer.'
    or (response->'orders') ? repeated_id
    or response#>>array['orders',another_id,'task'] is distinct from E'PKW 01 erkunden\nPKW 01 erkunden'
    or response#>>array['orders',vehicle2_id,'task'] is distinct from 'Umfeld erkunden'
    or response#>>array['orders',keep_id,'task'] is distinct from 'Anfahrt prüfen.' then raise exception 'mixed/free order preservation'; end if;
 new_id := response #>> '{order_ids,-1}';
 if (response->'order_ids') is distinct from jsonb_build_array(mixed_id,another_id,vehicle2_id,keep_id,new_id)
    or response#>>array['orders',new_id,'task'] is distinct from 'Beispiel-Pkw erkunden'
    or response#>>array['orders',new_id,'recipient'] is distinct from 'HLF 1' then raise exception 'normal order ID and chronology'; end if;

 -- Stale expected sets, even if the requested result already matches, are conflicts.
 begin
   perform public.traumasim_observation(exercise_id,patch);
   raise exception 'stale same-result set accepted';
 exception when serialization_failure then null; end;
 prior := response;
 response := public.traumasim_observation(exercise_id,'{"path":["recon_targets","HLF 1"],"expected":["PKW 014","PKW 01","Beispiel-Pkw"],"value":["PKW 01","Beispiel-Pkw","PKW 014","PKW 014"]}');
 if response is distinct from prior then raise exception 'set-order independence'; end if;
 -- Removing duplicate target lines also removes the old wholly empty order.
 response := public.traumasim_observation(exercise_id,'{"path":["recon_targets","HLF 1"],"expected":["PKW 014","PKW 01","Beispiel-Pkw"],"value":[]}');
 if response#>>array['orders',mixed_id,'task'] is distinct from
    E'Fenster prüfen\rNähe von PKW 01 erkunden, danach melden\n\nPKW 01 erkunden: Auftrag erläutern\r\nRückmeldung an Zugführer.'
    or response->'order_ids' is distinct from jsonb_build_array(mixed_id,vehicle2_id,keep_id) then raise exception 'clear all exact lines'; end if;

 foreach unit in array array['Melder','HLF 1','Drehleiter'] loop
   perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['recon_targets',unit],'expected','[]'::jsonb,
     'value','["Umfeld","PKW 100","PKW 12345678901234567890123"]'::jsonb));
 end loop;
 response := public.traumasim_observation(exercise_id);
 if (select count(*) from jsonb_each(response->'orders') o where o.value->>'task'='Umfeld erkunden') <> 4 then raise exception 'multi-recipient assignment'; end if;
 begin
   perform public.traumasim_observation(exercise_id,'{"path":["recon_targets","GWR-2"],"expected":[],"value":["Umfeld"]}');
   raise exception 'disabled GWR-2';
 exception when serialization_failure then null; end;
 perform public.traumasim_observation(exercise_id,'{"path":["include_gwr2"],"expected":false,"value":true}');
 response := public.traumasim_observation(exercise_id,'{"path":["recon_targets","GWR-2"],"expected":[],"value":["Umfeld"]}');
 new_id := response #>> '{order_ids,-1}';
 perform public.traumasim_observation(exercise_id,'{"path":["include_gwr2"],"expected":true,"value":false}');
 begin
   perform public.traumasim_observation(exercise_id,'{"path":["recon_targets","GWR-2"],"expected":["Umfeld"],"value":[]}');
   raise exception 'disabled GWR-2 clear';
 exception when serialization_failure then null; end;
 response := public.traumasim_observation(exercise_id,'{"path":["include_gwr2"],"expected":false,"value":true}');
 if response#>>array['orders',new_id,'task'] is distinct from 'Umfeld erkunden' then raise exception 'GWR-2 assignment lost'; end if;

 begin
   perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['recon_targets','HLF 2'],
     'expected','["Umfeld"]'::jsonb,'value',jsonb_build_array('Umfeld','PKW '||repeat('1',588))));
   raise exception 'order over 600 characters';
 exception when invalid_parameter_value then null; end;
 response := public.traumasim_observation(exercise_id,jsonb_build_object('path',array['recon_targets','HLF 2'],
   'expected','["Umfeld"]'::jsonb,'value',jsonb_build_array('Umfeld','PKW '||repeat('1',587))));
 if length(response #>> array['orders',response #>> '{order_ids,-1}','task']) <> 600 then raise exception '600-character boundary'; end if;
 perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['recon_targets','HLF 2'],
   'expected',jsonb_build_array('Umfeld','PKW '||repeat('1',587)),'value','["Umfeld"]'::jsonb));
 for bad in select value from jsonb_array_elements('[null,{},["PKW 0"],["PKW 00"],["PKW 2"],["Umfeld erkunden"],[" Umfeld"],["Umfeld "],[1],[null]]') loop
   begin
     perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['recon_targets','HLF 2'],'expected','["Umfeld"]'::jsonb,'value',bad));
     raise exception 'invalid desired targets %',bad;
   exception when invalid_parameter_value then null; end;
   begin
     perform public.traumasim_observation(exercise_id,jsonb_build_object('path',array['recon_targets','HLF 2'],'expected',bad,'value','[]'::jsonb));
     raise exception 'invalid expected targets %',bad;
   exception when invalid_parameter_value then null; end;
 end loop;
 begin
   perform public.traumasim_observation(exercise_id,'{"path":["recon_targets","ELW"],"expected":[],"value":["Umfeld"]}');
   raise exception 'ELW recon assignment';
 exception when invalid_parameter_value then null; end;
 prior := public.traumasim_observation(exercise_id);
 perform public.traumasim_trainer('close',exercise_id,null,null);
 response := public.traumasim_observation(exercise_id);
 if response->'editable'<>'false'::jsonb or response->'orders' is distinct from prior->'orders' or response->'order_ids' is distinct from prior->'order_ids' then raise exception 'recon archive'; end if;
 begin
   perform public.traumasim_observation(exercise_id,'{"path":["recon_targets","HLF 2"],"expected":["Umfeld"],"value":[]}');
   raise exception 'recon archive write';
 exception when object_not_in_prerequisite_state then null; end;
 if has_function_privilege('authenticated','traumasim_private.patch_recon_targets(jsonb,text,jsonb,jsonb)','execute')
    or has_function_privilege('anon','traumasim_private.patch_recon_targets(jsonb,text,jsonb,jsonb)','execute') then raise exception 'recon helper ACL'; end if;
end;
$verify_recon$;
rollback;
