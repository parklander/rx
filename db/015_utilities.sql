-- rx: utilities layers separated by APWA / CSA S250 utility class.
-- Each class is its own versioned PostGIS state layer so planners can toggle classes
-- independently on the map and plans.overlay() automatically flags values at risk.

create schema if not exists utilities;

create table if not exists utilities.electric (
  name          text,
  subtype       text not null,
  placement     text not null default 'surface',
  status        text not null default 'active' check (status in ('active','abandoned')),
  vulnerability text check (vulnerability in ('high','moderate','low')),
  cad_layer     text,
  source        text,
  geom          geometry(Geometry, 4326) not null
);
select meta.make_versioned('utilities.electric');

create table if not exists utilities.gas_fuel (
  name          text,
  subtype       text not null,
  placement     text not null default 'surface',
  status        text not null default 'active' check (status in ('active','abandoned')),
  vulnerability text check (vulnerability in ('high','moderate','low')),
  cad_layer     text,
  source        text,
  geom          geometry(Geometry, 4326) not null
);
select meta.make_versioned('utilities.gas_fuel');

create table if not exists utilities.comms (
  name          text,
  subtype       text not null,
  placement     text not null default 'surface',
  status        text not null default 'active' check (status in ('active','abandoned')),
  vulnerability text check (vulnerability in ('high','moderate','low')),
  cad_layer     text,
  source        text,
  geom          geometry(Geometry, 4326) not null
);
select meta.make_versioned('utilities.comms');

create table if not exists utilities.water (
  name          text,
  subtype       text not null,
  placement     text not null default 'surface',
  status        text not null default 'active' check (status in ('active','abandoned')),
  vulnerability text check (vulnerability in ('high','moderate','low')),
  cad_layer     text,
  source        text,
  geom          geometry(Geometry, 4326) not null
);
select meta.make_versioned('utilities.water');

create table if not exists utilities.sewer (
  name          text,
  subtype       text not null,
  placement     text not null default 'surface',
  status        text not null default 'active' check (status in ('active','abandoned')),
  vulnerability text check (vulnerability in ('high','moderate','low')),
  cad_layer     text,
  source        text,
  geom          geometry(Geometry, 4326) not null
);
select meta.make_versioned('utilities.sewer');

create table if not exists utilities.storm (
  name          text,
  subtype       text not null,
  placement     text not null default 'surface',
  status        text not null default 'active' check (status in ('active','abandoned')),
  vulnerability text check (vulnerability in ('high','moderate','low')),
  cad_layer     text,
  source        text,
  geom          geometry(Geometry, 4326) not null
);
select meta.make_versioned('utilities.storm');

create table if not exists utilities.environmental (
  name          text,
  subtype       text not null,
  placement     text not null default 'surface',
  status        text not null default 'active' check (status in ('active','abandoned')),
  vulnerability text check (vulnerability in ('high','moderate','low')),
  cad_layer     text,
  source        text,
  geom          geometry(Geometry, 4326) not null
);
select meta.make_versioned('utilities.environmental');

-- Register in layer catalogue using APWA / CSA S250 Uniform Color Code
insert into meta.layer (name, title, kind, geom_type, description, sensitive, style) values
 ('utilities.electric',      'Electric power',        'state', 'any', 'Overhead/underground power lines, poles, switches, transformers (APWA Red)', false, '{"color":"#e53935","weight":2.5,"group":"utilities","apwa":"Red — Electric Power"}'),
 ('utilities.gas_fuel',      'Gas & fuel (POL)',      'state', 'any', 'Natural gas mains, valves, meters, fuel tanks, vents, heating (APWA Yellow)', false, '{"color":"#eab308","weight":2.5,"fill":true,"group":"utilities","apwa":"Yellow — Gas, Oil, Steam, POL"}'),
 ('utilities.comms',         'Communications',        'state', 'any', 'Overhead/underground telecom lines, ducts, pedestals, terminals (APWA Orange)', false, '{"color":"#f97316","weight":2.2,"group":"utilities","apwa":"Orange — Communications"}'),
 ('utilities.water',         'Water & hydrants',      'state', 'any', 'Water mains, fire hydrants, valves, wells, irrigation (APWA Blue)', false, '{"color":"#1e88e5","weight":2.2,"group":"utilities","apwa":"Blue — Potable Water"}'),
 ('utilities.sewer',         'Sanitary sewer',        'state', 'any', 'Sanitary mains, manholes, septic tanks/fields (APWA Green)', false, '{"color":"#2e7d32","weight":2.0,"group":"utilities","apwa":"Green — Sanitary Sewer"}'),
 ('utilities.storm',         'Storm drainage',        'state', 'any', 'Storm lines, catchbasins, manholes, ditches, oil-water separators (APWA Teal)', false, '{"color":"#00897b","weight":2.0,"group":"utilities","apwa":"Teal — Storm Drainage"}'),
 ('utilities.environmental', 'Wells & hazmat',        'state', 'any', 'Monitoring wells, asbestos pits, survey monuments (APWA Purple)', false, '{"color":"#7b1fa2","weight":2.2,"fill":true,"group":"utilities","apwa":"Purple — Environmental / Hazmat"}')
on conflict (name) do update set
  title = excluded.title,
  description = excluded.description,
  style = excluded.style;
