-- rx: Fire suppression well specs, annual/monthly test logs, and maintenance history.
-- Keyed by canonical well_key (lowercase short name, e.g. 'hunt', 'essen', 'texas_gate')
-- so historical logs remain intact even if ops.water_source is re-imported.

create table if not exists ops.well_spec (
  well_key        text primary key,
  display_name    text not null,
  power_source    text not null default 'Generator',  -- Electric Grid | Generator
  gen_backup      boolean not null default false,     -- grid well with breaker-protected generator hookup
  mp_desc         text,                               -- Measuring Point from ground
  total_depth_ft  numeric,
  pump_set_ft     numeric,
  pump_model      text,
  factory_rate    text,
  wet_end_model   text,
  motor_model     text,
  electrical      text,
  notes           text
);

create table if not exists ops.water_source_test (
  id                serial primary key,
  well_key          text not null references ops.well_spec(well_key) on delete cascade,
  test_type         text not null check (test_type in ('monthly_check', 'annual_flow')),
  tested_on         date not null,
  tested_by         text,
  status            text not null default 'operational' check (status in ('operational', 'degraded', 'out_of_service')),
  pump_rate_gpm     numeric,   -- measured pump rate (US GPM)
  static_wl_ft      numeric,   -- static water level from MP (ft)
  pumping_wl_ft     numeric,   -- water level during pump test from MP (ft)
  specific_capacity numeric,   -- gallons / ft of drawdown
  max_rate_gpm      numeric,   -- calculated max well yield (US GPM)
  max_rate_note     text,      -- e.g. '400 GPM max due to well diameter'
  notes             text,
  recorded_at       timestamptz not null default now(),
  recorded_by       text,
  unique (well_key, test_type, tested_on)
);
create index if not exists ws_test_well_date_idx on ops.water_source_test (well_key, tested_on desc);

create table if not exists ops.water_source_maintenance (
  id            serial primary key,
  well_key      text not null references ops.well_spec(well_key) on delete cascade,
  kind          text not null check (kind in ('acidization', 'pump_upgrade', 'repair', 'electrical', 'preventive', 'winterize', 'other')),
  status        text not null default 'open' check (status in ('planned', 'open', 'done')),
  event_date    date not null,
  completed_on  date,
  summary       text not null,
  performed_by  text,
  notes         text,
  recorded_at   timestamptz not null default now(),
  recorded_by   text,
  unique (well_key, kind, event_date, summary)
);
create index if not exists ws_maint_well_idx on ops.water_source_maintenance (well_key, event_date desc);

-- Seed canonical well specs (12 range wells + Range Control overhead fill station)
insert into ops.well_spec
  (well_key, display_name, power_source, gen_backup, mp_desc, total_depth_ft, pump_set_ft, pump_model, factory_rate, wet_end_model, motor_model, electrical, notes)
