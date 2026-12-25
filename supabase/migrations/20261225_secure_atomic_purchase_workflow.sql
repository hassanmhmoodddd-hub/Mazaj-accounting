alter table public.purchase_items add column if not exists unit text;

create or replace function public.create_purchase_atomic(p_supplier_id uuid,p_invoice_date date,p_invoice_no text,p_currency text,p_items jsonb,p_paid numeric default 0)
returns uuid language plpgsql security invoker set search_path=''
as $$
declare v_user uuid:=auth.uid(); v_purchase_id uuid; v_total numeric(18,2); v_item record; v_payment_id uuid;
begin
 if v_user is null then raise exception 'يجب تسجيل الدخول أولاً'; end if;
 if p_currency not in ('SYP','USD') then raise exception 'العملة غير صحيحة'; end if;
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'أضف صنفاً واحداً على الأقل'; end if;
 if p_paid is null or p_paid<0 then raise exception 'قيمة الدفعة غير صحيحة'; end if;
 if not exists(select 1 from public.suppliers s where s.id=p_supplier_id and s.user_id=v_user) then raise exception 'المورد غير موجود أو لا تملك صلاحية استخدامه'; end if;
 select round(coalesce(sum((x->>'total')::numeric),0),2) into v_total from jsonb_array_elements(p_items) x;
 if v_total<=0 or p_paid>v_total then raise exception 'إجمالي الفاتورة أو الدفعة غير صحيح'; end if;
 if p_invoice_no is not null and btrim(p_invoice_no)<>'' and exists(select 1 from public.purchases p where p.user_id=v_user and p.supplier_id=p_supplier_id and p.invoice_no=btrim(p_invoice_no)) then raise exception 'رقم الفاتورة مسجل مسبقاً لهذا المورد'; end if;
 insert into public.purchases(user_id,supplier_id,invoice_date,invoice_no,currency,total) values(v_user,p_supplier_id,coalesce(p_invoice_date,current_date),nullif(btrim(p_invoice_no),''),p_currency,v_total) returning id into v_purchase_id;
 for v_item in select * from jsonb_to_recordset(p_items) as x(product_id uuid,quantity numeric,unit_price numeric,total numeric,unit text) loop
  if v_item.product_id is null or v_item.quantity is null or v_item.quantity<=0 or v_item.unit_price is null or v_item.unit_price<0 or v_item.total is null or v_item.total<0 then raise exception 'بيانات أحد أصناف الفاتورة غير صحيحة'; end if;
  if not exists(select 1 from public.products p where p.id=v_item.product_id and p.user_id=v_user) then raise exception 'أحد الأصناف غير موجود أو لا تملك صلاحية استخدامه'; end if;
  insert into public.purchase_items(user_id,purchase_id,product_id,quantity,unit_price,total,unit) values(v_user,v_purchase_id,v_item.product_id,v_item.quantity,v_item.unit_price,v_item.total,v_item.unit);
 end loop;
 if p_paid>0 then
  insert into public.supplier_payments(user_id,supplier_id,amount,payment_date,notes,currency) values(v_user,p_supplier_id,p_paid,coalesce(p_invoice_date,current_date),'دفعة على فاتورة '||coalesce(nullif(btrim(p_invoice_no),''),v_purchase_id::text),p_currency) returning id into v_payment_id;
  insert into public.supplier_payment_allocations(user_id,payment_id,invoice_id,amount) values(v_user,v_payment_id,v_purchase_id,p_paid);
 end if;
 return v_purchase_id;
end; $$;

