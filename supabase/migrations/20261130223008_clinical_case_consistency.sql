begin;

create or replace function traumasim_private.vitals(p_model jsonb, p_elapsed numeric)
returns jsonb language sql immutable strict set search_path = '' as $$
 -- The second curve point marks the selected transition for scripted profiles.
 with transition as (
   select (p_model->'progression'->>'at_seconds')::numeric as at_seconds
 ), curve as (
   select case when at_seconds is null then least(p_elapsed, 1500)
     when p_model->'terminal_curve' = 'true'::jsonb then least(1500, p_elapsed * 1500 / at_seconds)
     when p_elapsed <= at_seconds then p_elapsed * 300 / at_seconds
     else least(1500, 300 + (p_elapsed - at_seconds) * 1200
       / (traumasim_private.patient_duration(null) - at_seconds)) end as seconds
   from transition
 ), frame as (
   select seconds, least(4, floor(seconds / 300)::integer) as i from curve
 )
 select jsonb_object_agg(k, round(a + (b - a) * (seconds / 300 - i) + case
   when phase is null then 0
   when k = 'h' then (1.4 * sin(2 * pi() * phase / 31) + 0.6 * sin(2 * pi() * phase / 67))::numeric
   when k = 'r' then (1.15 * sin(2 * pi() * phase / 33))::numeric
   else 0 end))
 from frame
 -- Use the shared exercise clock and a fixed offset per car occupant.
 cross join lateral (select p_elapsed
   + (p_model->>'car_number')::integer * 13
   + (p_model->>'car_patient_number')::integer * 7 as phase) movement
 cross join unnest(array['s','d','h','r','o','g']) as fields(k)
 cross join lateral (
   select (p_model->'points'->i->>k)::numeric as a,
          (p_model->'points'->(i + 1)->>k)::numeric as b
 ) as points;
$$;

create or replace function traumasim_private.patient_category(
 p_model jsonb, p_patient text, p_custom boolean, p_elapsed numeric, p_vitals jsonb
) returns text language sql immutable set search_path = '' as $$
 select case
   when p_model->'affected' = 'true'::jsonb then 'affected'
   when p_model->'black' = 'true'::jsonb then 'black'
   when p_model->'progression'->>'from' is not null then case
     when p_elapsed >= (p_model->'progression'->>'at_seconds')::integer then p_model->'progression'->>'to'
     else p_model->'progression'->>'from' end
   when p_model->>'car_profile' = 'minor' then 'green'
   when p_model->>'car_profile' = 'urgent' then 'yellow'
   when p_model->>'car_profile' = 'critical' then 'red'
   -- Historical exercise rule for models without a scripted or named category.
   when (p_patient = 'fahrer' or p_custom)
     and ((p_vitals->>'s')::integer < 100 or (p_vitals->>'g')::integer < 15 or (p_vitals->>'h')::integer >= 120)
     then 'red'
   when p_model->'walkable' = 'true'::jsonb then 'green'
   else 'yellow' end;
$$;

create or replace function traumasim_private.station_story(p_model jsonb, p_patient text, p_category text, p_gcs integer)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
 kind text := coalesce(p_model->>'station_kind', 'car');
 access_code text := p_model->>'car_entrapment';
 seat text := coalesce(p_model->>'car_seat', case (regexp_match(p_model->>'name', ' · ([^·]+)$'))[1]
   when 'Fahrerplatz' then 'driver' when 'Fahrer' then 'driver'
   when 'Beifahrerplatz' then 'front' when 'Beifahrer' then 'front'
   when 'hinten links' then 'rear-left' when 'hinten Mitte' then 'rear-center' when 'hinten rechts' then 'rear-right'
 end);
 profile text := coalesce(p_model->>'car_profile', case
   when p_model->'affected' = 'true'::jsonb then 'affected'
   when p_model->'black' = 'true'::jsonb then 'black'
   when p_model->'progression'->>'to' = 'yellow' then 'green-yellow'
   when p_model->'progression'->>'to' = 'red' then 'urgent-red'
   when p_model->'progression'->>'to' = 'black' then 'red-ex'
   when p_model->'walkable' = 'true'::jsonb then 'minor'
   when p_model->'nibpFastCycle' = 'true'::jsonb then 'critical'
   else 'urgent' end);
 legacy_story text := p_model->>'story';
 legacy_default text;
 additional text := nullif(p_model->>'car_injury', '');
 object_type text := p_model->>'object_type';
 object_name text;
 object_place text;
 limb text;
 seat_description text;
 access_description text;
 pain_site text;
 blocked boolean;
 findings text;
 condition text;
 reason text;
begin
 if p_model is null or not (p_patient like any (array['car-%', 'truck-%', 'object-%'])) then
   return null;
 end if;

 if kind = 'object' then
   object_name := case object_type
     when 'beam' then 'einem Betonträger' when 'skip' then 'einer Mulde'
     when 'car' then 'einem Pkw' when 'car-bike' then 'einem Pkw'
     when 'truck' then 'einem Lkw' when 'bus' then 'einem Bus' when 'machine' then 'einer Maschine'
   end;
   object_place := case p_model->>'object_position'
     when 'under' then 'unter ' || object_name
       || case when object_type = 'car-bike' then ' neben einem Fahrrad' else '' end
     when 'between' then 'zwischen ' || object_name
       || case when object_type = 'car-bike' then ' und einem Fahrrad' else ' und einem Hindernis' end
   end;
   limb := case access_code
     when 'left-arm' then 'dem linken Arm' when 'right-arm' then 'dem rechten Arm' when 'both-arms' then 'beiden Armen'
     when 'left-leg' then 'dem linken Bein' when 'right-leg' then 'dem rechten Bein' when 'both-legs' then 'beiden Beinen'
   end;
   access_description := case when limb is not null and object_place is not null
     then format('Die Person ist mit %s %s eingeklemmt.', limb, object_place)
     else p_model->>'intro' end;
   pain_site := case access_code
     when 'both-arms' then 'an beiden Armen' when 'both-legs' then 'an beiden Beinen'
     else 'am ' || substring(limb from 5) end;
 else
   if access_code is null then
     access_code := case
       when p_model->>'intro' like '%eingeschlossen, Ausstieg versperrt.' then 'enclosed'
       when p_model->>'intro' like '%Tür und B-Säule eingeklemmt.' then 'door'
       when p_model->>'intro' like '%im deformierten Fußraum eingeklemmt.' then 'footwell'
       when p_model->>'intro' like '%zwischen Sitz und Armaturenbrett eingeklemmt.' then 'dashboard'
       when p_model->>'intro' like '%von Dach und Sitz eingeklemmt.' then 'roof'
       else 'none' end;
   end if;
   seat_description := case seat
     when 'driver' then 'Die Person sitzt auf dem Fahrerplatz.'
     when 'front' then 'Die Person sitzt auf dem Beifahrerplatz.'
     when 'rear-left' then 'Die Person sitzt hinten links.'
     when 'rear-center' then 'Die Person sitzt hinten in der Mitte.'
     when 'rear-right' then 'Die Person sitzt hinten rechts.'
   end;
   access_description := case access_code
     when 'none' then 'Die Person ist frei zugänglich.'
     when 'enclosed' then 'Der Ausstieg ist versperrt. Die Person ist eingeschlossen.'
     when 'door' then case when kind = 'truck'
       then 'Die Person ist im Bereich von Tür und Kabinenrahmen eingeklemmt.'
       else 'Die Person ist im Bereich von Tür und B-Säule eingeklemmt.' end
     when 'footwell' then 'Ein Bein ist im deformierten Fußraum eingeklemmt.'
     when 'dashboard' then case when seat in ('driver', 'front')
       then 'Die Person ist zwischen Sitz und Armaturenbrett eingeklemmt.'
       else 'Die Person ist im Bereich der hinteren Sitzreihe am verformten Vordersitz eingeklemmt.' end
     when 'roof' then 'Die Person ist im Bereich von Dach und Sitz eingeklemmt.'
     else p_model->>'intro' end;
   pain_site := case access_code
     when 'footwell' then 'am betroffenen Bein'
     when 'dashboard' then 'im Bereich der Beine'
     when 'door' then 'an der Seite zur Tür'
     when 'roof' then 'im Schulterbereich'
     else case seat when 'driver' then 'am Unterarm' when 'front' then 'am Handgelenk' else 'am Unterschenkel' end
   end;
 end if;
 blocked := kind = 'object' or access_code is distinct from 'none';

 -- Original Pkw records did not distinguish built-in descriptions from authored text.
 if not (p_model ? 'car_injury') then
   legacy_default := case profile
     when 'affected' then 'Keine Verletzung in dieser Übungsrolle. Die Person ist aufgewühlt.'
     when 'black' then 'Die Person reagiert nicht auf Ansprache.'
     when 'minor' then 'Die Person ist orientiert und klagt über eine schmerzhafte Prellung.'
     when 'urgent' then 'Die Person klagt über starke Schmerzen an einer Extremität. Verdacht auf eine Fraktur.'
     when 'urgent-red' then 'Die Person ist zunächst orientiert und klagt über Schmerzen nach einem Anprall.'
     when 'green-yellow' then 'Beim Aufprall ist mein Unterschenkel gegen den Sitz vor mir gestoßen. Ein paar Schritte gingen noch, aber es tut weh.'
     else 'Die Person ist blass, antwortet verzögert und wirkt zunehmend benommen.' end;
   additional := nullif(nullif(legacy_story, legacy_default), '');
 end if;
 -- Leave the injury site open when the trainer supplied an explicit description.
 pain_site := case when additional is not null or pain_site is null then '' else ' ' || pain_site end;

 if p_category = 'black' then
   condition := case when profile = 'red-ex' then 'Keine Reaktion mehr auf Ansprache.' else 'Keine Reaktion auf Ansprache.' end;
   findings := case when profile = 'red-ex'
     then 'Die Person, die zuvor noch reagiert hat, zeigt auf Ansprache keine erkennbare Reaktion mehr.'
     else 'Die Person zeigt auf Ansprache keine erkennbare Reaktion.' end
     || ' Es sind keine Atembewegungen erkennbar.';
   reason := 'Im Übungsmodell verstorben';
 elsif profile = 'affected' then
   condition := 'Ansprechbar und aufgewühlt. Keine Verletzung in dieser Übungsrolle.';
   findings := case when blocked
     then 'Die Person ist aufgewühlt und bittet darum, aus der Lage befreit zu werden. Sie gibt keine Verletzung an.'
     else 'Die Person ist aufgewühlt, möchte wissen, was passiert ist, und gibt keine Verletzung an.' end;
   if kind = 'object' then
     findings := 'Der enge Spalt hält die Person fest. ' || findings;
   end if;
   reason := 'Unverletzt, aufgewühlt und betreuungsbedürftig';
 elsif profile = 'minor' or (profile = 'green-yellow' and p_category = 'green') then
   condition := 'Wach und orientiert. Leichte Schmerzen.';
   findings := format('Die Person antwortet klar und berichtet über leichte Schmerzen%s.', pain_site);
   if profile = 'green-yellow' and not blocked then
     findings := findings || ' Anfangs kann sie den betroffenen Bereich noch vorsichtig bewegen.';
   end if;
   reason := case when blocked then 'Im Übungsmodell leicht verletzt. Bewegung durch die Lage behindert. Nachsichtung vorgesehen.'
     else 'Im Übungsmodell leicht verletzt. Nachsichtung vorgesehen.' end;
 elsif profile in ('urgent', 'green-yellow') or (profile = 'urgent-red' and p_category = 'yellow') then
   condition := case profile when 'green-yellow' then 'Wach. Schmerzen nehmen zu, Bewegung schmerzt deutlich.'
     else 'Wach und orientiert. Deutliche Schmerzen.' end;
   findings := case profile
     when 'green-yellow' then format('Die Schmerzen%s haben deutlich zugenommen. Die Person schont den betroffenen Bereich.', pain_site)
     when 'urgent-red' then format('Die Person antwortet klar und klagt über Schmerzen%s.', pain_site)
       || case when additional is null then ' Sie berichtet auch über Beschwerden am Rumpf.' else '' end
     else format('Die Person klagt über starke Schmerzen%s und vermeidet Bewegungen im betroffenen Bereich.', pain_site)
       || case when additional is null then ' Es zeigt sich eine Schwellung.' else '' end
   end;
   reason := 'Schwer verletzt, ohne erkennbare vitale Bedrohung (Übungsmodell)';
 else
   condition := case profile when 'urgent-red' then 'Zunehmend blass und benommen. Antwortet verzögert.'
     else 'Blass und benommen. Reagiert verzögert auf Ansprache.' end;
   findings := case profile
     when 'urgent-red' then 'Die Person wird blass und kaltschweißig. Sie antwortet langsamer als zu Beginn.'
       || case when additional is null then ' Die Beschwerden am Rumpf haben zugenommen.' else '' end
     else 'Die Person ist blass und reagiert verzögert auf Ansprache.'
       || case when additional is null then ' Am Rumpf sind zusätzlich Anprallspuren zu sehen.'
          else '' end
   end;
   if p_gcs <= 8 then
     condition := 'Stark bewusstseinsgetrübt. Keine verständliche Auskunft.';
     findings := 'Die Person ist blass und reagiert nur schwach. Eine verständliche Antwort ist nicht zu erhalten.';
   elsif p_gcs <= 12 then
     condition := 'Bewusstsein deutlich getrübt. Nur kurze, unklare Reaktionen.';
     findings := 'Die Person ist blass und kaltschweißig. Auf Ansprache kommen nur kurze, unklare Reaktionen.';
   elsif p_gcs = 15 then
     condition := 'Wach und orientiert. Blass und kaltschweißig.';
     findings := 'Die Person antwortet noch zusammenhängend, wirkt aber blass und kaltschweißig.';
   end if;
   reason := 'Kritischer Verlauf der Übungsrolle mit Kreislaufauffälligkeiten.';
 end if;
 return jsonb_build_object('story', concat_ws(' ', seat_description, access_description, findings),
   'condition', condition, 'reason', reason, 'additional', additional);
