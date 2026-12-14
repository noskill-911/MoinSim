-- Phase assignments live with the corresponding case revision. Existing releases
-- remain immutable. No content or access roles are changed during installation.
CREATE OR REPLACE FUNCTION moinsim_b3.edit_case(p_action text, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 v_no integer:=(p->>'no')::int; item moinsim_b3.cases; work moinsim_b3.drafts;
 d jsonb; fb jsonb; ref text; next_rev int;
 source_rev int; previous jsonb; links jsonb; link record; decision text;
 view_no int; pos int; prior_pos int; idx int; old_q text; new_q text; fits boolean;
begin
 if v_no is null or v_no not between 1 and 999 then raise exception 'Lagennummer prüfen.'; end if;
 -- Also serialize a new case which does not yet have a row to lock.
 perform pg_advisory_xact_lock(30524,v_no);
 select * into item from moinsim_b3.cases where no=v_no for update;
 select * into work from moinsim_b3.drafts where no=v_no for update;
 if coalesce(item.rev,0) is distinct from (p->>'rev')::integer or work.token::text is distinct from (p->>'token') then
    raise exception 'Stand wurde geändert. Bitte neu laden.';
 end if;
 next_rev:=coalesce(item.rev,0)+1;
 if p_action='publish' and item.no is not null and p->'published'='false'::jsonb then
   update moinsim_b3.cases set published=false where no=v_no;
   insert into moinsim_b3.release_limits(no,withdrawn_through) values(v_no,item.rev)
     on conflict(no) do update set withdrawn_through=excluded.withdrawn_through;
   if work.no is not null then update moinsim_b3.drafts set token=gen_random_uuid() where no=v_no;end if;
   return '{"ok":true}';
 elsif p_action='discard' and work.no is not null then
   delete from moinsim_b3.phase_images where case_no=v_no and revision=next_rev;
   delete from moinsim_b3.drafts where no=v_no;
   return '{"ok":true}';
 elsif p_action='restore' then
   select body,feedback into d,fb from moinsim_b3.history where no=v_no and rev=(p->>'source')::int;
   if not found then raise exception 'Diese frühere Fassung ist nicht verfügbar.';end if;
 elsif p_action='save' then
    d:=p->'body';fb:=p->'feedback';
    if not coalesce(jsonb_typeof(d)='object' and d->>'group' in ('th','tactic') and jsonb_typeof(fb->'guide')='array' and jsonb_array_length(fb->'guide')=8 and jsonb_typeof(fb->'points')='array'
    and length(btrim(d->>'title'))>0 and length(btrim(d->>'info'))>0 and jsonb_typeof(d->'media')='array' and jsonb_array_length(d->'media') between 2 and 4 and jsonb_array_length(d->'captions')=jsonb_array_length(d->'media')
    and jsonb_array_length(d->'nums')=jsonb_array_length(d->'media') and octet_length(d::text)+octet_length(fb::text)<100000,false) then raise exception 'Lage unvollständig.';end if;
    for ref in select jsonb_array_elements_text(d->'media') loop
     if not exists(select 1 from moinsim_b3.files where id=ref and not archive and kind like 'image/%') then raise exception 'Bild fehlt.';end if;
    end loop;
    if d->>'video' is not null and not exists(select 1 from moinsim_b3.files where id=d->>'video' and kind='video/mp4') then raise exception 'Video fehlt.';end if;
    d:=(d-'pdf')||jsonb_build_object('n',v_no,'no',case when v_no<10 then '0'||v_no else v_no::text end,'keyword',case when coalesce(d->>'keyword',item.body->>'keyword')='THY' then 'THY' else 'THK' end,'engine','05-HLF-1');
    if coalesce(work.body,item.body) ? 'patients' and not d ? 'patients' then
      d:=d||jsonb_build_object('patients',coalesce(work.body,item.body)->'patients');
    end if;
    perform moinsim_b3.check_people(v_no,d);
 else raise exception 'Bitte die Lage im Editor prüfen und erneut freigeben.';end if;
 -- Drafts occupy the next revision. Snapshot the links before replacing them.
 -- A restored draft must use the historical links, never the current ones.
 source_rev:=case when p_action='restore' then (p->>'source')::int
                  when work.no is not null then next_rev else item.rev end;
 previous:=case when p_action='restore' then d else coalesce(work.body,item.body) end;
 links:=moinsim_b3.phase_manifest(v_no,source_rev);
 delete from moinsim_b3.phase_images where case_no=v_no and revision=next_rev;
 for link in select * from jsonb_each(links) loop
   decision:=case when p_action='save' then coalesce(p->'imageDecisions'->>link.key,'auto') else 'auto' end;
   if decision='remove' then continue; end if;
   if p_action='save' then
     fits:=d->>'group'='th' and not d ? 'phase';
     if link.key='medic' then fits:=fits and coalesce(btrim(d->>'medic'),'')<>''; end if;
     if link.key like 'view:%' or link.key like 'finding:%' then
       view_no:=split_part(link.key,':',2)::int;
       select min(i)::int-1 into prior_pos from jsonb_array_elements(previous->'nums') with ordinality a(v,i) where v=to_jsonb(view_no);
       select case when count(*)=1 then min(i)::int-1 end into pos from jsonb_array_elements(d->'nums') with ordinality a(v,i) where v=to_jsonb(view_no);
       fits:=fits and pos is not null and (decision='keep' or previous->'media'->prior_pos=d->'media'->pos);
       if link.key like 'finding:%' then
         idx:=split_part(link.key,':',3)::int;
         select v->>0 into old_q from jsonb_array_elements(previous->'findings') with ordinality a(v,i)
           where coalesce(v->2,previous->'nums'->-1)=to_jsonb(view_no) order by i offset idx limit 1;
         select v->>0 into new_q from jsonb_array_elements(d->'findings') with ordinality a(v,i)
           where coalesce(v->2,d->'nums'->-1)=to_jsonb(view_no) order by i offset idx limit 1;
         fits:=fits and new_q is not null and (decision='keep' or old_q=new_q);
       end if;
     elsif link.key<>'trip' then
       fits:=fits and (decision='keep' or previous->'media'->0=d->'media'->0);
     end if;
     if fits is not true then
       raise exception 'Phasenbild „%“ passt nicht mehr eindeutig. Bildposition und Frage prüfen, Zuordnung bestätigen oder für die neue Fassung entfernen.',link.value->>'label';
     end if;
   end if;
   insert into moinsim_b3.phase_images(case_no,revision,slot,asset,label,reveal)
     values(v_no,next_rev,link.key,link.value->>'file',link.value->>'label',(link.value->>'reveal')::boolean);
 end loop;
 if p_action='save' and p->'published'='true'::jsonb then
   if item.no is not null then
     insert into moinsim_b3.history(no,rev,body,feedback,modified) values(v_no,item.rev,item.body,item.feedback,item.modified);
     update moinsim_b3.cases set rev=next_rev,body=d,feedback=fb,published=true,modified=now() where no=v_no;
   else
     insert into moinsim_b3.cases(no,body,feedback,published) values(v_no,d,fb,true);
   end if;
   delete from moinsim_b3.drafts where no=v_no;
 else
   insert into moinsim_b3.drafts(no,body,feedback,review) values(v_no,d,fb,p_action='save' and coalesce(p->'review'='true'::jsonb,false))
    on conflict(no) do update set token=excluded.token,body=excluded.body,feedback=excluded.feedback,review=excluded.review,modified=excluded.modified;
 end if;
 return jsonb_build_object('ok',true,'rev',next_rev);
end $function$
;