create or replace function public.update_purchase_atomic(p_purchase_id uuid,p_supplier_id uuid,p_invoice_date date,p_invoice_no text,p_currency text,p_items jsonb)
returns uuid language plpgsql security invoker set search_path=''
as $$
declare v_user uuid:=auth.uid(); v_total numeric(18,2); v_allocated numeric(18,2); v_item record;
begin
 if v_user is null then raise exception 'يجب تسجيل الدخول أولاً'; end if;
 if p_currency not in ('SYP','USD') then raise exception 'العملة غير صحيحة'; end if;
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'أضف صنفاً واحداً على الأقل'; end if;
 perform 1 from public.purchases where id=p_purchase_id and user_id=v_user for update;
 if not found then raise exception 'الفاتورة غير موجودة أو لا تملك صلاحية تعديلها'; end if;
 if exists(select 1 from public.purchase_items where purchase_id=p_purchase_id and user_id=v_user and included_in_opening) then raise exception 'هذه الفاتورة مرتبطة برصيد افتتاحي؛ لا يمكن تعديلها حتى لا يتغير جردك السابق'; end if;
 if not exists(select 1 from public.suppliers s where s.id=p_supplier_id and s.user_id=v_user) then raise exception 'المورد غير موجود أو لا تملك صلاحية استخدامه'; end if;
 select round(coalesce(sum(a.amount),0),2) into v_allocated from public.supplier_payment_allocations a join public.supplier_payments sp on sp.id=a.payment_id where a.invoice_id=p_purchase_id and a.user_id=v_user;
 select round(coalesce(sum((x->>'total')::numeric),0),2) into v_total from jsonb_array_elements(p_items) x;
 if v_total<=0 or v_allocated>v_total then raise exception 'لا يمكن تخفيض إجمالي الفاتورة عن الدفعات المخصصة لها (%).',v_allocated; end if;
 if exists(select 1 from public.supplier_payment_allocations a join public.supplier_payments sp on sp.id=a.payment_id where a.invoice_id=p_purchase_id and a.user_id=v_user and (sp.supplier_id<>p_supplier_id or sp.currency<>p_currency)) then raise exception 'لا يمكن تغيير المورد أو العملة لوجود دفعات مرتبطة بهذه الفاتورة'; end if;
 if p_invoice_no is not null and btrim(p_invoice_no)<>'' and exists(select 1 from public.purchases p where p.user_id=v_user and p.supplier_id=p_supplier_id and p.invoice_no=btrim(p_invoice_no) and p.id<>p_purchase_id) then raise exception 'رقم الفاتورة مسجل مسبقاً لهذا المورد'; end if;
 for v_item in select * from jsonb_to_recordset(p_items) as x(product_id uuid,quantity numeric,unit_price numeric,total numeric,unit text) loop
  if v_item.product_id is null or v_item.quantity is null or v_item.quantity<=0 or v_item.unit_price is null or v_item.unit_price<0 or v_item.total is null or v_item.total<0 then raise exception 'بيانات أحد أصناف الفاتورة غير صحيحة'; end if;
  if not exists(select 1 from public.products p where p.id=v_item.product_id and p.user_id=v_user) then raise exception 'أحد الأصناف غير موجود أو لا تملك صلاحية استخدامه'; end if;
 end loop;
 update public.purchases set supplier_id=p_supplier_id,invoice_date=coalesce(p_invoice_date,current_date),invoice_no=nullif(btrim(p_invoice_no),''),currency=p_currency,total=v_total where id=p_purchase_id and user_id=v_user;
 delete from public.purchase_items where purchase_id=p_purchase_id and user_id=v_user;
 insert into public.purchase_items(user_id,purchase_id,product_id,quantity,unit_price,total,unit) select v_user,p_purchase_id,x.product_id,x.quantity,x.unit_price,x.total,x.unit from jsonb_to_recordset(p_items) as x(product_id uuid,quantity numeric,unit_price numeric,total numeric,unit text);
 return p_purchase_id;
end; $$;

create or replace function public.delete_purchase_atomic(p_purchase_id uuid)
returns void language plpgsql security invoker set search_path=''
as $$
declare v_user uuid:=auth.uid();
begin
 if v_user is null then raise exception 'يجب تسجيل الدخول أولاً'; end if;
 perform 1 from public.purchases where id=p_purchase_id and user_id=v_user for update;
 if not found then raise exception 'الفاتورة غير موجودة أو لا تملك صلاحية حذفها'; end if;
 if exists(select 1 from public.purchase_items where purchase_id=p_purchase_id and user_id=v_user and included_in_opening) then raise exception 'هذه الفاتورة مرتبطة برصيد افتتاحي؛ لا يمكن حذفها حتى لا يتغير جردك السابق'; end if;
 delete from public.purchases where id=p_purchase_id and user_id=v_user;
end; $$;

revoke all on function public.create_purchase_atomic(uuid,date,text,text,jsonb,numeric) from public,anon;
revoke all on function public.update_purchase_atomic(uuid,uuid,date,text,text,jsonb) from public,anon;
revoke all on function public.delete_purchase_atomic(uuid) from public,anon;
grant execute on function public.create_purchase_atomic(uuid,date,text,text,jsonb,numeric) to authenticated;
grant execute on function public.update_purchase_atomic(uuid,uuid,date,text,text,jsonb) to authenticated;
grant execute on function public.delete_purchase_atomic(uuid) to authenticated;