end;
$$;

create or replace function traumasim_private.station_story(p_model jsonb, p_patient text, p_category text)
returns jsonb language sql immutable set search_path = '' as $$
 select traumasim_private.station_story(p_model, p_patient, p_category,
   (p_model->'points'->(case when p_model->'progression'->>'to' = p_category then 1 else 0 end)->>'g')::int);
$$;

create or replace function traumasim_private.primary_survey(
 p_model jsonb, p_patient text, p_category text, p_vitals jsonb, p_bp jsonb
) returns jsonb language plpgsql immutable set search_path = '' as $$
declare
 bus_seat text := case when p_patient ~ '^bus-(5|10)-[0-9]{2}$' then split_part(p_patient, '-', 3) end;
 profile text := coalesce(p_model->>'car_profile', case p_model->'progression'->>'to'
   when 'yellow' then 'green-yellow' when 'red' then 'urgent-red' when 'black' then 'red-ex'
 end);
 station boolean := p_patient like any (array['car-%', 'truck-%', 'object-%']);
 gcs integer := (p_vitals->>'g')::integer;
 pulse integer := (p_vitals->>'h')::integer;
 systolic integer := (p_bp->>'s')::integer;
 x_finding text := 'Keine kritische äußere Blutung im Fallprofil beschrieben.';
 a_finding text := 'Atemweg und HWS-Befund sind im Fallprofil nicht gesondert beschrieben.';
 b_finding text;
 c_finding text;
 d_finding text;
 e_finding text;
 focus text[] := '{}';
 risks text[] := '{}';
begin
 if p_model is null then return null; end if;

 if p_category = 'black' then
   b_finding := 'Keine Atembewegungen erkennbar.';
   c_finding := 'Kein Kreislauf im Übungsmodell dargestellt.';
   d_finding := 'Keine Reaktion auf Ansprache.';
   focus := array['B', 'C', 'D'];
 elsif p_category = 'affected' then
   b_finding := 'Keine Atembeschwerden im Fallprofil beschrieben.';
   c_finding := 'Keine Kreislaufbeschwerden im Fallprofil beschrieben.';
   d_finding := 'Ansprechbar und orientiert. Wirkt aufgewühlt.';
   e_finding := 'Unverletzt betroffen. Betreuung steht im Vordergrund.';
   focus := array['E'];
 else
   b_finding := format('AF %s/min · SpO₂ %s %%', p_vitals->>'r', p_vitals->>'o');
   c_finding := concat_ws(' · ', format('Puls %s/min', pulse),
     case when systolic is not null then format('letzter Blutdruck %s/%s mmHg', systolic, p_bp->>'d') end);
   d_finding := format('GCS %s', gcs);
   if gcs < 15 then focus := array_append(focus, 'D'); end if;
   if gcs <= 12 then
     risks := array_append(risks, 'A · Bei weiterer Bewusstseinseintrübung kann der Atemweg gefährdet werden.');
   end if;
 end if;

 if p_patient = 'fahrer' then
   e_finding := 'Linkes Bein im Fußraum eingeklemmt, am Oberschenkel sichtbar deformiert.';
   focus := focus || array['C', 'E'];
   risks := array_append(risks, 'C · Fortschreitender Blutverlust mit zunehmender Kreislaufverschlechterung.');
 elsif p_patient = 'beifahrer' then
   b_finding := 'Schmerzen beim tiefen Einatmen. ' || b_finding;
   e_finding := 'Druckschmerz im Bereich der Rippen.';
   focus := array['B', 'E'];
   risks := array_append(risks, 'B · Schmerzen können die Atemtiefe einschränken.');
 elsif bus_seat is not null and p_category not in ('affected', 'black') then
   e_finding := case bus_seat
     when '01' then 'Schmerz an der linken Schulter, Person gehfähig.'
     when '02' then 'Platzwunde an der Stirn und Kopfschmerzen.'
     when '03' then 'Linker Unterarm schmerzhaft, geschwollen und sichtbar verformt.'
     when '04' then 'Anprall an einer Sitzlehne mit Bauchbeschwerden. Äußerlich kaum Verletzungen sichtbar.'
     when '06' then 'Rechtes Knie schmerzhaft, aber belastbar.'
     when '07' then 'Linkes Sprunggelenk geschwollen. Auftreten ist nicht möglich.'
     when '08' then 'Schmerzen an der rechten Schulter, Arm in Schonhaltung.'
     when '09' then 'Seitlicher Druckschmerz an der Hüfte. Person gehfähig.'
     when '10' then 'Schmerzhafter Finger nach Einklemmung am Sitz.'
   end;
   focus := focus || array['E'];
   if bus_seat = '02' then
     d_finding := case when p_model ? 'builtin_voice_stages' and gcs = 13
       then 'Öffnet die Augen auf Ansprache, antwortet verwirrt, folgt Aufforderungen (E3/V4/M6). '
       when p_model ? 'builtin_voice_stages' and gcs = 12
       then 'Öffnet die Augen auf Ansprache, äußert einzelne Wörter, folgt Aufforderungen (E3/V3/M6). '
       else '' end || d_finding;
     focus := focus || array['D'];
     risks := array_append(risks, 'D · Die Bewusstseinslage kann sich nach dem Kopfaufprall verschlechtern.');
   elsif bus_seat = '04' then
     if p_category = 'red' then
       c_finding := 'Blässe und Kreislaufauffälligkeiten nach dem Bauchanprall. ' || c_finding;
     end if;
     focus := focus || array['C'];
     risks := array_append(risks, 'C · Nach stumpfem Bauchtrauma ist eine verzögerte Kreislaufverschlechterung durch innere Blutung möglich.');
   end if;
 elsif station and p_category not in ('affected', 'black') then
   e_finding := case
     when profile = 'green-yellow' and p_category = 'yellow' then 'Zunehmende Schmerzen und eingeschränkte Beweglichkeit.'
     when profile = 'urgent' then 'Starke Schmerzen und Schonhaltung im betroffenen Bereich.'
     when profile in ('urgent-red', 'red-ex', 'critical') then 'Schmerzen oder Anprall nach dem Unfallmechanismus.'
     when p_category = 'green' then 'Leichte Schmerzen im betroffenen Bereich.'
     else 'Beschwerden nach dem Unfall; siehe Patientenstory.' end;
   if p_model->>'car_entrapment' not in ('none', 'enclosed') then
     e_finding := e_finding || ' Die Einklemmung begrenzt die Untersuchung.';
   elsif p_model->>'car_entrapment' = 'enclosed' then
     e_finding := e_finding || ' Die Person ist eingeschlossen.';
   end if;
   focus := focus || array['E'];
   if profile in ('urgent-red', 'red-ex', 'critical') then
     if p_category = 'red' then
       c_finding := 'Blässe und Hinweise auf Kreislaufverschlechterung. ' || c_finding;
       d_finding := case when gcs <= 8 then 'Keine verständliche Auskunft. '
         when gcs <= 12 then 'Nur kurze, unklare Reaktionen. '
         when gcs < 15 then 'Verzögerte Reaktion auf Ansprache. '
         else 'Wach und orientiert. ' end || d_finding;
       focus := focus || array['C', 'D'];
     end if;
     risks := array_append(risks, 'C/D · Zunehmende Kreislaufstörung und Bewusstseinseintrübung im Verlauf möglich.');
   elsif profile = 'green-yellow' and p_category = 'green' then
     risks := array_append(risks, 'E · Schmerzen können zunehmen und die Beweglichkeit einschränken.');
   end if;
 end if;

 return jsonb_build_object(
   'findings', jsonb_build_object('X', x_finding, 'A', a_finding, 'B', b_finding, 'C', c_finding, 'D', d_finding,
     'E', coalesce(e_finding, 'Weitere Verletzungen und Temperatur sind im Fallprofil nicht gesondert beschrieben.')),
   'focus', focus, 'risks', risks,
   'note', case when station then nullif(btrim(p_model->>'car_injury'), '') end
 );