values
  ('range_control', 'Range Control (Overhead Fill Station)', 'Electric Grid', true, null, null, null, 'Overhead Fill Station', null, null, null, 'Base Grid', 'Overhead truck filling station at Range Control'),
  ('hunt',          'Hunt Tower',    'Electric Grid', true,  '2.5 ft from ground',    71.0, 49.0, 'Franklin 5 Hp', '260 GPM',       null,      null,          '4.2 kW, 230 V, Single Phase', 'Drop pipe upgraded from 4" PVC to 4" galvanized steel (2025). Max 400 GPM due to well diameter.'),
  ('berlin',        'Berlin',        'Electric Grid', true,  '1.5 ft from ground',    62.2, 43.0, 'Grundfos 3 Hp', '80 GPM',        null,      null,          '230 V, Single Phase',         'Legacy 3 Hp pump below 260 GPM target; scheduled for 5 Hp upgrade + acidization (2025).'),
  ('sewell',        'Sewell',        'Generator',     false, '2.5 ft from ground',    79.7, 63.0, 'Franklin 5 Hp', '230 GPM',       null,      null,          '4.2 kW, 230 V, Single Phase', 'Lower aquifer specific capacity (~3.5 gal/ft); acidized in 2024 for mineral build-up.'),
  ('pine',          'Pine',          'Generator',     false, '1.0 ft from ground',    72.0, 60.0, 'Franklin 5 Hp', '230 GPM',       null,      null,          '4.2 kW, 230 V, Single Phase', 'Minor mineral build-up noted in 2025; operating well.'),
  ('carberry',      'Carberry Gate', 'Generator',     false, '20 inches from ground', 43.3, 26.0, 'Franklin 5 Hp', '230 GPM',       null,      null,          '4.2 kW, 230 V, Single Phase', 'Shallow static water level (~5–6 ft); reliable ~250 GPM.'),
  ('king',          'King',          'Electric Grid', true,  '2.0 ft from ground',    53.0, 53.0, 'Franklin 5 Hp', '230 GPM',       null,      null,          '4.2 kW, 230 V, Single Phase', 'Calcium build-up noted in 2025; scheduled for acid wash.'),
  ('aachen',        'Aachen',        'Generator',     false, '3.5 ft from ground',    53.3, 40.0, 'Franklin 5 Hp', '86–159 GPM',    '8120',    null,          '4.2 kW, 230 V, Single Phase', 'Minor mineral build-up noted in 2025; stable ~164–172 GPM.'),
  ('essen',         'Essen',         'Generator',     false, '2.0 ft from ground',    60.0, 43.0, 'Grundfos 5 Hp', '86–159 GPM',    null,      '224113203',   '4.2 kW, 230 V, Single Phase', 'High aquifer yield (400 GPM max due to well diameter); acidized in 2024 for mineral build-up.'),
  ('texas_gate',    'Texas Gate',    'Generator',     false, '2.5 ft from ground',    55.9, 45.0, 'Grundfos 5 Hp', '106–159 GPM',   '8120',    null,          '230 V, Single Phase',         'Stable ~157–172 GPM.'),
  ('kilo',          'Kilo',          'Generator',     false, '2.2 ft from ground',    82.0, 60.0, 'Franklin 5 Hp', '230 GPM',       'SP 150-3A','2243038602', '4.2 kW, 230 V, Single Phase', 'Pump set lowered from 50 ft to 60 ft in 2025; minor mineral build-up noted.'),
  ('deilinghofen',  'Deilinghofen',  'Electric Grid', true,  '2.0 ft from ground',    67.4, 62.0, 'Grundfos 3 Hp', 'Unknown',       '80630-3', '7243028304',  '230 V, Single Phase',         'Legacy 3 Hp pump (~115 GPM, below 260 GPM target); scheduled for acidization (2025).'),
  ('cologne',       'Cologne',       'Electric Grid', true,  '2.0 ft from ground',    67.0, 40.0, 'Franklin 5 Hp', '260 GPM',       null,      '2243037004',  '4.2 kW, 230 V, Single Phase', 'Highest-performing well (~274–290 GPM; 400 GPM max due to well diameter).')
on conflict (well_key) do nothing;

-- Seed 2023 Annual Pump Tests (Report date: 2023-06-28, Shane Dickson, B.Sc)
insert into ops.water_source_test
  (well_key, test_type, tested_on, tested_by, status, pump_rate_gpm, static_wl_ft, pumping_wl_ft, specific_capacity, max_rate_gpm, max_rate_note, notes, recorded_by)
