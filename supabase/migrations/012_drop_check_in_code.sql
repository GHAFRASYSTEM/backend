-- Attendance is location-only: the server checks the meeting window and the
-- geofence. The room code is no longer generated, shown or checked.
alter table public.attendance_meetings drop column if exists check_in_code;