end;
$$;

create or replace function traumasim_private.builtin_clinical_view(p_patient text, p_model jsonb)
returns jsonb language plpgsql immutable strict set search_path = '' as $$
declare
 fingerprint text;
 stages jsonb;
 revised_points jsonb;
 hemorrhage boolean := false;
begin
 if p_patient <> 'fahrer' and (p_patient !~ '^bus-(5|10)-[0-9]{2}$' or not (p_model ? 'bus_briefing')) then
   return p_model;
 end if;
 fingerprint := md5((p_model - 'name' - 'bus_briefing')::text);
 case fingerprint
   when '5e6de05cf39dbdcc8e0bd973f6ea2d23' then
     hemorrhage := true;
     stages := $voice$[
  {
    "at_seconds": 360,
    "condition": "Blass und unruhig, noch orientiert. Durst und Schwindel nehmen zu.",
    "story": "Mein Bein tut sehr weh. Mir wird schwindelig.",
    "questions": "Ich habe Durst."
  },
  {
    "at_seconds": 751,
    "condition": "Blass und kaltschweißig. Die Antworten sind verzögert, die Orientierung lässt nach.",
    "story": "Mein Bein … mir ist schwindelig.",
    "questions": "Die Person kann den Hergang nicht mehr zusammenhängend schildern."
  },
  {
    "at_seconds": 1126,
    "condition": "Die Person öffnet die Augen auf Ansprache und antwortet nur mit einzelnen Worten.",
    "story": "Bein … Schmerzen …",
    "questions": null
  },
  {
    "at_seconds": 1351,
    "condition": "Deutlich bewusstseinsgetrübt. Auf Ansprache kommen nur noch Laute; eine Befragung gelingt nicht.",
    "story": "Die Person stöhnt, ohne verständliche Worte zu bilden.",
    "questions": null
  }
]$voice$::jsonb;
   when '9abaef2c8bb1d6acc6e3d013e4594afd' then
     stages := $voice$[
  {
    "at_seconds": 751,
    "condition": "Schläfrig, öffnet die Augen auf Ansprache, äußert einzelne Wörter und folgt einer einfachen Aufforderung.",
    "story": "Kopf … weh …",
    "questions": null
  }
]$voice$::jsonb;
   when '09128864e0b9e698cc264c2680e9c19a' then
     hemorrhage := true;
     stages := $voice$[
  {
    "at_seconds": 300,
    "condition": "Die Bauchschmerzen nehmen zu. Die Person sitzt nach vorn gebeugt und wird blass.",
    "story": "Jetzt tut mir der Bauch richtig weh. Vorhin war mir nur flau.",
    "questions": "Der Bauch ist gegen die Sitzlehne geprallt."
  },
  {
    "at_seconds": 600,
    "condition": "Starke Bauchschmerzen, kaltschweißige Haut und Schwindel.",
    "story": "Mein Bauch! Mir wird schwarz vor Augen.",
    "questions": null
  },
  {
    "at_seconds": 751,
    "condition": "Zunehmend benommen und kaltschweißig. Die Person antwortet verzögert.",
    "story": "Mein Bauch … mir ist kalt.",
    "questions": null
  },
  {
    "at_seconds": 1351,
    "condition": "Die Person wird schläfrig, reagiert auf Ansprache und äußert nur noch einzelne Wörter.",
    "story": "Bauch … kalt …",
    "questions": null
  }
]$voice$::jsonb;
   else return p_model;
 end case;
 if hemorrhage then
   -- Isolated bleeding may compromise oxygen delivery despite nearly normal arterial saturation.
   select jsonb_agg(point || jsonb_build_object('o', greatest((point->>'o')::integer,97)) order by seq)
   into revised_points from jsonb_array_elements(p_model->'points') with ordinality as sample(point,seq);
   p_model := jsonb_set(p_model, '{points}', revised_points);
 end if;
 return p_model || jsonb_build_object('builtin_voice_stages', stages);
end;
$$;

create or replace function traumasim_private.student_snapshot(
 p_case text, p_patient text, p_code text, p_start_revision integer, p_selection text, p_seen_revision integer
) returns jsonb language plpgsql set search_path = '' as $$
declare
 exercise public.traumasim_sessions%rowtype;
 patient public.traumasim_patients%rowtype;
 model jsonb;
 snapshot_time timestamptz;
 seconds numeric;
 duration integer;
 progression jsonb;
 vitals jsonb;
 bp_interval integer;
 bp_time integer;
 bp_values jsonb;
 previous_bp_values jsonb;
 bp_wall_time timestamptz;
 previous_bp_wall_time timestamptz;
 next_bp_wall_time timestamptz;
 next_bp_time integer;
 tracked_pause_seconds numeric;
 bp_pause_seconds numeric;
 previous_bp_pause_seconds numeric;
 affected boolean;
 static_black boolean;
 category text;
 triage_delay integer;
 condition_index integer;
 observation text;
 generated_story jsonb;
 current_voice jsonb;
 can_select boolean;
 exercise_access boolean := split_part(p_code, '.', 2) like 'j%';
 preview_access boolean := split_part(p_code, '.', 2) like 'p%';
