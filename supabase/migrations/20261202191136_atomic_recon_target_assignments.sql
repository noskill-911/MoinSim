-- A matrix change edits only standalone, canonical target lines belonging to one
-- recipient. The existing orders remain the single source for the sheet and its archive.
create or replace function traumasim_private.patch_recon_targets(
 p_sheet jsonb, p_recipient text, p_expected jsonb, p_desired jsonb
) returns jsonb language plpgsql volatile set search_path = '' as $$
declare
 label_pattern constant text := '(Umfeld|Beispiel-Pkw|PKW [0-9]{2,})';
 -- Same whitespace as String.prototype.trim() on the observation page.
 whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
 expected_targets text[];
 desired_targets text[];
 current_targets text[] := '{}';
 orders jsonb := p_sheet->'orders';
 order_ids jsonb := p_sheet->'order_ids';
 item record;
 lines text[];
 separators text[];
 kept text;
 have_kept_line boolean;
 changed boolean;
 label text;
 row_no integer;
 new_id text;
begin
 if p_recipient is null or p_recipient not in ('Melder','HLF 1','Drehleiter','HLF 2','GWR-2')
    or jsonb_typeof(p_expected) is distinct from 'array' or jsonb_typeof(p_desired) is distinct from 'array' then
   raise exception using errcode='22023', message='Ungültige Erkundungszuordnung.';
 end if;
 if exists (
   select from jsonb_array_elements(p_expected || p_desired) as labels(value)
   where jsonb_typeof(value)<>'string' or (value #>> '{}') !~ ('^'||label_pattern||'$')
      or (value #>> '{}') ~ '^PKW 0+$'
 ) then raise exception using errcode='22023', message='Ungültiges Erkundungsziel.'; end if;
 if p_recipient='GWR-2' and p_sheet->'include_gwr2' is distinct from 'true'::jsonb then
   raise exception using errcode='40001', message='Der GWR-2 ist nicht ausgewählt. Bitte den Bogen aktualisieren.';
 end if;
 expected_targets := array(select jsonb_array_elements_text(p_expected));
 desired_targets := array(select jsonb_array_elements_text(p_desired));

 for item in select key,value from jsonb_each(orders) where value->>'recipient'=p_recipient loop
   lines := regexp_split_to_array(item.value->>'task', E'\\r\\n|\\r|\\n');
   separators := array(select m[1] from regexp_matches(item.value->>'task', E'(\\r\\n|\\r|\\n)', 'g') m);
   kept := '';
   have_kept_line := false;
   changed := false;
   for row_no in 1..cardinality(lines) loop
     label := substring(btrim(lines[row_no],whitespace) from ('^'||label_pattern||' erkunden$'));
     if label is not null and label !~ '^PKW 0+$' then
       current_targets := array_append(current_targets,label);
       if not (label=any(desired_targets)) then
         changed := true;
         continue;
       end if;
     end if;
     if have_kept_line then kept := kept || separators[row_no-1]; end if;
     kept := kept || lines[row_no];
     have_kept_line := true;
   end loop;
   if changed then
     if btrim(kept,whitespace)='' then
       orders := orders - item.key;
       order_ids := order_ids - item.key;
     else
       orders := jsonb_set(orders,array[item.key,'task'],to_jsonb(kept));
     end if;
   end if;
 end loop;

 -- Even the same desired set must not silently acknowledge a stale matrix edit.
 if not (current_targets @> expected_targets and expected_targets @> current_targets) then
   raise exception using errcode='40001', message='Die Erkundungsziele wurden inzwischen geändert. Bitte den aktuellen Stand prüfen.';
 end if;
 foreach label in array desired_targets loop
   if not (label=any(current_targets)) then
     if length(label || ' erkunden')>600 then
       raise exception using errcode='22023', message='Ein Erkundungsauftrag darf bis zu 600 Zeichen enthalten.';
     end if;
     new_id := gen_random_uuid()::text;
     orders := jsonb_set(orders,array[new_id],jsonb_build_object('recipient',p_recipient,'task',label||' erkunden'));
     order_ids := order_ids || jsonb_build_array(new_id);
     current_targets := array_append(current_targets,label);
   end if;
 end loop;
 return p_sheet || jsonb_build_object('orders',orders,'order_ids',order_ids);
end;
$$;
revoke all on function traumasim_private.patch_recon_targets(jsonb,text,jsonb,jsonb) from public, anon, authenticated;

create or replace function traumasim_private.observation(p_session uuid, p_change jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 owner_id uuid := traumasim_private.require_trainer();
 ends_at timestamptz;
 closed_at timestamptz;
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
begin
 if p_change is null then
   select s.expires_at,s.inactive_at into ends_at,closed_at
   from public.traumasim_sessions s where s.id=p_session and s.trainer_id=owner_id;
 else
   -- The same lock serializes close/reactivate/delete with sheet updates.
   -- Read the sheet in the next statement to pick up concurrent field edits.
   select s.expires_at,s.inactive_at into ends_at,closed_at
   from public.traumasim_sessions s where s.id=p_session and s.trainer_id=owner_id for update;
 end if;
 if not found then
   raise exception using errcode='42501', message='Beobachtungsbogen nicht verfügbar.';
 end if;
 editable := closed_at is null and ends_at > clock_timestamp();
 select o.sheet into sheet from traumasim_private.exercise_observation_sheets o where o.session_id=p_session;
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
     if previous is distinct from p_change->'expected' and (counter_measure is not null or target is distinct from previous) then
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
     insert into traumasim_private.exercise_observation_sheets as o(session_id,sheet)
     values(p_session,sheet) on conflict(session_id) do update set sheet=excluded.sheet;
   end if;
 end if;
 return sheet || jsonb_build_object('session_id',p_session,'editable',editable);
end;
$$;
