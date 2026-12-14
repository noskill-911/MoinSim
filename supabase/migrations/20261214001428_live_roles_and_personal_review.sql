alter table public.traumasim_patients add column if not exists first_conversation_at timestamptz;
alter table traumasim_private.triage_decisions
 drop constraint if exists triage_decisions_target_check,
 add constraint triage_decisions_target_check check(target in ('green','yellow','red','affected','black','unaffected'));

-- Update the installed definitions in place, preserving all existing grants.
-- Refuse to run on unexpected function bodies. Full definitions are in schema.sql.
do $patch$
declare
 fn text;
 def text;
 pair jsonb;
 ops jsonb;
begin
 for fn,ops in select * from jsonb_each($edits${
 "patient_category": [
  [
   "   when p_model->'affected' = 'true'::jsonb then 'affected'",
   "   when p_model->'unaffected' = 'true'::jsonb then 'unaffected'\n   when p_model->'affected' = 'true'::jsonb then 'affected'"
  ]
 ],
 "station_story": [
  [
   "   return null;\n end if;\n",
   "   return null;\n end if;\n if p_category = 'unaffected' then\n   return jsonb_build_object('story','Ich habe den Unfall gesehen und helfe hier mit. Mir geht es gut.',\n     'condition','Ruhig, ansprechbar und ohne Beschwerden. Hilft vor Ort mit.',\n     'reason','Anwesend und hilfsbereit, ohne eigenen Unterstützungsbedarf.', 'additional', additional);\n end if;\n"
  ]
 ],
 "live_vitals": [
  [
   " if p_manual in ('affected','black') then return null; end if;",
   " if p_manual in ('unaffected','affected','black') then return null; end if;"
  ]
 ],
 "live_model": [
  [
   "     'manual_category',p_manual,'affected',p_manual='affected','black',p_manual='black',",
   "     'manual_category',p_manual,'unaffected',p_manual='unaffected','affected',p_manual='affected','black',p_manual='black',"
  ],
  [
   "     'car_injury',case when p_manual not in ('black','affected') then p_model->'car_injury' end)",
   "     'car_injury',case when p_manual not in ('black','unaffected','affected') then p_model->'car_injury' end)"
  ]
 ],
 "manual_voice": [
  [
   "     ('affected','Was ist passiert? Bitte bleibt bei mir.','Aufgewühlt und ansprechbar. Die Person gibt keine Verletzung an.'),",
   "     ('unaffected','Ich habe den Unfall gesehen und helfe hier mit. Mir geht es gut.','Ruhig, ansprechbar und ohne Beschwerden. Hilft vor Ort mit.'),\n     ('affected','Was ist passiert? Bitte bleibt bei mir.','Aufgewühlt und ansprechbar. Die Person gibt keine Verletzung an.'),"
  ]
 ],
 "primary_survey": [
  [
   " if p_model is null then return null; end if;",
   " if p_model is null or p_category='unaffected' then return null; end if;"
  ]
 ],
 "reset_patient_runs": [
  [
   "       first_support_at = null, first_finding_at = null",
   "       first_support_at = null, first_finding_at = null, first_conversation_at = null"
  ]
 ],
 "student_snapshot_core": [
  [
   "   patient.first_care_at:=case when decision.selection in ('green','yellow','red') then decision.action_at end;",
   "   patient.first_conversation_at:=null;\n   patient.first_care_at:=case when decision.selection in ('green','yellow','red') then decision.action_at end;"
  ],
  [
   "          least(duration,cuff_time),cuff_sample)) not in ('affected','black') then",
   "          least(duration,cuff_time),cuff_sample)) not in ('unaffected','affected','black') then"
  ],
  [
   " triage_delay := case category when 'affected' then 10 when 'green' then 10 when 'yellow' then 20 else 35 end;",
   " triage_delay := case category when 'unaffected' then 10 when 'affected' then 10 when 'green' then 10 when 'yellow' then 20 else 35 end;"
  ],
  [
   "   when static_black then 'Die Person reagiert nicht.'",
   "   when category='unaffected' then 'Ruhig und ansprechbar. Die Person gibt keine Beschwerden an.'\n   when static_black then 'Die Person reagiert nicht.'"
  ],
  [
   " if care_seconds is not null then",
   " if care_seconds is not null and category <> 'unaffected' then"
  ],
  [
   "   'exercise_id', exercise.id,",
   "   'exercise_id', exercise.id, 'run_no', exercise.run_no,"
  ],
  [
   "   'first_finding_at', patient.first_finding_at,",
   "   'first_conversation_at', patient.first_conversation_at,\n   'first_finding_at', patient.first_finding_at,"
  ],
  [
   "     or (can_select and exercise.triage_mode='choose' and p_seen_revision = patient.revision and p_selection in ('red', 'yellow', 'green', 'affected', 'black'))",
   "     or (can_select and exercise.triage_mode='choose' and p_seen_revision = patient.revision and p_selection in ('red', 'yellow', 'green', 'unaffected','affected', 'black'))"
  ],
  [
   "       when affected then 'Unverletzt, aufgewühlt und betreuungsbedürftig'",
   "       when category = 'unaffected' then 'Anwesend, ohne eigenen Unterstützungsbedarf.'\n       when affected then 'Unverletzt, aufgewühlt und betreuungsbedürftig'"
  ],
  [
   "   'monitor', case when not affected and category <> 'black' and care_seconds is not null then jsonb_strip_nulls(jsonb_build_object(",
   "   'monitor', case when not affected and category not in ('black','unaffected') and care_seconds is not null then jsonb_strip_nulls(jsonb_build_object("
  ],
  [
   "   'vitals', case when not affected and category <> 'black' and care_seconds >= 120 then vitals || jsonb_build_object('s', bp_values->'s', 'd', bp_values->'d') end",
   "   'vitals', case when not affected and category not in ('black','unaffected') and care_seconds >= 120 then vitals || jsonb_build_object('s', bp_values->'s', 'd', bp_values->'d') end"
  ]
 ],
 "student_mark_care": [
  [
   "    when 'affected' then 'support' when 'black' then 'finding' else 'medical' end;",
   "    when 'unaffected' then 'conversation' when 'affected' then 'support' when 'black' then 'finding' else 'medical' end;"
  ],
  [
   "     first_finding_at = case when p_action = 'finding' then coalesce(p.first_finding_at, (snapshot->>'server_time')::timestamptz) else p.first_finding_at end",
   "     first_conversation_at = case when p_action = 'conversation' then coalesce(p.first_conversation_at, (snapshot->>'server_time')::timestamptz) else p.first_conversation_at end,\n     first_finding_at = case when p_action = 'finding' then coalesce(p.first_finding_at, (snapshot->>'server_time')::timestamptz) else p.first_finding_at end"
  ],
  [
   "   'first_support_at', p.first_support_at, 'first_finding_at', p.first_finding_at) into result;",
   "   'first_conversation_at',p.first_conversation_at,'first_support_at', p.first_support_at, 'first_finding_at', p.first_finding_at) into result;"
  ]
 ],
 "list_overview": [
  [
   "       'affected', count(*) filter (where category.value = 'affected'),",
   "       'unaffected', count(*) filter (where category.value = 'unaffected'),\n       'affected', count(*) filter (where category.value = 'affected'),"
  ]
 ],
 "exercise_report": [
  [
   "   'first_finding_at', p.first_finding_at,",
   "   'first_conversation_at', p.first_conversation_at,\n   'first_conversation_seconds', floor(extract(epoch from (p.first_conversation_at - p_exercise.arrived_at))),\n   'first_finding_at', p.first_finding_at,"
  ]
 ],
 "trainer": [
  [
   "   'live_vitals', case when live_survey.category not in ('black','affected') then live_vitals.sample end,",
   "   'live_vitals', case when live_survey.category not in ('black','unaffected','affected') then live_vitals.sample end,"
  ],
  [
   "   'first_finding_at', p.first_finding_at,",
   "   'first_conversation_at', p.first_conversation_at,\n   'first_conversation_seconds', floor(extract(epoch from (p.first_conversation_at - exercise.arrived_at))),\n   'first_finding_at', p.first_finding_at,"
  ]
 ],
 "create_custom": [
  [
   "   foreach field in array array['affected', 'black'] loop",
   "   foreach field in array array['unaffected','affected', 'black'] loop"
  ],
  [
   "       raise exception using errcode = '22023', message = 'Die Kennzeichen für unverletzt betroffene und verstorbene Personen sind ungültig.';",
   "       raise exception using errcode = '22023', message = 'Die Kennzeichen für die Rollen sind ungültig.';"
  ],
  [
   "   if model->'affected' = 'true'::jsonb and model->'black' = 'true'::jsonb then",
   "   if (select count(*) from unnest(array['unaffected','affected','black']) as f where model->f='true'::jsonb)>1 then"
  ],
  [
   "     raise exception using errcode = '22023', message = 'Wähle für eine Person entweder unverletzt betroffen oder SK Schwarz.';",
   "     raise exception using errcode = '22023', message = 'Wähle genau eine Sichtungsvorgabe pro Person.';"
  ],
  [
   "     'affected', coalesce(model->'affected' = 'true'::jsonb, false),",
   "     'unaffected', coalesce(model->'unaffected' = 'true'::jsonb, false),\n     'affected', coalesce(model->'affected' = 'true'::jsonb, false),"
  ]
 ],
 "book_car": [
  [
   "     end;\n     location_description := format('Sitzplatz %s, %s.', seat_name, entrapment);\n   end if;",
   "     end;\n     location_description := format('Sitzplatz %s, %s.', seat_name, entrapment);\n   end if;\n   if profile='unaffected' and (station_kind='object' or person->>'entrapment' is distinct from 'none') then\n     raise exception using errcode='22023',message='Nicht betroffene Personen müssen frei zugänglich sein.';\n   end if;"
  ],
  [
   "   if seat_name is null or profile is null or profile not in ('affected','black','minor','urgent','critical','green-yellow','urgent-red','red-ex')",
   "   if seat_name is null or profile is null or profile not in ('unaffected','affected','black','minor','urgent','critical','green-yellow','urgent-red','red-ex')"
  ],
  [
   "     when 'affected' then 'Keine Verletzung in dieser Übungsrolle. Die Person ist aufgewühlt.'",
   "     when 'unaffected' then 'Ich habe den Unfall gesehen und helfe hier mit. Mir geht es gut.'\n     when 'affected' then 'Keine Verletzung in dieser Übungsrolle. Die Person ist aufgewühlt.'"
  ],
  [
   "     'affected', profile = 'affected', 'black', profile = 'black', 'walkable', profile in ('affected','minor'),",
   "     'unaffected',profile = 'unaffected', 'affected', profile = 'affected', 'black', profile = 'black', 'walkable', profile in ('affected','minor'),"
  ]
 ],
 "steer": [
  [
   " if target_category is null or target_category not in ('red','yellow','green','affected','black','automatic')",
   " if target_category is null or target_category not in ('red','yellow','green','unaffected','affected','black','automatic')"
  ],
  [
   "     when 'green' then 'SK III · Grün' when 'affected' then 'Betroffene' when 'black' then 'SK Schwarz'",
   "     when 'green' then 'SK III · Grün' when 'unaffected' then 'Nicht betroffen' when 'affected' then 'Betroffene' when 'black' then 'SK Schwarz'"
  ]
 ]
}$edits$::jsonb) loop
   select pg_get_functiondef(p.oid) into strict def from pg_proc p
    where p.pronamespace='traumasim_private'::regnamespace and p.proname=fn
      and (fn<>'station_story' or p.pronargs=4)
      and (fn<>'student_mark_care' or p.pronargs=5);
   for pair in select value from jsonb_array_elements(ops) loop
     if cardinality(string_to_array(def,pair->>0))<>2 then
       raise exception 'Unexpected definition of % near %',fn,left(pair->>0,65);
     end if;
     def:=replace(def,pair->>0,pair->>1);
   end loop;
   execute def;
 end loop;
