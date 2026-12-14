-- Extend only the allowed observation keys. Keep the existing signature, grants,
-- team checks, conflict detection, undo and per-run event history.
create or replace function traumasim_private.observation(p_session uuid, p_change jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 owner_id uuid := traumasim_private.require_trainer();
 editable boolean;
 sheet jsonb;
 field_path text[];
 target jsonb;
 previous jsonb;
 slot text;
 section_data jsonb;
 counter_measure text;
 invalid text := 'Ungültige Änderung am Beobachtungsbogen.';
 recipient text;
 task text;
 session_row public.traumasim_sessions%rowtype;
 old_sheet jsonb;
 undo_state jsonb;
 change_entry jsonb;
 event_time jsonb;
 saved_at timestamptz;
 observed_at timestamptz;
 run_start timestamptz;
begin
 select s.* into session_row from public.traumasim_sessions s
 where s.id=p_session and (s.trainer_id=owner_id or traumasim_private.team_duty(s.id,owner_id)='observer') for update;
 if not found then raise exception using errcode='42501',message='Beobachtungsbogen nicht verfügbar.'; end if;
 if traumasim_private.reset_due_exercise(p_session,clock_timestamp()) then
   select * into session_row from public.traumasim_sessions where id=p_session;
 end if;
 editable := session_row.inactive_at is null and session_row.expires_at>clock_timestamp();
 if session_row.trainer_id is distinct from owner_id and
    (not editable or traumasim_private.team_duty(p_session,owner_id) is distinct from 'observer') then
   raise exception using errcode='42501',message='Beobachtungsbogen nicht verfügbar.';
 end if;
 select o.sheet,o.undo into sheet,undo_state from traumasim_private.exercise_observation_sheets o where o.session_id=p_session;
 if not found then
   sheet := traumasim_private.empty_observation_sheet();
 else
   -- Upgrade legacy booleans in the response even for immutable archives.
   -- Persist the normalized shape only when an actual edit is saved.
   foreach slot in array array['1','2','3'] loop
     section_data := sheet #> array['sections',slot];
     if not (section_data ?& array['medical_count','technical_count'])
        or not ((section_data->'measures') ?& array['binding','support']) then
       section_data := jsonb_build_object(
         'medical_count',case when section_data #> '{measures,medical}'='true'::jsonb then 1 else 0 end,
         'technical_count',case when section_data #> '{measures,technical}'='true'::jsonb then 1 else 0 end
       ) || section_data;
       section_data := jsonb_set(section_data,'{measures}',
         '{"binding":false,"support":false}'::jsonb || (section_data->'measures'));
       sheet := jsonb_set(sheet,array['sections',slot],section_data);
     end if;
   end loop;
 end if;

 if p_change is not null then
   if not editable then
     raise exception using errcode='55000', message='Die Übung ist abgeschlossen. Der Beobachtungsbogen ist schreibgeschützt.';
   end if;
   if coalesce(p_change->>'run_no','1') <> session_row.run_no::text then
     raise exception using errcode='40001',message='Durchlauf gewechselt. Bitte neu laden.';
   end if;
   -- Keep 'at' server-owned for legacy reports. Device time is presentation
   -- metadata only and never determines run membership, ordering of writes or undo.
   saved_at := clock_timestamp();
   event_time := jsonb_build_object('at',saved_at);
   if jsonb_typeof(p_change)='object' then
     if p_change ? 'queued' then
       if jsonb_typeof(p_change->'queued') <> 'boolean' or not (p_change ? 'observed_at') then
         raise exception using errcode='22023', message=invalid;
       end if;
       event_time := event_time || jsonb_build_object('queued',p_change->'queued');
     end if;
     if p_change ? 'observed_at' then
       if jsonb_typeof(p_change->'observed_at') <> 'string' or
          (p_change->>'observed_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?Z$' then
         raise exception using errcode='22023', message=invalid;
       end if;
       begin
         observed_at := (p_change->>'observed_at')::timestamptz;
       exception when datetime_field_overflow or invalid_datetime_format then
         raise exception using errcode='22023', message=invalid;
       end;
       select ended_at into run_start from traumasim_private.exercise_runs
         where session_id=p_session and run_no=session_row.run_no-1;
       if observed_at < coalesce(run_start,session_row.created_at)
          or observed_at > saved_at + interval '5 seconds' then
         event_time := event_time || jsonb_build_object('clock_fallback',true);
       else
         event_time := event_time || jsonb_build_object('observed_at',least(observed_at,saved_at));
       end if;
     end if;
     p_change := p_change-'run_no'-'observed_at'-'queued';
   end if;
   old_sheet := sheet;
   if p_change ? 'undo' then
     if undo_state is null or p_change is distinct from jsonb_build_object('undo',undo_state->'id') then
       raise exception using errcode='40001',message='Die letzte Änderung hat sich inzwischen geändert.';
     end if;
     sheet := undo_state->'sheet';
     change_entry := event_time || jsonb_build_object('path',undo_state->'path',
       'previous',undo_state->'value','value',undo_state->'previous','undone',true);
     insert into traumasim_private.exercise_events(session_id,run_no,entry) values(p_session,session_row.run_no,change_entry);
     update traumasim_private.exercise_observation_sheets o set sheet=undo_state->'sheet',undo=null where o.session_id=p_session;
     undo_state := null;
   else
   if jsonb_typeof(p_change) <> 'object' or not (p_change ?& array['path','expected','value'])
      or p_change - 'path' - 'expected' - 'value' <> '{}'::jsonb
      or jsonb_typeof(p_change->'path') is distinct from 'array' then
     raise exception using errcode='22023', message=invalid;
   end if;
   if jsonb_array_length(p_change->'path') not between 1 and 4 or exists (
     select 1 from jsonb_array_elements(p_change->'path') e where jsonb_typeof(e) <> 'string'
   ) then raise exception using errcode='22023', message=invalid; end if;
   select array_agg(v order by n) into field_path
   from jsonb_array_elements_text(p_change->'path') with ordinality as fields(v,n);
   target := p_change->'value';
   if cardinality(field_path)=3 and field_path[1]='sections' and field_path[2] in ('1','2','3') then
     counter_measure := case field_path[3] when 'medical_count' then 'medical' when 'technical_count' then 'technical' end;
   end if;

   -- The whitelist keeps addressing and validation on the server. Hidden section
   -- slots and the optional vehicle retain their entries when the layout changes.
   case
   when field_path[1]='recon_targets' and cardinality(field_path)=2 then
     target := traumasim_private.patch_recon_targets(sheet,field_path[2],p_change->'expected',target);
   when field_path[1]='leadership' and cardinality(field_path)=2 then
     if field_path[2] ~ '^(leader|location|patients|hazard_(rolling|sliding|fire|stabilization|traffic|other))_[123]$' and right(field_path[2],1) > (sheet->>'section_count') then
       raise exception using errcode='40001',message='Einsatzabschnitt ausgeblendet.';
     end if;
     if not (case
       when field_path[2] ~ '^(recon|danger|decision|orders|organization|communication|requests|control|conduct|arrival_report|initial_report|qualified_report|followup_report|final_report)$'
         then target='null'::jsonb or target in ('"observed"','"partial"','"missed"','"unknown"')
       when field_path[2] ~ '^(rtw|nef|hlf|gwr2|command|police|other|patients_[123])$'
         then target='null'::jsonb or (jsonb_typeof(target)='number' and target::text ~ '^[0-9]{1,3}$')
       when field_path[2] ~ '^hazard_(rolling|sliding|fire|stabilization|traffic)_[123]$'
         then target='null'::jsonb or target='true'::jsonb
       when field_path[2] ~ '^(leader_[123]|location_[123]|hazard_other_[123]|other_label)$'
         then target='null'::jsonb or (jsonb_typeof(target)='string' and length(target#>>'{}')<=100)
       when field_path[2] ~ '^(strengths|improvements|alternatives|goal_[123])$'
         then target='null'::jsonb or (jsonb_typeof(target)='string' and length(target#>>'{}')<=600)
       else false end) then raise exception using errcode='22023',message=invalid; end if;
     if not sheet ? 'leadership' then sheet := sheet || '{"leadership":{}}'::jsonb; end if;
   when counter_measure is not null then
     if jsonb_typeof(target)<>'number' or jsonb_typeof(p_change->'expected')<>'number' then
       raise exception using errcode='22023', message='Bitte eine ganze Anzahl ab null angeben.';
     end if;
     -- Keep every supported count exactly representable in the browser.
     if exists (select from (values (target::numeric),((p_change->'expected')::numeric)) as input(n)
                where n<0 or n<>trunc(n) or n>9007199254740991) then
       raise exception using errcode='22023', message='Die Anzahl muss eine nichtnegative, exakt darstellbare ganze Zahl sein.';
     end if;
     target := to_jsonb(target::bigint);
   when field_path=array['section_count'] then
     if target not in ('1'::jsonb,'2'::jsonb,'3'::jsonb) then
       raise exception using errcode='22023', message=invalid;
     end if;
   when field_path=array['include_gwr2'] then
     if jsonb_typeof(target) <> 'boolean' then raise exception using errcode='22023', message=invalid; end if;
   when field_path[1]='vehicles' and cardinality(field_path)=2
        and field_path[2] in ('hlf1','dlk','hlf2','gwr2') then
     if target not in ('null'::jsonb,'1'::jsonb,'2'::jsonb,'3'::jsonb) then
       raise exception using errcode='22023', message=invalid;
     end if;
   when field_path[1]='sections' and field_path[2] in ('1','2','3') and field_path[3]='name'
        and cardinality(field_path)=3 then
     if jsonb_typeof(target)<>'string' or length(target #>> '{}')>100 then
       raise exception using errcode='22023', message='Der Abschnittsname darf bis zu 100 Zeichen enthalten.';
     end if;
     target := to_jsonb(btrim(target #>> '{}', E' \t\r\n'));
   when field_path[1]='sections' and field_path[2] in ('1','2','3') and field_path[3]='measures'
        and cardinality(field_path)=4 and field_path[4] in
        ('medical','rolling','sliding','fire','stabilization','binding','support','traffic','technical','pneumatic','hydraulic') then
     if jsonb_typeof(target)<>'boolean' then raise exception using errcode='22023', message=invalid; end if;
   when field_path[1]='orders' and cardinality(field_path)=2 and
        field_path[2] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
     if target <> 'null'::jsonb then
       if jsonb_typeof(target)<>'object' or jsonb_typeof(target->'recipient') is distinct from 'string'
          or jsonb_typeof(target->'task') is distinct from 'string'
          or target - 'recipient' - 'task' <> '{}'::jsonb then
         raise exception using errcode='22023', message=invalid;
       end if;
       recipient := btrim(target->>'recipient', E' \t\r\n');
       task := btrim(target->>'task', E' \t\r\n');
       if length(recipient) not between 1 and 120 or length(task) not between 1 and 600 then
         raise exception using errcode='22023', message='Empfänger (1–120 Zeichen) und Erkundungsauftrag (1–600 Zeichen) angeben.';
       end if;
       target := jsonb_build_object('recipient',recipient,'task',task);
     end if;
   else raise exception using errcode='22023', message=invalid;
   end case;

   if field_path[1]='recon_targets' then
     -- The per-recipient target-set comparison already ran under the session lock.
     previous := sheet;
   else
     previous := coalesce(sheet #> field_path,'null'::jsonb);
     -- Equal targets do not make competing increments idempotent: the second
     -- observer must see the conflict, including when both attempted 0 -> 1.
     if previous is distinct from p_change->'expected' and (counter_measure is not null or field_path[1]='leadership' or target is distinct from previous) then
       raise exception using errcode='40001', message='Dieser Eintrag wurde inzwischen geändert. Bitte den aktuellen Stand prüfen.';
     end if;
   end if;
   if target is distinct from previous then
     if (case when field_path[1]='sections' then field_path[2]::integer > (sheet->>'section_count')::integer else false end)
        or (field_path[1]='vehicles' and
          ((field_path[2]='gwr2' and sheet->'include_gwr2'='false'::jsonb)
           or (target<>'null'::jsonb and target > (sheet->'section_count')))) then
       raise exception using errcode='40001', message='Die Fahrzeug- oder Abschnittsauswahl hat sich geändert. Bitte den aktuellen Stand prüfen.';
     end if;
     if field_path[1]='sections' and field_path[4] in ('pneumatic','hydraulic') and target='true'::jsonb
        and (sheet #>> array['sections',field_path[2],'technical_count'])::bigint = 0 then
       raise exception using errcode='40001', message='Die technische Rettung ist für diesen Abschnitt nicht ausgewählt.';
     end if;
     if field_path[1]='recon_targets' then
       sheet := target;
     elsif field_path[1]='orders' and target='null'::jsonb then
       sheet := jsonb_set(sheet #- field_path,'{order_ids}',(sheet->'order_ids')-field_path[2]);
     else
       sheet := jsonb_set(sheet,field_path,target);
       if counter_measure is not null then
         sheet := jsonb_set(sheet,array['sections',field_path[2],'measures',counter_measure],to_jsonb(target::numeric>0));
       elsif field_path[1]='sections' and field_path[3]='measures' and field_path[4] in ('medical','technical') then
         -- Old clients still send a checkbox. A repeated true keeps a higher
         -- count via the unchanged-value path; explicitly clearing it resets to zero.
         sheet := jsonb_set(sheet,array['sections',field_path[2],field_path[4]||'_count'],
           case when target='true'::jsonb then '1'::jsonb else '0'::jsonb end);
       end if;
       if field_path[1]='orders' and previous='null'::jsonb then
         sheet := jsonb_set(sheet,'{order_ids}',(sheet->'order_ids')||jsonb_build_array(field_path[2]));
       end if;
     end if;
     change_entry := event_time || jsonb_build_object('path',field_path,
       'value',case when field_path[1]='recon_targets' then p_change->'value' else target end,
       'previous',case when field_path[1]='recon_targets' then p_change->'expected' else previous end);
     insert into traumasim_private.exercise_events(session_id,run_no,entry) values(p_session,session_row.run_no,change_entry);
     undo_state := change_entry || jsonb_build_object('id',gen_random_uuid(),'sheet',old_sheet);
     insert into traumasim_private.exercise_observation_sheets as o(session_id,sheet,undo)
     values(p_session,sheet,undo_state) on conflict(session_id) do update set sheet=excluded.sheet,undo=excluded.undo;
   end if;
   end if;
 end if;
 return sheet || jsonb_build_object('session_id',p_session,'editable',editable,'run_no',session_row.run_no,'undo_id',undo_state->'id');
end;
$$;