values
  ('hunt',         'annual_flow', '2023-06-28', 'Shane Dickson, B.Sc', 'operational', 260, 25.5, 33.6,  31.7, 778.3, '400 GPM due to well diameter', '2023 Hydrologic Report', 'seed'),
  ('berlin',       'annual_flow', '2023-06-28', 'Shane Dickson, B.Sc', 'degraded',    115, 16.0, 22.1,  18.7, 506.0, '400 GPM due to well diameter', 'Rate dropped from 269 GPM in 2022; suspected wet-end issue on 3 Hp pump', 'seed'),
  ('sewell',       'annual_flow', '2023-06-28', 'Shane Dickson, B.Sc', 'operational', 143, 13.5, 55.1,   3.4, 168.0, null,                           '2023 Hydrologic Report', 'seed'),
  ('pine',         'annual_flow', '2023-06-28', 'Shane Dickson, B.Sc', 'operational', 178, 18.1, 50.5,   5.5, 230.5, null,                           '2023 Hydrologic Report', 'seed'),
  ('carberry',     'annual_flow', '2023-06-28', 'Shane Dickson, B.Sc', 'operational', 259,  5.8, 26.1,  12.8, 259.0, null,                           '2023 Hydrologic Report', 'seed'),
  ('king',         'annual_flow', '2023-06-28', 'Shane Dickson, B.Sc', 'operational', 242, 20.3, 46.8,   9.1, 297.0, null,                           '2023 Hydrologic Report', 'seed'),
  ('aachen',       'annual_flow', '2023-06-28', 'Shane Dickson, B.Sc', 'operational', 167, 14.0, 31.5,   9.5, 248.0, null,                           '2023 Hydrologic Report', 'seed'),
  ('essen',        'annual_flow', '2023-06-28', 'Shane Dickson, B.Sc', 'operational', 187,  9.4, 16.2,  27.5, 737.0, '400 GPM due to well diameter', '2023 Hydrologic Report', 'seed'),
  ('texas_gate',   'annual_flow', '2023-06-28', 'Shane Dickson, B.Sc', 'operational', 170, 18.3, 31.4,  13.0, 347.1, null,                           '2023 Hydrologic Report', 'seed'),
  ('kilo',         'annual_flow', '2023-06-28', 'Shane Dickson, B.Sc', 'operational', 210, 39.9, 45.5,  38.2, 385.8, null,                           '2023 Hydrologic Report', 'seed'),
  ('deilinghofen', 'annual_flow', '2023-06-28', 'Shane Dickson, B.Sc', 'degraded',    108, 54.6, 57.0,  45.0, 333.0, null,                           'Legacy 3 Hp pump below 300 GPM standard; recommend 5 Hp upgrade', 'seed'),
  ('cologne',      'annual_flow', '2023-06-28', 'Shane Dickson, B.Sc', 'operational', 280, 19.2, 22.0, 100.0, 400.0, '400 GPM due to well diameter', '2023 Hydrologic Report', 'seed')
on conflict (well_key, test_type, tested_on) do nothing;

-- Seed 2024 Annual Pump Tests (Report date: 2024-05-27, Shane Dickson, B.Sc)
insert into ops.water_source_test
  (well_key, test_type, tested_on, tested_by, status, pump_rate_gpm, static_wl_ft, pumping_wl_ft, specific_capacity, max_rate_gpm, max_rate_note, notes, recorded_by)
