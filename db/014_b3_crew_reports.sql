-- B3 leadership assessments and signed, delayed crew reports. Keep existing function grants.
CREATE OR REPLACE FUNCTION moinsim_b3.person_frame(item moinsim_b3.cases, actor text, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 idx int := (p->>'idx')::int;
 person jsonb := item.body->'patients'->idx;
 prof text := person->>'profile';
 op text := p->>'op';
 route text := p->>'path';
 support boolean;
 ts bigint := floor(extract(epoch from clock_timestamp())*1000);
 since_ms bigint;
 proof text;
 payload jsonb;
 sec int;
 model jsonb; vals jsonb; bp jsonb; category text; survey jsonb;
 stamp int; cycle int;
begin
 if item.no is null or item.rev is distinct from (p->>'rev')::int or item.no not between 1 and 19 or item.body->>'group'<>'th'
    or idx is null or idx<0 or person is null or actor is null then raise exception 'Person oder Stand der Lage nicht verfügbar.'; end if;
 payload:=jsonb_build_object('name',person->>'name','age',person->>'age','story',person->>'story');
 -- New clients request a type of action, never a target category.
 if route is not null then
   if op='contact' and route='contact' then return payload; end if;
   if op='contact' or route not in ('medical','support') then raise exception 'Aktion fehlt.';end if;
   support:=route='support';
 else
   -- Keep existing open tabs and signed clocks working.
   support:=prof='affected';
 end if;
 payload:=payload||jsonb_build_object('support',support);
 if route is null and prof='unaffected' then
   if op='contact' then return payload||jsonb_build_object('contactOnly',true);end if;
   raise exception 'Diese Person ist nur als Gesprächspartner vorgesehen.';
 end if;
 if op='contact' then return payload; end if;
 if op='care' then since_ms:=ts;
 elsif op='monitor' then since_ms:=(p->>'at')::bigint;
 else raise exception 'Aktion fehlt.'; end if;
 if since_ms is null or since_ms>ts then raise exception 'Zeitpunkt fehlt.'; end if;
 select encode(extensions.hmac(concat_ws('/',actor,item.no,item.rev,idx,since_ms,route),secret,'sha256'),'hex')
 into strict proof from moinsim_b3.clock_key;
 if op='monitor' and proof is distinct from p->>'proof' then raise exception 'Versorgung bitte erneut bestätigen.'; end if;
 sec:=((ts-since_ms)/1000)::int;
 payload:=payload||jsonb_build_object('at',since_ms,'proof',proof,'elapsed',sec);
 if support then return payload; end if;
 -- Use the stable baseline for uninjured roles. Never change the scenario or review target.
 model:=moinsim_b3.person_model(case when prof in ('affected','unaffected') then 'minor' else prof end,item.no,idx);
 vals:=traumasim_private.live_vitals(model,null,sec);
 category:=traumasim_private.patient_category(model,'b3',false,sec,vals);
 -- The first crew report has one fixed observation time, even if reopened later.
 if route='medical' and sec>=30 then
   payload:=payload||jsonb_build_object('triage',case when prof in ('affected','unaffected') then prof
     else traumasim_private.patient_category(model,'b3',false,30,traumasim_private.live_vitals(model,null,30)) end);
 end if;
 cycle:=case when category='red' then 180 else 300 end;
 if sec>=70 then
   stamp:=70+((sec-70)/cycle)*cycle;
   bp:=traumasim_private.live_vitals(model,null,stamp);
 end if;
 survey:=traumasim_private.primary_survey(model,'b3',category,vals,bp)->'findings';
 return payload||jsonb_build_object(
   'monitor',jsonb_strip_nulls(jsonb_build_object(
     'h',case when sec>=25 then vals->'h' end,'o',case when sec>=25 then vals->'o' end,
     'r',case when sec>=40 then vals->'r' end,'g',case when sec>=45 then vals->'g' end,
     's',bp->'s','d',bp->'d','bp_at',stamp,'ecg',sec>=90)),
   'findings',jsonb_strip_nulls(jsonb_build_object(
     'X',coalesce(nullif(person->>'bleeding',''),survey->>'X'),
     'A',case when sec>=5 then 'Auf Ansprache ist eine verbale Reaktion möglich.' end,
     'B',case when sec>=40 then survey->>'B' end,
     'C',case when sec>=25 then survey->>'C' end,
     'D',case when sec>=45 then survey->>'D' end,
     'E',case when sec>=50 then coalesce(nullif(person->>'injury',''),'Keine Verletzungen erkennbar.') end)));
end $function$
;

-- Finishing immediately cannot be used to obtain sighting categories.
CREATE OR REPLACE FUNCTION moinsim_b3.person_review(d jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(jsonb_agg(case when v->>'profile' in ('affected','unaffected') then v->>'profile' else 'injured' end order by i),'[]'::jsonb)
 from jsonb_array_elements(d->'patients') with ordinality as people(v,i)
$function$
;