begin
 if p_code is null or p_code !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[jp]?[0-9a-f]{64}$' then
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;

 select s.* into exercise
 from public.traumasim_sessions s
 where s.id = split_part(p_code, '.', 1)::uuid and s.case_key = p_case
   and s.trainer_id is not null
   and s.inactive_at is null and s.expires_at > clock_timestamp();
 if not found or p_patient is null
   or sha256(convert_to(case
        when exercise_access then traumasim_private.exercise_code(exercise.id, exercise.case_key, exercise.signing_key)
        when preview_access then traumasim_private.preview_code(exercise.id, p_patient, exercise.signing_key)
        else traumasim_private.patient_code(exercise.id, p_patient, exercise.signing_key) end, 'UTF8'))
        <> sha256(convert_to(p_code, 'UTF8')) then
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;
 if exercise_access and p_patient like any (array['car-%', 'truck-%', 'object-%']) then
   raise exception using errcode = 'P0002', message = 'Für diesen Patienten ist der einzelne Stations-QR erforderlich.';
 end if;

 -- A first scan can arrive before cron has acquired this exercise's lock.
 if not preview_access and exercise.last_reset_day < (clock_timestamp() at time zone 'Europe/Berlin')::date then
   perform traumasim_private.reset_due_exercise(exercise.id, clock_timestamp());
 end if;

 if p_start_revision is not null and not preview_access then
   -- Serialize starts with whole-exercise resets and instructor commands.
   select s.* into exercise from public.traumasim_sessions s
   where s.id = exercise.id and s.inactive_at is null and s.expires_at > clock_timestamp() for update;
   if not found or exercise.expires_at <= clock_timestamp() then
     raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
   end if;
   update public.traumasim_patients
   set started_at = clock_timestamp(), updated_at = clock_timestamp()
   where session_id = exercise.id and patient_key = p_patient
     and revision = p_start_revision and started_at is null;
 end if;

 select p.* into patient from public.traumasim_patients p
 where p.session_id = exercise.id and p.patient_key = p_patient;
 if not found then
   if exercise_access then
     raise exception using errcode = 'P0002', message = 'Diese Station gehört nicht zu deiner Übung.';
   end if;
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;
 model := patient.scenario_model;
 if model is null then
   select m.model into model from traumasim_private.models m
   where m.case_key = p_case and m.patient_key = p_patient;
 end if;
 if model is null then
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;

 model := traumasim_private.builtin_clinical_view(p_patient,model);
 snapshot_time := clock_timestamp();
 duration := traumasim_private.patient_duration(model);
 progression := model->'progression';
 seconds := least(duration, traumasim_private.elapsed(patient.started_at, patient.paused_at, patient.accumulated_pause_seconds, snapshot_time));
 vitals := traumasim_private.vitals(model, seconds);
 bp_interval := case when model->'nibpFastCycle' = 'true'::jsonb then 180 else 300 end;
 if seconds >= 70 then
   -- Hold the result from the last completed cuff cycle until the next one completes.
   bp_time := 70 + floor((seconds - 70) / bp_interval)::integer * bp_interval;
   bp_values := traumasim_private.vitals(model, bp_time);
   if bp_time > 70 then
     previous_bp_values := traumasim_private.vitals(model, bp_time - bp_interval);
   end if;
   -- Only pauses before a completed measurement shift its wall-clock timestamp.
   select coalesce(sum(p.duration), 0),
          coalesce(sum(p.duration) filter (where p.at < bp_time), 0),
          coalesce(sum(p.duration) filter (where p.at < bp_time - bp_interval), 0)
   into tracked_pause_seconds, bp_pause_seconds, previous_bp_pause_seconds
   from jsonb_to_recordset(coalesce(patient.state->'monitor_pauses', '[]'::jsonb)) as p(at numeric, duration numeric);
   -- Older exercises may contain pauses without a recorded position.
   if tracked_pause_seconds = patient.accumulated_pause_seconds then
     bp_wall_time := patient.started_at + make_interval(secs => (bp_time + bp_pause_seconds)::double precision);
     if previous_bp_values is not null then
       previous_bp_wall_time := patient.started_at + make_interval(
         secs => (bp_time - bp_interval + previous_bp_pause_seconds)::double precision);
     end if;
   end if;
 end if;
 next_bp_time := coalesce(bp_time + bp_interval, 70);
 if patient.paused_at is null and next_bp_time <= duration
    and (progression->>'to' is distinct from 'black' or next_bp_time < duration) then
   next_bp_wall_time := patient.started_at + make_interval(
     secs => (next_bp_time + patient.accumulated_pause_seconds)::double precision);
   if next_bp_wall_time >= exercise.expires_at then
     next_bp_wall_time := null;
   end if;
 end if;
 category := traumasim_private.patient_category(model, p_patient, patient.scenario_model is not null, seconds, vitals);
 affected := category = 'affected';
 static_black := model->'black' = 'true'::jsonb;
 -- Training timings follow the category available at the current patient time.
 triage_delay := case category when 'affected' then 10 when 'green' then 10 when 'yellow' then 20 else 35 end;
 condition_index := case
   when p_patient = 'beifahrer' then least(3, floor(seconds / 420)::integer)
   when (vitals->>'g')::integer <= 12 then 3
   when (vitals->>'s')::integer < 100 then 2
   when (vitals->>'h')::integer >= 110 then 1
   else 0 end;
 observation := case
   when static_black then 'Die Person reagiert nicht.'
   when category = 'black' then 'Die Person reagiert im Übungsmodell nicht mehr.'
   when progression->>'from' = 'green' then case category
     when 'green' then 'Wach und orientiert. Schmerzen am Unterschenkel, kann noch selbst gehen.'
     else 'Der Unterschenkel schwillt an. Die Schmerzen nehmen zu, Auftreten ist nicht mehr möglich.' end
   when progression->>'to' = 'red' and category = 'red' then 'Die Person wird blass und benommen. Der Kreislauf verschlechtert sich.'
   else model->'condition'->>condition_index end;
 generated_story := traumasim_private.station_story(model, p_patient, category, (vitals->>'g')::integer);
 observation := coalesce(generated_story->>'condition', observation);
 if model ? 'builtin_voice_stages' then
   select stage - 'at_seconds' into current_voice
   from jsonb_array_elements(model->'builtin_voice_stages') stage
   where (stage->>'at_seconds')::integer <= seconds
   order by (stage->>'at_seconds')::integer desc limit 1;
   observation := coalesce(current_voice->>'condition', observation);
 end if;
 -- The choice becomes available at the same time for every category.
 can_select := exercise.triage_mode = 'choose' and seconds >= 10;
 return jsonb_build_object(
   'exercise_id', exercise.id,
   'identity', patient.identity_profile,
   'revision', patient.revision,
   'first_triage_at', patient.first_triage_at,
   'first_care_at', patient.first_care_at,
   'first_support_at', patient.first_support_at,
   'first_finding_at', patient.first_finding_at,
   'status', case when patient.started_at is null then 'ready'
     when seconds >= duration then 'finished' when patient.paused_at is not null then 'paused' else 'running' end,
   'elapsed', floor(seconds),
   'server_time', snapshot_time,
   'triage_mode', exercise.triage_mode,
   'triage_selectable', can_select,
   'observation', case when can_select then observation end,
   'current_voice', current_voice,
   'primary_survey', case when seconds >= least(120, duration) then
     traumasim_private.primary_survey(model, p_patient, category, vitals, bp_values)
       || jsonb_build_object('risks','[]'::jsonb,'note',null,'focus','[]'::jsonb) end,
   'triage', case when (exercise.triage_mode = 'automatic' and seconds >= triage_delay)
     or (can_select and p_seen_revision = patient.revision and p_selection in ('red', 'yellow', 'green', 'affected', 'black'))
     then jsonb_build_object(
     'category', category, 'red', category = 'red',
     'condition', observation,
     'reason', coalesce(generated_story->>'reason', case when category = 'black' then 'Im Übungsmodell verstorben'
       when affected then 'Unverletzt, aufgewühlt und betreuungsbedürftig'
       when category = 'red' then coalesce(nullif(model->>'triageReason', ''),
       'Soll-SK nach vereinfachter Übungsregel für Puls, systolischen Blutdruck oder Bewusstseinslage.')
       when category = 'green' then 'Gehfähig; Nachsichtung vorgesehen'
       when patient.scenario_model is not null then 'Schwer verletzt, ohne erkennbare vitale Bedrohung (Übungsmodell)'
       when p_patient = 'beifahrer' then 'Schwer verletzt, zunächst ohne erkennbare vitale Bedrohung'
       else 'Schwere Verletzung, Kreislauf zunächst kompensiert' end)
   ) end,
   'monitor', case when not affected and category <> 'black' and seconds >= 25 then jsonb_strip_nulls(jsonb_build_object(
     'h', vitals->'h',
     'o', vitals->'o',
     'r', case when seconds >= 40 then vitals->'r' end,
     'g', case when seconds >= 45 then vitals->'g' end,
     's', bp_values->'s',
     'd', bp_values->'d',
     'bp_at', bp_time,
     'bp_wall_at', bp_wall_time,
     'bp_next_wall_at', next_bp_wall_time,
     'bp_previous', case when previous_bp_values is not null then jsonb_build_object(
       's', previous_bp_values->'s', 'd', previous_bp_values->'d', 'at', bp_time - bp_interval,
       'wall_at', previous_bp_wall_time
     ) end,
     'ecg', case when seconds >= 90 then true end
   )) end,
   -- Preserve the complete snapshot for previously loaded student pages.
   'vitals', case when not affected and category <> 'black' and seconds >= 120 then vitals || jsonb_build_object('s', bp_values->'s', 'd', bp_values->'d') end
 ) || case when patient.scenario_model is not null then jsonb_build_object('brief', jsonb_build_object(
   'title', exercise.title,
   'name', coalesce(case when p_patient ~ '^bus-(5|10)-[0-9]{2}$' and model ? 'bus_briefing' then
     'Bus · ' || split_part(p_patient, '-', 3) || case when split_part(p_patient, '-', 3) = '01' then ' Fahrer' else ' Fahrgast' end
     when p_patient like 'car-%' then
     'Pkw ' || (model->>'car_number') || ' – ' || coalesce(case model->>'car_seat'
       when 'driver' then 'Fahrer' when 'front' then 'Beifahrer'
       when 'rear-left' then 'hinten links' when 'rear-center' then 'hinten Mitte'
       when 'rear-right' then 'hinten rechts' end,
       (regexp_match(model->>'name', ' · (Fahrer|Beifahrer|hinten links|hinten Mitte|hinten rechts)(platz)?$'))[1])
     end, model->>'name'),
   'intro', case when model->>'station_kind' = 'truck' and model->>'car_entrapment' = 'door'
     then regexp_replace(model->>'intro', 'Tür und B-Säule eingeklemmt[.]$', 'Tür und Kabinenrahmen eingeklemmt.')
     when generated_story is not null and (model->>'car_seat' like 'rear-%'
       or model->>'name' ~ ' · hinten (links|Mitte|rechts)$')
     then regexp_replace(model->>'intro', 'zwischen Sitz und Armaturenbrett eingeklemmt[.]$',
       'im Bereich der hinteren Sitzreihe am verformten Vordersitz eingeklemmt.')
     else model->>'intro' end,
   'story', case
     when generated_story is not null then concat_ws(E'\n\n', generated_story->>'story',
       'Ergänzende Fallinformation: ' || (generated_story->>'additional'))
     when current_voice is not null then current_voice->>'story'
     when static_black then coalesce(nullif(model->>'story', ''), observation)
     when category = 'black' then 'Die Person gibt im Übungsmodell keine Antwort mehr.'
     else model->>'story' end,
   'questions', case when current_voice is not null then current_voice->>'questions' when category <> 'black' then model->>'questions' end
 )) else '{}'::jsonb end;
end;
$$;

