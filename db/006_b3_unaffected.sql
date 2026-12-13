-- Contact-only people in B3 are distinct from SK B. Keep existing private function grants.
CREATE OR REPLACE FUNCTION moinsim_b3.check_people(n integer, d jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare person jsonb;
begin
 if not d ? 'patients' then return; end if;
 if jsonb_typeof(d->'patients') is distinct from 'array' or jsonb_array_length(d->'patients')>20 then
   raise exception 'Bitte maximal 20 Personen eintragen.';
 end if;
 for person in select value from jsonb_array_elements(d->'patients') loop
   if not coalesce(n between 1 and 19 and d->>'group'='th'
     and jsonb_typeof(person)='object'
     and length(btrim(person->>'role')) between 1 and 90
     and length(btrim(person->>'name')) between 1 and 90
     and (person->>'age') ~ '^[0-9]{1,3}$' and (person->>'age')::int between 1 and 110
     and person->>'profile' in ('minor','urgent','critical','critical-steady','affected','unaffected')
     and length(btrim(person->>'story')) between 1 and 600
     and jsonb_typeof(person->'view')='number' and (d->'nums') @> jsonb_build_array(person->'view')
     and (person->>'profile' in ('affected','unaffected') or length(btrim(person->>'injury')) between 1 and 600),false)
   then raise exception 'Person, Alter, Bildnummer, Aussage und Befund für die Lagen 01–19 prüfen.'; end if;
 end loop;
end $function$;

CREATE OR REPLACE FUNCTION moinsim_b3.person_review(d jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(jsonb_agg(case when v->>'profile'='unaffected' then 'unaffected' else traumasim_private.patient_category(
   moinsim_b3.person_model(v->>'profile', (d->>'n')::int, i::int-1),'b3',false,0,null) end order by i),'[]'::jsonb)
 from jsonb_array_elements(d->'patients') with ordinality as people(v,i)
$function$;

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
 payload:=jsonb_build_object('name',person->>'name','age',person->>'age','story',person->>'story','support',prof='affected');
 if prof='unaffected' then
   if op='contact' then return payload||jsonb_build_object('contactOnly',true);end if;
   raise exception 'Diese Person ist nur als Gesprächspartner vorgesehen.';
 end if;
 if op='contact' then return payload; end if;
 if op='care' then since_ms:=ts;
 elsif op='monitor' then since_ms:=(p->>'at')::bigint;
 else raise exception 'Aktion fehlt.'; end if;
 if since_ms is null or since_ms>ts then raise exception 'Zeitpunkt fehlt.'; end if;
 select encode(extensions.hmac(concat_ws('/',actor,item.no,item.rev,idx,since_ms),secret,'sha256'),'hex')
 into strict proof from moinsim_b3.clock_key;
 if op='monitor' and proof is distinct from p->>'proof' then raise exception 'Versorgung bitte erneut bestätigen.'; end if;
 sec:=((ts-since_ms)/1000)::int;
 payload:=payload||jsonb_build_object('at',since_ms,'proof',proof,'elapsed',sec);
 if prof='affected' then return payload; end if;
 model:=moinsim_b3.person_model(prof,item.no,idx);
 vals:=traumasim_private.live_vitals(model,null,sec);
 category:=traumasim_private.patient_category(model,'b3',false,sec,vals);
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
     'E',case when sec>=50 then person->>'injury' end)));
end $function$;
