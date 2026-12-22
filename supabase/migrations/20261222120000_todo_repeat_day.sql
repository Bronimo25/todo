-- Den ønskede dag i måneden for opgaver, der gentages månedligt eller årligt.
-- Uden den bliver "den 31." til den 28. efter februar og bliver ved med det.
-- Apps og dashboard virker også, før kolonnen findes.
alter table public.todo_items add column if not exists repeat_day smallint check (repeat_day between 1 and 31);