create or replace function traumasim_private.trainer(
 p_action text default 'list', p_session uuid default null, p_patient text default null, p_title text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 trainer uuid := traumasim_private.require_trainer();
 exercise public.traumasim_sessions%rowtype;
 template traumasim_private.exercise_templates%rowtype;
 template_patients jsonb;
 new_session_id uuid;
 renamed_title text;
 snapshot_time timestamptz;
 archive_time timestamptz;
 exercise_active boolean;
 selected_email text;
 recipient_account uuid;
 share_token text;
 result jsonb;
begin

 if p_action = 'shared_report' then
   if p_title is null or p_title !~ '^[0-9a-f]{64}$' then
     raise exception using errcode = '42501', message = 'Freigabe nicht verfügbar.';
   end if;
   select traumasim_private.exercise_report(s, clock_timestamp()) into result
   from traumasim_private.exercise_shares sh
   join public.traumasim_sessions s on s.id = sh.session_id
   join auth.users u on u.id = sh.recipient_id and lower(u.email) = sh.recipient_email
   where sh.token_hash = sha256(decode(p_title, 'hex')) and u.id = trainer and u.email_confirmed_at is not null;
   if not found then
     raise exception using errcode = '42501', message = 'Freigabe nicht verfügbar.';
   end if;
   return result;
 end if;

 if p_action = 'list_overview' then
   return traumasim_private.list_overview(trainer, clock_timestamp());
 end if;

 if p_action = 'list' then
   select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'expires_at', s.expires_at)
     order by s.created_at desc), '[]'::jsonb) into result
   from public.traumasim_sessions s
   where s.trainer_id = trainer and s.inactive_at is null and s.expires_at > clock_timestamp();
   return result;
 end if;

 if p_action = 'list_templates' then
   select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title)
     order by t.created_at desc), '[]'::jsonb) into result
   from traumasim_private.exercise_templates t where t.trainer_id = trainer;
   return result;
 end if;

 if (p_action in ('create', 'create_empty', 'save_template') or (p_action = 'start_template' and p_title is not null))
    and (p_title is null or length(btrim(p_title)) not between 1 and 120) then
   raise exception using errcode = '22023', message = 'Der Titel muss 1 bis 120 Zeichen enthalten.';
 end if;

 if p_action = 'start_template' then
   select t.* into template from traumasim_private.exercise_templates t
   where t.id = p_session and t.trainer_id = trainer;
   if not found then
     raise exception using errcode = '42501', message = 'Vorlage nicht verfügbar.';
   end if;
   new_session_id := gen_random_uuid();
   insert into public.traumasim_sessions (id, title, trainer_id, case_key, triage_mode)
   values (new_session_id, coalesce(btrim(p_title), template.title), trainer, case when template.case_key like 'custom-%'
     then 'custom-' || new_session_id::text else template.case_key end, template.triage_mode)
   returning * into exercise;
   insert into public.traumasim_patients (session_id, patient_key, scenario_model)
   select exercise.id, p.patient_key, p.scenario_model
   from jsonb_to_recordset(template.patients) as p(patient_key text, scenario_model jsonb);
 elsif p_action = 'create_empty' then
   new_session_id := gen_random_uuid();
   insert into public.traumasim_sessions (id, title, trainer_id, case_key)
   values (new_session_id, btrim(p_title), trainer, 'custom-' || new_session_id::text)
   returning * into exercise;
 elsif p_action = 'create' then
   insert into public.traumasim_sessions (title, trainer_id)
   values (btrim(p_title), trainer) returning * into exercise;
   insert into public.traumasim_patients (session_id, patient_key)
   select exercise.id, m.patient_key from traumasim_private.models m where m.case_key = exercise.case_key;
 else
   select s.* into exercise
   from public.traumasim_sessions s
   where s.id = p_session and s.trainer_id = trainer
   for update;
   if not found then
     raise exception using errcode = '42501', message = 'Übung nicht verfügbar oder abgelaufen';
   end if;

   snapshot_time := clock_timestamp();
   exercise_active := exercise.inactive_at is null and exercise.expires_at > snapshot_time;
   if exercise_active and p_action <> 'reset_all'
      and exercise.last_reset_day < (snapshot_time at time zone 'Europe/Berlin')::date then
     if traumasim_private.reset_due_exercise(exercise.id, snapshot_time) then
       select s.* into exercise from public.traumasim_sessions s where s.id = p_session;
     end if;
   end if;
   if p_action = 'archive_report' then
     if exercise_active then
       raise exception using errcode = '22023', message = 'Der Archivbericht ist nur bei inaktiven Übungen verfügbar.';
     end if;
     return traumasim_private.exercise_report(exercise, snapshot_time);
   end if;

   if p_action = 'share_list' then
     select coalesce(jsonb_agg(jsonb_build_object('email', sh.recipient_email, 'created_at', sh.created_at)
       order by sh.created_at desc, sh.recipient_email), '[]'::jsonb) into result
     from traumasim_private.exercise_shares sh where sh.session_id = exercise.id;
     return result;
   end if;

   if p_action in ('share_create', 'share_revoke') then
     selected_email := lower(regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g'));
     if selected_email is null or length(selected_email) not between 3 and 254
       or position('@' in selected_email) < 2 then
       raise exception using errcode = '22023', message = 'Gib eine gültige E-Mail-Adresse an.';
     end if;
     if p_action = 'share_revoke' then
       delete from traumasim_private.exercise_shares sh
       where sh.session_id = exercise.id and sh.recipient_email = selected_email;
       return jsonb_build_object('email', selected_email, 'revoked', true);
     end if;
     select (array_agg(u.id))[1] into recipient_account
     from auth.users u
     join traumasim_private.trainers t on t.email = lower(u.email)
     where t.email = selected_email and u.email_confirmed_at is not null
     having count(*) = 1;
     if not found then
       raise exception using errcode = '22023', message = 'Für diese Adresse ist kein bestätigtes Ausbilderkonto verfügbar.';
     end if;
     share_token := traumasim_private.new_share_token();
     insert into traumasim_private.exercise_shares (session_id, recipient_id, recipient_email, token_hash, created_at)
     values (exercise.id, recipient_account, selected_email, sha256(decode(share_token, 'hex')), snapshot_time)
     on conflict (session_id, recipient_email) do update
     set recipient_id = excluded.recipient_id, token_hash = excluded.token_hash, created_at = excluded.created_at;
     return jsonb_build_object('token', share_token, 'email', selected_email);
   end if;

   if p_action in ('reactivate', 'delete_exercise') then
     if exercise_active then
       raise exception using errcode = '22023', message = 'Diese Aktion ist nur bei inaktiven Übungen möglich.';
     end if;
   elsif not exercise_active then
     raise exception using errcode = '42501', message = 'Übung nicht verfügbar oder abgelaufen';
   end if;

   if p_action in ('reset', 'pause', 'resume', 'mark_triage') and not exists (
     select 1 from public.traumasim_patients p where p.session_id = exercise.id and p.patient_key = p_patient
   ) then
     raise exception using errcode = '22023', message = 'Patient gehört nicht zu dieser Übung';
   end if;
   case p_action
     when 'status' then null;
     when 'rename_exercise' then
       renamed_title := regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g');
       if renamed_title is null or length(renamed_title) not between 1 and 120 then
         raise exception using errcode = '22023', message = 'Der Titel muss 1 bis 120 Zeichen enthalten.';
       end if;
       update public.traumasim_sessions s set title = renamed_title where s.id = exercise.id
       returning s.* into exercise;
     when 'start_arrival' then
       if exercise.arrived_at is null then
         update public.traumasim_sessions s set arrived_at = snapshot_time where s.id = exercise.id
         returning s.* into exercise;
       end if;
     when 'clear_arrival' then
       update public.traumasim_sessions s set arrived_at = null where s.id = exercise.id
       returning s.* into exercise;
     when 'mark_triage' then
       update public.traumasim_patients p set first_triage_at = snapshot_time, first_triage_source = 'instructor'
       where p.session_id = exercise.id and p.patient_key = p_patient and p.first_triage_at is null;
     when 'set_triage_mode' then
       if p_title is null or p_title not in ('automatic', 'choose') then
         raise exception using errcode = '22023', message = 'Ungültige Einstellung für die Sichtung.';
       end if;
       update public.traumasim_sessions s set triage_mode = p_title where s.id = exercise.id
       returning s.* into exercise;
     when 'save_template', 'update_template' then
       select jsonb_agg(jsonb_build_object('patient_key', p.patient_key, 'scenario_model', p.scenario_model)
         order by p.patient_key)
       into template_patients
       from public.traumasim_patients p where p.session_id = exercise.id;
       if template_patients is null then
         raise exception using errcode = '22023', message = 'Für die Vorlage wird mindestens ein Patient benötigt.';
       end if;
       if p_action = 'save_template' then
         insert into traumasim_private.exercise_templates (trainer_id, title, case_key, patients, triage_mode)
         values (trainer, btrim(p_title), exercise.case_key, template_patients, exercise.triage_mode)
         on conflict (trainer_id, title) do nothing
         returning * into template;
         if not found then
           raise exception using errcode = '22023', message = 'Eine Vorlage mit diesem Namen ist bereits vorhanden.';
         end if;
       else
         if p_patient is null or p_patient !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
           raise exception using errcode = '22023', message = 'Wähle eine gültige Vorlage aus.';
         end if;
         update traumasim_private.exercise_templates t
         set case_key = exercise.case_key, patients = template_patients, triage_mode = exercise.triage_mode
         where t.id = p_patient::uuid and t.trainer_id = trainer
         returning * into template;
         if not found then
           raise exception using errcode = '42501', message = 'Vorlage nicht verfügbar.';
         end if;
       end if;
       return jsonb_build_object('id', template.id, 'title', template.title);
     when 'close', 'reactivate' then
       archive_time := case when p_action = 'close' then snapshot_time
         else coalesce(exercise.inactive_at, exercise.expires_at) end;
       update public.traumasim_patients p
       set paused_at = greatest(p.started_at, archive_time), updated_at = snapshot_time
       where p.session_id = exercise.id and p.started_at is not null and p.paused_at is null
         and traumasim_private.elapsed(p.started_at, null, p.accumulated_pause_seconds, archive_time)
           < traumasim_private.patient_duration(p.scenario_model);
       if p_action = 'close' then
         update public.traumasim_sessions s set inactive_at = archive_time where s.id = exercise.id;
         return jsonb_build_object('id', exercise.id, 'closed', true);
       end if;
       update public.traumasim_sessions s set inactive_at = null, expires_at = snapshot_time + interval '24 hours',
         last_reset_day = (snapshot_time at time zone 'Europe/Berlin')::date
       where s.id = exercise.id returning s.* into exercise;
     when 'delete_exercise' then
       delete from public.traumasim_sessions s where s.id = exercise.id;
       return jsonb_build_object('id', exercise.id, 'deleted', true);
     when 'reset', 'reset_all' then
       perform traumasim_private.reset_patient_runs(exercise.id,
         case when p_action = 'reset' then p_patient end, snapshot_time);
       if p_action = 'reset_all' then
         update public.traumasim_sessions s set arrived_at = null,
           last_reset_day = (snapshot_time at time zone 'Europe/Berlin')::date where s.id = exercise.id
         returning s.* into exercise;
       end if;
     when 'pause' then
       update public.traumasim_patients
       set paused_at = snapshot_time, updated_at = snapshot_time
       where session_id = exercise.id and patient_key = p_patient
         and started_at is not null and paused_at is null
         and traumasim_private.elapsed(started_at, paused_at, accumulated_pause_seconds, snapshot_time)
           < traumasim_private.patient_duration(scenario_model);
     when 'resume' then
       update public.traumasim_patients
       set accumulated_pause_seconds = accumulated_pause_seconds + extract(epoch from (snapshot_time - paused_at)),
           state = jsonb_set(state, '{monitor_pauses}', coalesce(state->'monitor_pauses', '[]'::jsonb)
             || jsonb_build_array(jsonb_build_object(
               'at', extract(epoch from (paused_at - started_at)) - accumulated_pause_seconds,
               'duration', extract(epoch from (snapshot_time - paused_at))
             ))),
           paused_at = null, updated_at = snapshot_time
       where session_id = exercise.id and patient_key = p_patient and paused_at is not null;
     else raise exception using errcode = '22023', message = 'Unbekannte Übungsaktion';
   end case;
 end if;

 snapshot_time := clock_timestamp();
 select jsonb_agg(jsonb_build_object(
   'id', p.patient_key,
   'identity', p.identity_profile,
   'code', traumasim_private.patient_code(exercise.id, p.patient_key, exercise.signing_key),
   'preview_code', traumasim_private.preview_code(exercise.id, p.patient_key, exercise.signing_key),
   'model', patient_model.model - 'builtin_voice_stages',
   'voice_stages', patient_model.model->'builtin_voice_stages',
   'primary_survey', traumasim_private.primary_survey(patient_model.model, p.patient_key,
     live_survey.category, live_vitals.sample, live_survey.bp),
   'station_stories', case when initial_story.payload is not null then jsonb_build_object(
     'before', initial_story.payload - 'additional',
     'after', case when patient_model.model->'progression'->>'to' is not null
       then traumasim_private.station_story(patient_model.model, p.patient_key,
         patient_model.model->'progression'->>'to') - 'additional' end,
     'reduced_responsiveness', case when patient_model.model->>'car_profile' in ('critical','red-ex','urgent-red')
       or patient_model.model->'nibpFastCycle' = 'true'::jsonb then
       traumasim_private.station_story(patient_model.model, p.patient_key, 'red', 12) - 'additional' end,
     'low_responsiveness', case when patient_model.model->>'car_profile' in ('critical','red-ex','urgent-red')
       or patient_model.model->'nibpFastCycle' = 'true'::jsonb then
       traumasim_private.station_story(patient_model.model, p.patient_key, 'red', 8) - 'additional' end,
     'additional', initial_story.payload->'additional'
   ) end,
   'custom', p.scenario_model is not null,
   'elapsed', floor(t.seconds),
   'first_contact_at', p.started_at,
   'first_triage_at', p.first_triage_at,
   'first_triage_source', p.first_triage_source,
   'first_care_at', p.first_care_at,
   'first_support_at', p.first_support_at,
   'first_finding_at', p.first_finding_at,
   'first_support_seconds', floor(extract(epoch from (p.first_support_at - exercise.arrived_at))),
   'first_finding_seconds', floor(extract(epoch from (p.first_finding_at - exercise.arrived_at))),
   'triage_decisions', traumasim_private.decision_timeline(p.id),
   'first_contact_seconds', floor(extract(epoch from (p.started_at - exercise.arrived_at))),
   'first_care_seconds', floor(extract(epoch from (p.first_care_at - exercise.arrived_at))),
   'first_triage_seconds', floor(extract(epoch from (p.first_triage_at - exercise.arrived_at))),
   'category', case when p.started_at is not null then live_survey.category end,
   'status', case when p.started_at is null then 'ready'
     when t.seconds >= limit_time.duration then 'finished' when p.paused_at is not null then 'paused' else 'running' end
 ) order by p.patient_key) into result
 from public.traumasim_patients p
 left join traumasim_private.models m on m.case_key = exercise.case_key and m.patient_key = p.patient_key
 cross join lateral (select traumasim_private.builtin_clinical_view(p.patient_key, coalesce(p.scenario_model, m.model)) as model) patient_model
 cross join lateral (select case when p.patient_key like any (array['car-%', 'truck-%', 'object-%'])
   then traumasim_private.station_story(patient_model.model, p.patient_key,
     coalesce(patient_model.model->'progression'->>'from',
       traumasim_private.patient_category(patient_model.model, p.patient_key, true, 0,
         traumasim_private.vitals(patient_model.model, 0))))
   end as payload) initial_story
 cross join lateral (select traumasim_private.patient_duration(p.scenario_model) as duration) limit_time
 cross join lateral (select least(limit_time.duration,
   traumasim_private.elapsed(p.started_at, p.paused_at, p.accumulated_pause_seconds, snapshot_time)) as seconds) t
 cross join lateral (select traumasim_private.vitals(patient_model.model, t.seconds) as sample,
   case when patient_model.model->'nibpFastCycle' = 'true'::jsonb then 180 else 300 end as bp_interval) live_vitals
 cross join lateral (select
   traumasim_private.patient_category(patient_model.model, p.patient_key, p.scenario_model is not null,
     t.seconds, live_vitals.sample) as category,
   case when t.seconds >= 70 then traumasim_private.vitals(patient_model.model,
     70 + floor((t.seconds - 70) / live_vitals.bp_interval) * live_vitals.bp_interval) end as bp
 ) live_survey
 where p.session_id = exercise.id;
 return jsonb_build_object('id', exercise.id, 'title', exercise.title, 'case', exercise.case_key,
   'expires_at', exercise.expires_at, 'patients', coalesce(result, '[]'::jsonb), 'triage_mode', exercise.triage_mode,
   'arrived_at', exercise.arrived_at, 'server_time', snapshot_time,
   'join_code', traumasim_private.exercise_code(exercise.id, exercise.case_key, exercise.signing_key));
end;
$$;

create or replace function traumasim_private.create_custom(p_scenario jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 trainer uuid := traumasim_private.require_trainer();
 exercise_id uuid := gen_random_uuid();
 title text := btrim(p_scenario->>'title');
 models jsonb := p_scenario->'patients';
 model jsonb;
 points jsonb;
 point jsonb;
 field text;
 point_index integer;
 patient_index integer := 0;
begin
 if jsonb_typeof(p_scenario) is distinct from 'object' or octet_length(p_scenario::text) > 200000
    or jsonb_typeof(p_scenario->'title') is distinct from 'string'
    or length(title) not between 1 and 120 or jsonb_typeof(models) is distinct from 'array' then
   raise exception using errcode = '22023', message = 'Der Szenarioentwurf ist ungültig.';
 end if;
 if jsonb_array_length(models) not between 1 and 30 then
   raise exception using errcode = '22023', message = 'Eine Übung benötigt 1 bis 30 Patienten.';
 end if;

 insert into public.traumasim_sessions (id, title, case_key, trainer_id)
 values (exercise_id, title, 'custom-' || exercise_id::text, trainer);
 for model in select value from jsonb_array_elements(models) loop
   patient_index := patient_index + 1;
   points := model->'points';
   if jsonb_typeof(model->'name') is distinct from 'string' or length(btrim(model->>'name')) not between 1 and 100
      or jsonb_typeof(points) is distinct from 'array' then
     raise exception using errcode = '22023', message = 'Jeder Patient benötigt einen Namen und Vitalwerte.';
   end if;
   if jsonb_array_length(points) <> 6 then
     raise exception using errcode = '22023', message = 'Die Vitalwerte benötigen sechs Zeitpunkte von Minute 0 bis 25.';
   end if;
   foreach field in array array['affected', 'black'] loop
     if model ? field and jsonb_typeof(model->field) <> 'boolean' then
       raise exception using errcode = '22023', message = 'Die Kennzeichen für unverletzt betroffene und verstorbene Personen sind ungültig.';
     end if;
   end loop;
   if model->'affected' = 'true'::jsonb and model->'black' = 'true'::jsonb then
     raise exception using errcode = '22023', message = 'Wähle für eine Person entweder unverletzt betroffen oder SK Schwarz.';
   end if;
   foreach field in array array['intro', 'story', 'questions', 'secret', 'triageReason'] loop
     if model ? field and (jsonb_typeof(model->field) <> 'string' or length(model->>field) > 2000) then
       raise exception using errcode = '22023', message = 'Patiententexte dürfen bis zu 2000 Zeichen enthalten.';
     end if;
   end loop;
   if model ? 'condition' then
     if jsonb_typeof(model->'condition') <> 'array' then
       raise exception using errcode = '22023', message = 'Der Zustand benötigt vier kurze Verlaufstexte.';
     end if;
     if jsonb_array_length(model->'condition') <> 4 or exists (
       select 1 from jsonb_array_elements(model->'condition') as stage(value)
       where jsonb_typeof(stage.value) <> 'string' or length(stage.value #>> '{}') > 2000
     ) then
       raise exception using errcode = '22023', message = 'Der Zustand benötigt vier kurze Verlaufstexte.';
     end if;
   end if;
   for point_index in 0..5 loop
     point := points->point_index;
     if point->'t' is distinct from to_jsonb(point_index * 5) then
       raise exception using errcode = '22023', message = 'Vitalwerte bitte für die Minuten 0, 5, 10, 15, 20 und 25 angeben.';
     end if;
     foreach field in array array['s','d','h','r','o','g'] loop
       if jsonb_typeof(point->field) is distinct from 'number'
          or (point->>field)::numeric not between 0 and 350 then
         raise exception using errcode = '22023', message = 'Ein Vitalwert fehlt oder liegt außerhalb des Eingabebereichs.';
       end if;
     end loop;
     if (point->>'d')::numeric > (point->>'s')::numeric then
       raise exception using errcode = '22023', message = 'Der diastolische Druck darf den systolischen Druck nicht überschreiten.';
     end if;
     if (point->>'g')::numeric <> trunc((point->>'g')::numeric) then
       raise exception using errcode = '22023', message = 'GCS muss eine ganze Zahl zwischen 3 und 15 sein.';
     end if;
     if (point->>'o')::numeric > 100 or (point->>'g')::numeric not between 3 and 15 then
       raise exception using errcode = '22023', message = 'SpO₂ muss zwischen 0 und 100, GCS zwischen 3 und 15 liegen.';
     end if;
   end loop;
   insert into public.traumasim_patients (session_id, patient_key, scenario_model)
   values (exercise_id, 'patient-' || lpad(patient_index::text, 2, '0'), jsonb_build_object(
     'name', btrim(model->>'name'), 'intro', coalesce(model->>'intro', ''),
     'story', coalesce(model->>'story', ''), 'questions', coalesce(model->>'questions', ''),
     'secret', coalesce(model->>'secret', ''), 'walkable', model->'walkable' = 'true'::jsonb,
     'points', points, 'condition', model->'condition', 'triageReason', model->>'triageReason',
     'affected', coalesce(model->'affected' = 'true'::jsonb, false),
     'black', coalesce(model->'black' = 'true'::jsonb, false),
     'nibpFastCycle', coalesce(model->'nibpFastCycle' = 'true'::jsonb, false)
   ));
 end loop;
 return traumasim_private.trainer('status', exercise_id);
end;
$$;

create or replace function traumasim_private.book_car(p_config jsonb, p_session uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 trainer uuid := traumasim_private.require_trainer();
 exercise public.traumasim_sessions%rowtype;
 station_kind text := case when p_config ? 'kind' then p_config->>'kind' else 'car' end;
 station_prefix text := station_kind || '-';
 station_name text;
 seats text[];
 seat_names text[] := array['Fahrerplatz','Beifahrerplatz','hinten links','hinten Mitte','hinten rechts'];
 occupants jsonb := p_config->'occupants';
 vehicle text := nullif(btrim(p_config->>'vehicle'), '');
 vehicle_description text := case when station_kind in ('car', 'truck')
   then nullif(btrim(p_config->>'vehicle_description'), '') end;
 existing_vehicle_description text;
 object_type text := p_config->>'object_type';
 object_position text := p_config->>'object_position';
 object_name text;
 object_location text;
 person jsonb;
 car_no integer;
 person_no bigint;
 last_person_no bigint := 0;
 last_booked_person_no bigint;
 car_label text;
 person_label text;
 seat_name text;
 profile text;
 transition_minute integer;
 progression jsonb;
 entrapment text;
 location_description text;
 station_patient_key text;
 injury text;
 points jsonb;
 edit_car boolean := coalesce(p_config ? 'car_number', false);
 edit_version integer;
 existing_count integer := 0;
 has_started boolean;
 retain_person boolean;
 patient_model jsonb;
begin
 if jsonb_typeof(p_config) is distinct from 'object'
    or octet_length(p_config::text) > 12000
    or length(vehicle) > 200
    or jsonb_typeof(occupants) is distinct from 'array' then
   raise exception using errcode = '22023', message = 'Die Stationskonfiguration ist ungültig.';
 end if;
 case station_kind
   when 'car' then
     station_name := 'Pkw';
     seats := array['driver','front','rear-left','rear-center','rear-right'];
   when 'truck' then
     station_name := 'Lkw';
     seats := array['driver','front'];
   when 'object' then
     station_name := 'Einklemmung';
     seats := array['patient'];
     seat_names := array['Einklemmung'];
     object_name := case object_type
       when 'beam' then 'einem Betonträger'
       when 'skip' then 'einer Mulde'
       when 'car' then 'einem Pkw'
       when 'car-bike' then 'einem Pkw'
       when 'truck' then 'einem Lkw'
       when 'bus' then 'einem Bus'
       when 'machine' then 'einer Maschine'
     end;
     object_location := case object_position
       when 'under' then 'unter ' || object_name
         || case when object_type = 'car-bike' then ' neben einem Fahrrad' else '' end
       when 'between' then 'zwischen ' || object_name
         || case when object_type = 'car-bike' then ' und einem Fahrrad' else ' und einem Hindernis' end
     end;
     if object_location is null then
       raise exception using errcode = '22023', message = 'Wähle ein Objekt und die Lage der Einklemmung.';
     end if;
   else
     raise exception using errcode = '22023', message = 'Die Stationsart ist ungültig.';
 end case;
 if station_kind in ('car', 'truck') and (jsonb_typeof(p_config->'vehicle_description') not in ('string', 'null')
    or length(vehicle_description) > 120) then
   raise exception using errcode = '22023', message = 'Die Fahrzeugbeschreibung darf bis zu 120 Zeichen enthalten.';
 end if;
 if jsonb_array_length(occupants) not between 1 and cardinality(seats) then
   raise exception using errcode = '22023', message = case station_kind
     when 'car' then 'Wähle mindestens einen und höchstens fünf besetzte Sitzplätze.'
     when 'truck' then 'Wähle mindestens einen und höchstens zwei besetzte Sitzplätze.'
     else 'Eine Einklemmung an einem Objekt benötigt genau einen Patienten.'
   end;
 end if;
 if (select count(distinct item->>'seat') from jsonb_array_elements(occupants) item) <> jsonb_array_length(occupants) then
   raise exception using errcode = '22023', message = 'Jeder Sitzplatz darf nur einmal besetzt sein.';
 end if;
 if edit_car and (p_session is null or coalesce(p_config->>'car_number', '') !~ '^[1-9][0-9]?$'
    or coalesce(p_config->>'edit_version', '') !~ '^[0-9]{1,9}$') then
   raise exception using errcode = '22023', message = 'Die Stationsauswahl ist ungültig.';
 end if;

 if p_session is null then
   exercise.id := gen_random_uuid();
   insert into public.traumasim_sessions (id, title, case_key, trainer_id)
   values (exercise.id, case when station_kind = 'object' then 'Einklemmung an einem Objekt'
     else station_name || '-Lage' end, 'custom-' || exercise.id::text, trainer);
 else
   select s.* into exercise from public.traumasim_sessions s
   where s.id = p_session and s.trainer_id = trainer and s.inactive_at is null
     and s.expires_at > clock_timestamp() for update;
   if not found or exercise.expires_at <= clock_timestamp() then
     raise exception using errcode = '42501', message = 'Übung nicht verfügbar oder abgelaufen';
   end if;
 end if;

 if edit_car then
   car_no := (p_config->>'car_number')::integer;
   select count(*), bool_or(p.started_at is not null),
          max(coalesce((p.scenario_model->>'car_edit_version')::integer, 0)),
          max(greatest((p.scenario_model->>'car_patient_number')::bigint,
                       (p.scenario_model->>'car_patient_sequence')::bigint)),
          max(p.scenario_model->>'car_vehicle_description')
   into existing_count, has_started, edit_version, last_person_no, existing_vehicle_description
   from public.traumasim_patients p
   where p.session_id = exercise.id and p.patient_key like station_prefix || '%'
     and (p.scenario_model->>'car_number')::integer = car_no;
   if existing_count = 0 then
     raise exception using errcode = '22023', message = 'Die Station wurde in dieser Übung nicht gefunden.';
   end if;
   if has_started then
     raise exception using errcode = '22023', message = 'Setze die gestarteten Patienten dieser Station zuerst zurück.';
   end if;
   if edit_version <> (p_config->>'edit_version')::integer then
     raise exception using errcode = '40001', message = 'Die Station wurde zwischenzeitlich bearbeitet. Öffne die Bearbeitung erneut.';
   end if;
   -- Older clients only submit the Lage field when editing.
   if station_kind in ('car', 'truck') and not (p_config ? 'vehicle_description') then
     vehicle_description := existing_vehicle_description;
   end if;
   if (select count(item->>'patient_number') <> count(distinct item->>'patient_number')
       from jsonb_array_elements(occupants) item) then
     raise exception using errcode = '22023', message = 'Jeder vorhandene Insasse darf nur einmal ausgewählt werden.';
   end if;
   -- Keep the highest assigned number on every remaining occupant so deleted QR links stay invalid.
   select last_person_no + count(*) into last_booked_person_no
   from jsonb_array_elements(occupants) item where item->>'patient_number' is null;
   edit_version := edit_version + 1;
 else
   edit_version := 0;
   last_booked_person_no := jsonb_array_length(occupants);
   select coalesce(max((p.scenario_model->>'car_number')::integer), 0) + 1 into car_no
   from public.traumasim_patients p where p.session_id = exercise.id and p.patient_key like station_prefix || '%';
 end if;
 if (select count(*) from public.traumasim_patients p where p.session_id = exercise.id)
    - existing_count + jsonb_array_length(occupants) > 30 then
   raise exception using errcode = '22023', message = 'Eine Übung unterstützt insgesamt bis zu 30 Patienten.';
 end if;
 car_label := lpad(car_no::text, 2, '0');

 if edit_car then
   delete from public.traumasim_patients p
   where p.session_id = exercise.id and p.patient_key like station_prefix || '%'
     and (p.scenario_model->>'car_number')::integer = car_no
     and not exists (select 1 from jsonb_array_elements(occupants) item
                     where item->>'patient_number' = p.scenario_model->>'car_patient_number');
 end if;

 for person in select value from jsonb_array_elements(occupants)
   order by array_position(seats, value->>'seat') loop
   seat_name := seat_names[array_position(seats, person->>'seat')];
   profile := person->>'profile';
   if station_kind = 'object' then
     entrapment := case person->>'entrapment'
       when 'left-arm' then 'mit dem linken Arm'
       when 'right-arm' then 'mit dem rechten Arm'
       when 'both-arms' then 'mit beiden Armen'
       when 'left-leg' then 'mit dem linken Bein'
       when 'right-leg' then 'mit dem rechten Bein'
       when 'both-legs' then 'mit beiden Beinen'
     end;
     location_description := format('Die Person ist %s %s eingeklemmt.', entrapment, object_location);
   else
     entrapment := case person->>'entrapment'
       when 'none' then 'frei zugänglich, keine Einklemmung'
       when 'enclosed' then 'eingeschlossen, Ausstieg versperrt'
       when 'door' then 'im Bereich von Tür und B-Säule eingeklemmt'
       when 'footwell' then 'mit einem Bein im deformierten Fußraum eingeklemmt'
       when 'dashboard' then 'zwischen Sitz und Armaturenbrett eingeklemmt'
       when 'roof' then 'im Bereich von Dach und Sitz eingeklemmt'
     end;
     location_description := format('Sitzplatz %s, %s.', seat_name, entrapment);
   end if;
   if seat_name is null or profile is null or profile not in ('affected','black','minor','urgent','critical','green-yellow','urgent-red','red-ex')
      or entrapment is null or length(coalesce(person->>'injury', '')) > 400 then
     raise exception using errcode = '22023', message = 'Sitzplatz, Verletzungsprofil oder Befreiungslage sind ungültig.';
   end if;
   progression := null;
   if profile in ('green-yellow','urgent-red','red-ex') then
     if coalesce(person->>'transition_minute', '') !~ '^([1-9]|[1-3][0-9]|4[0-4])$' then
       raise exception using errcode = '22023', message = 'Der Wechsel muss zwischen Minute 1 und 44 liegen.';
     end if;
     transition_minute := (person->>'transition_minute')::integer;
     progression := jsonb_build_object('at_seconds', transition_minute * 60,
       'from', case profile when 'green-yellow' then 'green' when 'urgent-red' then 'yellow' else 'red' end,
       'to', case profile when 'green-yellow' then 'yellow' when 'urgent-red' then 'red' else 'black' end);
   end if;
   injury := coalesce(nullif(btrim(person->>'injury'), ''), case profile
     when 'affected' then 'Keine Verletzung in dieser Übungsrolle. Die Person ist aufgewühlt.'
     when 'black' then 'Die Person reagiert nicht auf Ansprache.'
     when 'minor' then 'Die Person ist orientiert und klagt über eine schmerzhafte Prellung.'
     when 'urgent' then 'Die Person klagt über starke Schmerzen an einer Extremität. Verdacht auf eine Fraktur.'
     when 'urgent-red' then 'Die Person ist zunächst orientiert und klagt über Schmerzen nach einem Anprall.'
     when 'green-yellow' then 'Beim Aufprall ist mein Unterschenkel gegen den Sitz vor mir gestoßen. Ein paar Schritte gingen noch, aber es tut weh.'
     else 'Die Person ist blass, antwortet verzögert und wirkt zunehmend benommen.'
   end);

   if progression is not null then
     select jsonb_agg(jsonb_build_object('t', minute, 's', systolic, 'd', diastolic,
       'h', pulse, 'r', breaths, 'o', saturation, 'g', gcs) order by minute)
     into points from (values
       ('green-yellow', 0, 123, 78, 84, 17, 99, 15),
       ('green-yellow', 5, 127, 80, 100, 21, 99, 15),
       ('green-yellow', 10, 128, 80, 104, 22, 99, 15),
       ('green-yellow', 15, 130, 82, 107, 23, 98, 15),
       ('green-yellow', 20, 130, 82, 109, 23, 98, 15),
       ('green-yellow', 25, 130, 82, 110, 24, 98, 15),
       ('urgent-red', 0, 128, 78, 88, 18, 99, 15),
       ('urgent-red', 5, 100, 65, 120, 26, 97, 15),
       ('urgent-red', 10, 89, 55, 128, 30, 95, 14),
       ('urgent-red', 15, 81, 51, 136, 32, 94, 13),
       ('urgent-red', 20, 75, 46, 141, 33, 93, 12),
       ('urgent-red', 25, 68, 42, 146, 34, 92, 11),
       ('red-ex', 0, 92, 59, 126, 28, 95, 13),
       ('red-ex', 5, 78, 49, 136, 32, 94, 12),
       ('red-ex', 10, 65, 40, 146, 34, 92, 10),
       ('red-ex', 15, 55, 35, 150, 28, 90, 8),
       ('red-ex', 20, 45, 30, 108, 14, 86, 6),
       ('red-ex', 25, 42, 28, 48, 6, 80, 4)
     ) as sample(template, minute, systolic, diastolic, pulse, breaths, saturation, gcs)
     where template = profile;
   elsif profile = 'critical' then
     select jsonb_agg(jsonb_build_object('t', minute,'s', systolic,'d', diastolic,
       'h', pulse,'r', breaths,'o', saturation,'g', gcs) order by minute)
     into points from (values
       (0, 94, 62, 122, 26, 98, 14), (5, 90, 58, 127, 28, 98, 14),
       (10, 86, 54, 131, 29, 97, 13), (15, 83, 52, 134, 30, 97, 13),
       (20, 80, 51, 136, 30, 96, 12), (25, 78, 49, 138, 31, 96, 12)
     ) as sample(minute,systolic,diastolic,pulse,breaths,saturation,gcs);
   elsif profile = 'black' then
     select jsonb_agg(jsonb_build_object('t', minute, 's', 0, 'd', 0, 'h', 0, 'r', 0, 'o', 0, 'g', 3)
       order by minute)
     into points from generate_series(0, 25, 5) minute;
   else
     select jsonb_agg(jsonb_build_object('t', minute, 's', 125, 'd', 80,
       'h', case when profile = 'urgent' then 103 else 86 end,
       'r', case when profile = 'urgent' then 22 else 17 end,
       'o', 98, 'g', 15) order by minute)
     into points from generate_series(0, 25, 5) minute;
   end if;

   retain_person := edit_car and person->>'patient_number' is not null;
   if retain_person then
     if person->>'patient_number' !~ '^[1-9][0-9]{0,9}$' then
       raise exception using errcode = '22023', message = 'Die Patientennummer ist ungültig.';
     end if;
     person_no := (person->>'patient_number')::bigint;
   else
     last_person_no := last_person_no + 1;
     person_no := last_person_no;
   end if;
   person_label := lpad(person_no::text, greatest(2, length(person_no::text)), '0');
   station_patient_key := station_prefix || car_label || '-' || person_label;
   patient_model := jsonb_build_object(
     'name', format('%s %s · Patient %s', station_name, car_label, person_label)
       || case when station_kind = 'object' then '' else ' · ' || seat_name end,
     'intro', concat_ws(' ', case when vehicle_description is not null then
       format('Fahrzeug: %s. Lage: %s.', rtrim(vehicle_description, '.'), coalesce(rtrim(vehicle, '.'), 'Vor Ort erkunden'))
       when vehicle is not null then rtrim(vehicle, '.') || '.'
       when station_kind <> 'object' then 'Fahrzeuglage vor Ort erkunden.' end, location_description),
     'story', injury,
     'questions', '',
     'secret', case when station_kind = 'object' then format('%s %s · %s %s', station_name, car_label, location_description, injury)
       else format('%s %s · %s · %s. %s', station_name, car_label, seat_name, entrapment, injury) end,
     'car_number', car_no, 'car_patient_number', person_no, 'car_patient_sequence', last_booked_person_no,
     'car_vehicle', vehicle,
     'car_seat', person->>'seat', 'car_profile', profile, 'car_entrapment', person->>'entrapment',
     'car_injury', nullif(btrim(person->>'injury'), ''), 'car_edit_version', edit_version,
     'affected', profile = 'affected', 'black', profile = 'black', 'walkable', profile in ('affected','minor'),
     'nibpFastCycle', profile in ('critical','urgent-red','red-ex'),
     'progression', progression, 'points', points
   );
   if profile = 'red-ex' then
     patient_model := patient_model || jsonb_build_object('terminal_curve', true);
   end if;
   if station_kind <> 'car' then
     patient_model := patient_model || jsonb_build_object('station_kind', station_kind);
   end if;
   if station_kind = 'object' then
     patient_model := patient_model || jsonb_build_object('object_type', object_type, 'object_position', object_position);
   elsif vehicle_description is not null then
     patient_model := patient_model || jsonb_build_object('car_vehicle_description', vehicle_description);
   end if;
   if retain_person then
     update public.traumasim_patients p
     set scenario_model = patient_model, updated_at = clock_timestamp()
     where p.session_id = exercise.id and p.patient_key = station_patient_key
       and (p.scenario_model->>'car_number')::integer = car_no;
     if not found then
       raise exception using errcode = '22023', message = 'Eine Person wurde an dieser Station nicht gefunden.';
     end if;
   else
     insert into public.traumasim_patients (session_id, patient_key, scenario_model)
     values (exercise.id, station_patient_key, patient_model);
   end if;
 end loop;
 return traumasim_private.trainer('status', exercise.id);
end;
$$;

revoke all on function traumasim_private.builtin_clinical_view(text,jsonb) from public, anon, authenticated;
revoke all on function traumasim_private.station_story(jsonb,text,text,integer) from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