values
  ('hunt',         'annual_flow', '2024-05-27', 'Shane Dickson, B.Sc', 'operational', 280, 26.0, 35.50, 30.5, 732.0,  '400 GPM due to well diameter', '2024 Pump Test Report', 'seed'),
  ('berlin',       'annual_flow', '2024-05-27', 'Shane Dickson, B.Sc', 'degraded',    115, 16.7, 22.95, 18.4, 483.92, '400 GPM due to well diameter', 'Legacy 3 Hp pump; stable at 115 GPM', 'seed'),
  ('sewell',       'annual_flow', '2024-05-27', 'Shane Dickson, B.Sc', 'operational', 159, 16.0, 63.0,   3.4, 159.0,  null,                           'Mineral build-up noted; acidized in 2024', 'seed'),
  ('pine',         'annual_flow', '2024-05-27', 'Shane Dickson, B.Sc', 'operational', 205, 18.0, 56.75,  5.3, 223.0,  null,                           '2024 Pump Test Report', 'seed'),
  ('carberry',     'annual_flow', '2024-05-27', 'Shane Dickson, B.Sc', 'operational', 246,  6.1, 25.8,  12.5, 246.0,  null,                           '2024 Pump Test Report', 'seed'),
  ('king',         'annual_flow', '2024-05-27', 'Shane Dickson, B.Sc', 'operational', 254, 21.0, 48.8,   9.1, 292.0,  null,                           '2024 Pump Test Report', 'seed'),
  ('aachen',       'annual_flow', '2024-05-27', 'Shane Dickson, B.Sc', 'operational', 172, 14.5, 31.9,   9.9, 252.0,  null,                           '2024 Pump Test Report', 'seed'),
  ('essen',        'annual_flow', '2024-05-27', 'Shane Dickson, B.Sc', 'operational', 185,  9.4, 16.2,  27.5, 737.0,  '400 GPM due to well diameter', 'Greater mineral build-up noted; acidized in 2024', 'seed'),
  ('texas_gate',   'annual_flow', '2024-05-27', 'Shane Dickson, B.Sc', 'operational', 157, 19.5, 32.5,  12.3, 313.0,  null,                           '2024 Pump Test Report', 'seed'),
  ('kilo',         'annual_flow', '2024-05-27', 'Shane Dickson, B.Sc', 'operational', 210, 40.1, 45.5,  38.2, 385.8,  null,                           '2024 Pump Test Report', 'seed'),
  ('deilinghofen', 'annual_flow', '2024-05-27', 'Shane Dickson, B.Sc', 'degraded',    115, 55.1, 57.5,  48.9, 337.0,  null,                           'Legacy 3 Hp pump; stable at 115 GPM', 'seed'),
  ('cologne',      'annual_flow', '2024-05-27', 'Shane Dickson, B.Sc', 'operational', 290, 19.8, 22.75, 98.3, 400.0,  '400 GPM due to well diameter', '2024 Pump Test Report', 'seed')
on conflict (well_key, test_type, tested_on) do nothing;

-- Seed 2025 Annual Pump Tests (Report date: 2025-06-22, Shane Dickson, B.Sc)
insert into ops.water_source_test
  (well_key, test_type, tested_on, tested_by, status, pump_rate_gpm, static_wl_ft, pumping_wl_ft, specific_capacity, max_rate_gpm, max_rate_note, notes, recorded_by)
values
  ('hunt',         'annual_flow', '2025-06-22', 'Shane Dickson, B.Sc', 'operational', 278, 24.85, 34.4, 27.0, 652.0,  '400 GPM due to well diameter', '4" PVC drop pipe replaced with 4" galvanized steel; optimal condition', 'seed'),
  ('berlin',       'annual_flow', '2025-06-22', 'Shane Dickson, B.Sc', 'degraded',    128, 15.5,  21.8, 20.3, 558.25, '400 GPM due to well diameter', 'Legacy 3 Hp pump; scheduled for pump upgrade + acidization', 'seed'),
  ('sewell',       'annual_flow', '2025-06-22', 'Shane Dickson, B.Sc', 'operational', 164, 13.85, 61.2,  3.5, 171.85, null,                           'Recovered slightly after 2024 acidization', 'seed'),
  ('pine',         'annual_flow', '2025-06-22', 'Shane Dickson, B.Sc', 'operational', 210, 17.65, 57.0,  5.2, 225.0,  null,                           'Minor mineral build-up noted; operating well', 'seed'),
  ('carberry',     'annual_flow', '2025-06-22', 'Shane Dickson, B.Sc', 'operational', 256,  4.9,  24.3, 13.2, 278.5,  null,                           '2025 Pump Test Report', 'seed'),
  ('king',         'annual_flow', '2025-06-22', 'Shane Dickson, B.Sc', 'operational', 245, 19.8,  46.8,  9.1, 302.0,  null,                           'Calcium deposits on submersible; scheduled for acid wash', 'seed'),
  ('aachen',       'annual_flow', '2025-06-22', 'Shane Dickson, B.Sc', 'operational', 164, 13.5,  31.5,  9.1, 241.0,  null,                           'Minor mineral build-up noted; operating well', 'seed'),
  ('essen',        'annual_flow', '2025-06-22', 'Shane Dickson, B.Sc', 'operational', 183,  8.4,  15.2, 26.9, 930.0,  '400 GPM due to well diameter', '2025 Pump Test Report', 'seed'),
  ('texas_gate',   'annual_flow', '2025-06-22', 'Shane Dickson, B.Sc', 'operational', 172, 16.8,  30.2, 12.8, 361.0,  null,                           '2025 Pump Test Report', 'seed'),
  ('kilo',         'annual_flow', '2025-06-22', 'Shane Dickson, B.Sc', 'operational', 207, 40.0,  45.7, 36.3, 726.0,  null,                           'Pump set lowered to 60 ft; minor mineral build-up noted', 'seed'),
  ('deilinghofen', 'annual_flow', '2025-06-22', 'Shane Dickson, B.Sc', 'degraded',    115, 54.7,  57.1, 47.9, 349.8,  null,                           'Legacy 3 Hp pump below 260 GPM target; scheduled for acidization', 'seed'),
  ('cologne',      'annual_flow', '2025-06-22', 'Shane Dickson, B.Sc', 'operational', 274, 19.1,  22.0, 94.5, 900.0,  '400 GPM max due to well diameter', '2025 Pump Test Report', 'seed')
