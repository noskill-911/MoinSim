-- Two transparent rows belong to the same briefing photograph.
alter table moinsim_b3.phase_images drop constraint phase_images_slot_check,
  add constraint phase_images_slot_check check (
    slot ~ '^(view:[0-9]+|finding:[0-9]+:[0-9]+|medic|handover|trip|work(:front|:back)?)$'
  );
