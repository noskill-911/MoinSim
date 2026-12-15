-- Read-only. No payloads, accounts or protected filenames in test output.
with media as (
 select f.*,r.origin,r.rights,d.digest as output,d.bytes as output_size
 from moinsim_b3.files f left join moinsim_b3.media_review r on r.source_hash=f.digest
 left join moinsim_b3.display_copy d on d.enabled and d.source_hash=f.digest
 where f.kind like 'image/%' or f.kind like 'video/%' or f.archive
), checks as (
 select *,
  moinsim_b3.read_part(id,0,archive) head,
  moinsim_b3.read_part(id,ceil(coalesce(output_size,bytes)/600000.0)::integer,archive) excess
 from media
), issues as (
 select 'Fehlender Nachweis' problem from checks where not archive and coalesce(origin,'unknown')='unknown'
 union all select 'Archiv ohne Berechtigung erreichbar' from checks where archive and moinsim_b3.read_part(id,0,false) is not null
 union all select 'Gesperrtes Medium erreichbar' from checks where rights='hold' and head is not null
 union all select 'Falsche Prüfsumme oder fehlender Inhalt' from checks where rights is distinct from 'hold'
   and ((head->>'hash') is distinct from coalesce(output,digest) or coalesce(length(head->>'data'),0)=0)
 union all select 'Herkunft nicht weitergegeben' from checks where not archive and rights is distinct from 'hold' and head->>'origin' is distinct from coalesce(origin,'unknown')
 union all select 'Überzähliger Teil' from checks where excess is not null
 union all select 'Öffentlicher Zugriff auf Nachweise' where has_function_privilege('anon','moinsim_b3.media_report()','execute')
   or has_table_privilege('authenticated','moinsim_b3.media_review','select')
)
select problem,count(*) from issues group by problem;