on conflict (well_key, test_type, tested_on) do nothing;

-- Seed Maintenance & Rehabilitation History from 2024–2025 reports
insert into ops.water_source_maintenance
  (well_key, kind, status, event_date, completed_on, summary, performed_by, notes, recorded_by)
values
  ('sewell',       'acidization',  'done',    '2024-05-27', '2024-05-27', 'Acidization performed for mineral build-up', 'Range Control', 'Cleaned mineralization in well and submersible pump', 'seed'),
  ('essen',        'acidization',  'done',    '2024-05-27', '2024-05-27', 'Acidization performed for mineral build-up', 'Range Control', 'Cleaned heavy mineralization in well and submersible pump', 'seed'),
  ('hunt',         'electrical',   'done',    '2024-05-27', '2024-05-27', 'Generator hookup with transfer breaker installed', 'Range Control', 'Allows safe mobile generator operation if grid power fails', 'seed'),
  ('berlin',       'electrical',   'done',    '2024-05-27', '2024-05-27', 'Generator hookup with transfer breaker installed', 'Range Control', 'Allows safe mobile generator operation if grid power fails', 'seed'),
  ('king',         'electrical',   'done',    '2024-05-27', '2024-05-27', 'Generator hookup with transfer breaker installed', 'Range Control', 'Allows safe mobile generator operation if grid power fails', 'seed'),
  ('deilinghofen', 'electrical',   'done',    '2024-05-27', '2024-05-27', 'Generator hookup with transfer breaker installed', 'Range Control', 'Allows safe mobile generator operation if grid power fails', 'seed'),
  ('cologne',      'electrical',   'done',    '2024-05-27', '2024-05-27', 'Generator hookup with transfer breaker installed', 'Range Control', 'Allows safe mobile generator operation if grid power fails', 'seed'),
  ('hunt',         'repair',       'done',    '2025-06-22', '2025-06-22', 'Replaced 4" PVC drop pipe with 4" galvanized steel', 'Range Control', 'Resolved recurring PVC pipe separation issues', 'seed'),
  ('berlin',       'pump_upgrade', 'planned', '2025-06-22', null,         'Upgrade 3 Hp pump to 5 Hp + acidization', 'Range Control', 'Combined acidization during planned pump upgrade to meet 260 GPM target', 'seed'),
  ('deilinghofen', 'acidization',  'planned', '2025-06-22', null,         'Acidization (with air injection) + evaluate 5 Hp upgrade', 'Range Control', 'Never previously acidized due to deep static water level (55 ft)', 'seed'),
  ('king',         'acidization',  'planned', '2025-06-22', null,         'Acid wash for calcium deposits on submersible pump', 'Range Control', 'Preventive wash to extend submersible life', 'seed')
on conflict (well_key, kind, event_date, summary) do nothing;
