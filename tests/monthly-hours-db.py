"""Run only against the isolated local December regression fixture (port 55441)."""
import json, subprocess

USERS = {
    'admin': '97c8b885-8749-4e62-86da-b95a14c7e524',
    'verena': 'dff4d7d0-326b-49e4-acc1-01a4d92504b8',
    'tanja': '3d961d5f-d6b9-4909-ac48-4898ec6a7bee',
    'kirsten': '51f88dbe-c438-42c3-87d0-8357903134da',
    'employee': 'dc7d8c06-0781-4c61-88e1-d16729dc08ae',
}
ANGELINA = '17cd31bd-90a4-4527-91f0-15174ad6fa5d'
NICKI = '70b5704e-4335-46f9-852f-a936f1e74eb0'

def run(query, user=None, fail=False, setup=''):
    prefix = 'begin;' + setup
    if user:
        prefix += "set local role authenticated;set local request.jwt.claim.sub='" + USERS[user] + "';"
    result = subprocess.run(['psql', '-X', '-h', '127.0.0.1', '-p', '55441',
        '-d', 'postgres', '-Atq', '-v', 'ON_ERROR_STOP=1'],
        input=prefix + query + ';rollback;', text=True, capture_output=True)
    if fail:
        assert result.returncode != 0, query
        assert 'permission denied' in result.stderr or 'Berechtigung' in result.stderr or 'Monatsanfang' in result.stderr, result.stderr
        return
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()

def totals(station, user, setup='', month='2026-12-01'):
    return json.loads(run(f"select public.schedule_monthly_hours('{station}','{month}')", user, setup=setup))

for user, station in [('admin','lindenberg'),('admin','wilnsdorf'),('verena','lindenberg'),('tanja','wilnsdorf')]:
    data = totals(station,user)
    assert data[ANGELINA] == 27 and data[NICKI] == 46, (user,data)
    assert all(isinstance(v,(float,int)) for v in data.values()), data
    print('PASS December 27/46; aggregate-only response:', user, station)
assert ANGELINA not in totals('seelbach','kirsten')
assert NICKI not in totals('seelbach','kirsten')
for user, foreign in [('tanja','lindenberg'),('verena','wilnsdorf'),('kirsten','wilnsdorf'),('kirsten','lindenberg'),('employee','lindenberg')]:
    run(f"select public.schedule_monthly_hours('{foreign}','2026-12-01')",user,True)
    if user != 'employee':
        assert run(f"select count(*) from public.assignments where station_id='{foreign}'",user) == '0'
        assert run(f"select count(*) from public.day_overrides where station_id='{foreign}'",user) == '0'
        assert run(f"select count(*) from public.override_shifts s join public.day_overrides d on d.id=s.override_id where d.station_id='{foreign}'",user) == '0'
        run(f"select public.schedule_write('assign','{foreign}','2026-12-01','{{}}')",user,True)
for user in USERS:
    run("select * from schedule_private.bookings('2026-12-01')",user,True)
    assert run("select has_table_privilege(current_user,'public.assignments','INSERT,UPDATE,DELETE')",user) == 'f'
run("set local role anon;select public.schedule_monthly_hours('wilnsdorf','2026-12-01')",fail=True)
run("select public.schedule_monthly_hours('wilnsdorf','2026-12-01')",fail=True)
run("select public.schedule_monthly_hours('wilnsdorf','2026-12-02')",'admin',True)
run("select public.schedule_monthly_hours('wilnsdorf',null)",'admin',True)
print('PASS role/station restrictions, anonymous denial, no details or added writes, month validation')

# Synthetic changes exist only within rolled-back transactions in the local fixture.
setup = """
insert into public.day_overrides(id,station_id,date,note)
values('00000000-0000-0000-0000-000000000001','lindenberg','2026-12-06','');
insert into public.override_shifts(override_id,name,start_time,end_time,employee)
values('00000000-0000-0000-0000-000000000001','Spät','22:00','05:30','Angelina Papst');
"""
assert totals('wilnsdorf','tanja',setup)[ANGELINA] == 27 - 6.75 + 7.5
setup += f"delete from public.assignments where employee_id='{ANGELINA}' and date='2026-12-06';"
assert totals('wilnsdorf','tanja',setup)[ANGELINA] == 27 - 6.75 + 7.5
assert all(v == 0 for v in totals('wilnsdorf','tanja',month='2080-02-01').values())
print('PASS overnight override, no double counting, standalone override, empty month')
