-- Edit and delete mix batches atomically; functions run as invoker and enforce row ownership via RLS.
create or replace function public.update_mix_batch(p_batch_id uuid,p_mix_date date,p_output_product_id uuid,p_total_quantity numeric,p_currency text,p_notes text,p_items jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare v_user uuid:=auth.uid(); v_sum numeric(18,3); v_cost numeric(18,4); v_item jsonb; v_product uuid; v_qty numeric(18,3); v_unit_cost numeric(18,4);
begin
 if v_user is null then raise exception 'يجب تسجيل الدخول.'; end if;
 perform 1 from public.mix_batches where id=p_batch_id and user_id=v_user for update;
 if not found then raise exception 'الخلطة غير موجودة أو لا تملك صلاحية تعديلها.'; end if;
 if p_total_quantity is null or p_total_quantity<=0 or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'بيانات الخلطة غير مكتملة.'; end if;
 if not exists(select 1 from public.products where id=p_output_product_id and user_id=v_user) then raise exception 'صنف الناتج غير موجود.'; end if;
 select coalesce(sum((x->>'quantity')::numeric),0) into v_sum from jsonb_array_elements(p_items) x;
 if round(v_sum,3)<>round(p_total_quantity,3) then raise exception 'يجب أن يساوي وزن الناتج مجموع أوزان المكونات.'; end if;
 for v_item in select value from jsonb_array_elements(p_items) loop
  v_product:=(v_item->>'product_id')::uuid; v_qty:=(v_item->>'quantity')::numeric; v_unit_cost:=coalesce((v_item->>'unit_cost')::numeric,0);
  if v_product=p_output_product_id or v_qty<=0 or v_unit_cost<0 or not exists(select 1 from public.products where id=v_product and user_id=v_user) then raise exception 'يوجد مكوّن غير صالح في الخلطة.'; end if;
  if (select count(*) from jsonb_array_elements(p_items) z where z->>'product_id'=v_product::text)>1 then raise exception 'لا تكرر الصنف نفسه في أكثر من سطر.'; end if;
 end loop;
 select coalesce(sum((x->>'quantity')::numeric*coalesce((x->>'unit_cost')::numeric,0)),0) into v_cost from jsonb_array_elements(p_items) x;
 update public.mix_batches set mix_date=coalesce(p_mix_date,current_date),output_product_id=p_output_product_id,total_quantity=p_total_quantity,total_cost=v_cost,currency=p_currency,notes=nullif(btrim(p_notes),'') where id=p_batch_id and user_id=v_user;
 delete from public.mix_batch_items where batch_id=p_batch_id and user_id=v_user;
 insert into public.mix_batch_items(batch_id,product_id,quantity,unit_cost,total_cost,user_id)
 select p_batch_id,(x->>'product_id')::uuid,(x->>'quantity')::numeric,coalesce((x->>'unit_cost')::numeric,0),(x->>'quantity')::numeric*coalesce((x->>'unit_cost')::numeric,0),v_user from jsonb_array_elements(p_items) x;
 return p_batch_id;
end; $$;
create or replace function public.delete_mix_batch(p_batch_id uuid)
returns void language plpgsql set search_path = '' as $$
declare v_user uuid:=auth.uid();
begin
 if v_user is null then raise exception 'يجب تسجيل الدخول.'; end if;
 delete from public.mix_batches where id=p_batch_id and user_id=v_user;
 if not found then raise exception 'الخلطة غير موجودة أو لا تملك صلاحية حذفها.'; end if;
end; $$;
revoke all on function public.update_mix_batch(uuid,date,uuid,numeric,text,text,jsonb) from public,anon;
revoke all on function public.delete_mix_batch(uuid) from public,anon;
grant execute on function public.update_mix_batch(uuid,date,uuid,numeric,text,text,jsonb) to authenticated;
grant execute on function public.delete_mix_batch(uuid) to authenticated;