end;
$patch$;
-- Match only the device's own random receipt IDs, scoped to station and run.
create or replace function traumasim_private.student_review(
 p_case text,p_patient text,p_code text,p_run integer,p_receipts jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 snap jsonb;
 s public.traumasim_sessions%rowtype;
 result jsonb;
begin
 if jsonb_typeof(p_receipts) is distinct from 'array' or jsonb_array_length(p_receipts)>100 then
   raise exception using errcode='22023',message='Ungültige Auswahl.';
 end if;
 snap:=traumasim_private.student_snapshot(p_case,p_patient,p_code,null,null,null);
 select * into s from public.traumasim_sessions where id=(snap->>'exercise_id')::uuid for share;
 if not found or split_part(p_code,'.',2) like 'p%' or s.inactive_at is not null or s.expires_at<=clock_timestamp()
    or s.run_no is distinct from p_run or s.triage_mode='automatic'
    or (s.triage_mode='exam' and s.review_released_at is null) then
   return '[]'::jsonb;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object(
   'patient',p.patient_key, 'name',coalesce(p.scenario_model->>'name',initcap(p.patient_key)),
   'at',d.recorded_at,'selection',d.selection,'target',d.target,
   'action_at',case when s.triage_mode='exam' then d.action_at end
 ) order by d.recorded_at,d.event_id),'[]'::jsonb) into result
 from (select distinct r.patient,r.id from jsonb_to_recordset(p_receipts) r(patient text,id uuid)) req
 join public.traumasim_patients p on p.session_id=s.id and p.patient_key=req.patient
 join traumasim_private.triage_decisions d on d.patient_id=p.id and d.event_id=req.id
 where s.triage_mode='exam' or d.recorded_at<=clock_timestamp()-interval '4 seconds';
 return result;
end;
$$;
create or replace function public.traumasim_student_review(
 p_case text,p_patient text,p_code text,p_run integer,p_receipts jsonb
) returns jsonb language sql security invoker set search_path='' as $$
 select traumasim_private.student_review(p_case,p_patient,p_code,p_run,p_receipts);
$$;
revoke all on function traumasim_private.student_review(text,text,text,integer,jsonb),
 public.traumasim_student_review(text,text,text,integer,jsonb) from public,anon,authenticated;
grant execute on function traumasim_private.student_review(text,text,text,integer,jsonb),
 public.traumasim_student_review(text,text,text,integer,jsonb) to anon,authenticated;
notify pgrst, 'reload schema';
