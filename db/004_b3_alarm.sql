-- Allow THY without changing authentication, media validation or existing cases.
do $migration$
declare
  source text := pg_get_functiondef('moinsim_b3.manage(text,jsonb)'::regprocedure);
  old_fragment text := $old$'keyword','THK','engine','05-HLF-1'$old$;
  new_fragment text := $new$'keyword',case when coalesce(d->>'keyword',item.body->>'keyword')='THY' then 'THY' else 'THK' end,'engine','05-HLF-1'$new$;
begin
  if position(old_fragment in source)=0 then
    raise exception 'Unexpected B3 save function. Check keyword handling.';
  end if;
  execute replace(source,old_fragment,new_fragment);
end
$migration$;
